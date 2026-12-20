import React, { useMemo, useState } from 'react';
import {
  attendanceRows,
  blankPunch,
  marks,
  modes,
  monday,
  validCode,
  validateMonth,
  type Month,
  type Punch,
  type SavedMonth,
} from '../core/attendance';
import { applyAttendance, columns, previewAttendance, suggestColumns, type Table } from '../core/attendance-import';
import type { AttendanceLoadOptions, CarryFixedPayResult } from '../core/attendance-store';
import type { HrEmployee } from '../core/hr';
import type { OfficeSheetFile } from '../core/office-sheets';
import { money, payKinds, type Payroll, type VariablePay } from '../core/payroll';
import { comparePayroll, payColumns, payrollSummary, suggestPayroll } from '../core/payroll-review';
import { applyVariable, previewVariable, suggestVariable, variableFields } from '../core/variable-import';
import { PayrollPanel } from './RosterPayrollPanel';
import { api } from './api';
import { useLocale } from './i18n';
import { Modal, confirmDialog, toast } from './ui';

type FileOption = { fileId: number | null; fileName: string };

type ExtendedAttendanceApi = typeof api & {
  attendanceMonth: (
    id: number | null,
    month: string,
    write?: SavedMonth,
    opts?: AttendanceLoadOptions,
  ) => Promise<SavedMonth>;
  attendanceCarryFixedPay?: (id: number | null, month: string) => Promise<CarryFixedPayResult>;
  payrollSaveCsv?: (id: number | null, month: string, data?: Month) => Promise<{ file: string; rows: number } | null>;
  listOfficeSheets?: (projectId: number | null) => Promise<OfficeSheetFile[]>;
  officeSheets: (id: number | null, fileId: number) => Promise<Table[]>;
};

const extApi = api as unknown as ExtendedAttendanceApi;

const MODE_EN: Record<(typeof modes)[number], string> = {
  大小周: 'Alternate Saturdays',
  固定双休: 'Fixed 2-day weekend',
  固定单休: 'Fixed 1-day weekend',
};

const PAY_KIND_EN: Record<(typeof payKinds)[number], string> = {
  计件: 'Piece-rate',
  绩效: 'Performance',
  提成: 'Commission',
};

const WEEKDAY_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function localDay() {
  const now = new Date();
  return new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function ImportAttendance({
  project,
  files,
  data,
  apply,
  review,
  variable,
}: {
  variable?: boolean;
  review?: ReturnType<typeof payrollSummary>;
  project: number | null;
  files: FileOption[];
  data: Month;
  apply: (data: Month) => void;
}) {
  const { bi } = useLocale();
  const [kind, setKind] = useState<VariablePay['kind']>('计件');
  const [yuan, setYuan] = useState(false);
  const [localFile, setLocalFile] = useState('');
  const [tables, setTables] = useState<Table[]>([]);
  const [index, setIndex] = useState(0);
  const [header, setHeader] = useState(0);
  const [map, setMap] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(10);
  const table = tables[index];
  const preview = useMemo(
    () => (table && !review && !variable ? previewAttendance(data, table, header, map) : undefined),
    [data, table, header, map, review, variable],
  );
  const checks = useMemo(
    () => (table && review ? comparePayroll(data.month, review, table, header, map, yuan) : undefined),
    [table, review, header, map, yuan, data.month],
  );
  const batch = useMemo(
    () => (table && variable ? previewVariable(data, table, header, map, yuan, kind) : undefined),
    [data, table, variable, header, map, yuan, kind],
  );
  const count = batch?.rows.filter((r) => !r.issue).length ?? 0;
  const ready = preview?.rows.filter((r) => !r.issue).length ?? 0;
  function select(t: Table, i: number, h = 0) {
    setYuan(false);
    setHeader(h);
    setIndex(i);
    setMap(variable ? suggestVariable(t.rows[h], kind) : (review ? suggestPayroll : suggestColumns)(t.rows[h]));
    setLimit(10);
  }
  const options = files.filter((f) => f.fileId && /\.(xlsx|xlsm|csv|tsv)$/i.test(f.fileName));
  return (
    <section className="att-import">
      {variable ? (
        <>
          <label>
            {bi('计薪类型', 'Variable Pay Type')}
            <select
              value={kind}
              onChange={(e) => {
                const next = e.target.value as VariablePay['kind'];
                setKind(next);
                setYuan(false);
                setLimit(10);
                if (table) setMap(suggestVariable(table.rows[header], next));
              }}
            >
              {payKinds.map((k) => (
                <option key={k} value={k}>
                  {bi(k, PAY_KIND_EN[k])}
                </option>
              ))}
            </select>
          </label>
          <p>
            {bi(
              `每次选择一种计薪类型。每行一个业务单号，按员工和月份核对。${kind !== '计件' ? '比例按百分数填写，2.5 和 2.5% 均按 2.5% 计算。' : ''}请核对已有手填明细，避免重复计入。`,
              `Select one variable pay type per import. One order per row matched by employee & month.${kind !== '计件' ? ' Rates are percentages (2.5 and 2.5% both mean 2.5%).' : ''}`,
            )}
          </p>
        </>
      ) : review ? (
        <p>
          {bi(
            '仅核对本月实发清单，使用员工代号和工资月份匹配。差额为清单金额减预计实发。不会写回工资或触发付款。',
            'Reconcile net-pay sheet by employee code and month. Difference = sheet amount minus estimated net pay.',
          )}
        </p>
      ) : (
        <p>
          {bi(
            '仅在本机读取。请用每人每天一行的表格。第一列可用工号，日期用 YYYY-MM-DD，时间用 HH:mm。隐藏的工作表和行不读取。',
            'Read locally only. Use one row per employee per day (code, YYYY-MM-DD, HH:mm). Hidden sheets/rows are ignored.',
          )}
        </p>
      )}
      <button
        className="btn btn-sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            const picked = await api.chooseOfficeSheet();
            if (!picked) return;
            setTables([]);
            setLocalFile('');
            if (!picked.sheets[0]?.rows.length) throw Error(bi('没有可用工作表', 'No usable worksheet found'));
            setLocalFile(picked.name);
            setTables(picked.sheets);
            select(picked.sheets[0], 0);
          } catch (err) {
            setTables([]);
            setLocalFile('');
            setError(String(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {bi('选择本机表格', 'Choose Local Sheet')}
      </button>{' '}
      {localFile || bi('支持 Excel、CSV、TSV', 'Supports Excel, CSV, TSV')}
      {options.length > 0 && (
        <label>
          {project === null ? bi('文件库表格', 'Indexed Sheets') : bi('看板表格', 'Board Sheets')}{' '}
          <select
            key={`${project ?? 'wb'}:${localFile}`}
            disabled={busy}
            defaultValue=""
            data-testid="att-sheet-picker"
            onChange={async (e) => {
              const id = Number(e.target.value);
              setTables([]);
              setLocalFile('');
              setError('');
              if (!id) return;
              setBusy(true);
              try {
                const books = await extApi.officeSheets(project, id);
                if (!books.length || !books[0].rows.length) throw Error(bi('没有可用工作表', 'No usable worksheet found'));
                setTables(books);
                select(books[0], 0);
              } catch (err) {
                setError(String(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <option value="">{bi('选择文件', 'Select file')}</option>
            {options.map((f) => (
              <option key={f.fileId} value={f.fileId!}>
                {f.fileName} · #{f.fileId}
              </option>
            ))}
          </select>
        </label>
      )}
      {busy && <p role="status">{bi('正在读取表格…', 'Reading spreadsheet…')}</p>}
      {error && <p role="alert">{error}</p>}
      {table && (
        <>
          <div className="att-fields">
            <label>
              {bi('工作表', 'Sheet')}
              <select value={index} onChange={(e) => select(tables[+e.target.value], +e.target.value)}>
                {tables.map((t, i) => (
                  <option key={i} value={i}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {bi('表头行', 'Header Row')}
              <select value={header} onChange={(e) => select(table, index, +e.target.value)}>
                {table.rows.slice(0, 30).map((r, i) => (
                  <option key={i} value={i}>
                    {bi(`第 ${r.line} 行`, `Row ${r.line}`)}
                  </option>
                ))}
              </select>
            </label>
            {(variable ? variableFields(kind).map((f) => f[0]) : review ? payColumns : columns).map((name, i) => (
              <label key={name}>
                {name}
                <select
                  value={map[i]}
                  onChange={(e) => {
                    setYuan(false);
                    setMap(map.map((n, j) => (i === j ? +e.target.value : n)));
                  }}
                >
                  <option value={-1}>{bi('未选', 'Unmapped')}</option>
                  {table.rows[header].values.map((v, j) => (
                    <option key={j} value={j} disabled={!v}>
                      {j + 1} · {v?.slice(0, 22)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {batch && (
            <>
              {map[5] < 0 && (
                <label>
                  <input type="checkbox" checked={yuan} onChange={(e) => setYuan(e.target.checked)} />
                  {bi('确认本表金额均为人民币元', 'Confirm all amounts are in CNY')}
                </label>
              )}
              <p role="status">
                {batch.warning ||
                  bi(
                    `可导入 ${count} 条 · 跳过 ${batch.rows.length - count} 条 · 新增${kind} ${batch.total} 元`,
                    `Ready ${count} · Skipped ${batch.rows.length - count} · Total ¥${batch.total}`,
                  )}
              </p>
              <div className="att-preview">
                {batch.rows.slice(0, limit).map((r) => (
                  <div key={r.entry.source!.line}>
                    {bi(`第 ${r.entry.source!.line} 行`, `Row ${r.entry.source!.line}`)} · {r.code} ·{' '}
                    {bi('单号', 'Order')} {r.entry.source!.order} · {r.entry.label}{' '}
                    {r.issue || `${r.entry.base} × ${r.entry.rate}${kind === '计件' ? '' : '%'} = ${money(r.amount!)}`}
                  </div>
                ))}
              </div>
              {batch.rows.length > limit && (
                <button className="btn btn-sm" onClick={() => setLimit(limit + 50)}>
                  {bi('查看更多', 'Show More')}
                </button>
              )}
              <button className="btn btn-sm" disabled={!count} onClick={() => apply(applyVariable(data, batch))}>
                {bi(`确认将 ${count} 条${kind}加入草稿`, `Add ${count} ${PAY_KIND_EN[kind]} Row(s) to Draft`)}
              </button>
            </>
          )}
          {checks && (
            <>
              {map[3] < 0 && (
                <label>
                  <input type="checkbox" checked={yuan} onChange={(e) => setYuan(e.target.checked)} />
                  {bi('确认本表金额均为人民币元', 'Confirm all amounts are in CNY')}
                </label>
              )}
              <p role="status">
                {checks.warning ||
                  bi(
                    `核对一致 ${checks.rows.filter((r) => !r.issue).length} 条 · 待核实 ${checks.rows.filter((r) => r.issue).length} 条`,
                    `Matched ${checks.rows.filter((r) => !r.issue).length} · Needs review ${checks.rows.filter((r) => r.issue).length}`,
                  )}
              </p>
              <div className="att-preview">
                {checks.rows.slice(0, limit).map((r, i) => (
                  <div key={i}>
                    {r.line ? bi(`第 ${r.line} 行`, `Row ${r.line}`) : bi('本月考勤', 'This month')} · {r.code} ·{' '}
                    {r.issue || bi('一致', 'Matched')}{' '}
                    {r.difference && bi(`清单 ${r.amount} − 预计 ${r.net} = ${r.difference} 元`, `Sheet ${r.amount} − Est ${r.net} = ${r.difference}`)}
                  </div>
                ))}
              </div>
              {checks.rows.length > limit && (
                <button className="btn btn-sm" onClick={() => setLimit(limit + 50)}>
                  {bi('查看更多', 'Show More')}
                </button>
              )}
            </>
          )}
          {preview && (
            <>
              <p role="status">
                {preview.warning ||
                  bi(
                    `可导入 ${ready} 条 · 跳过 ${preview.rows.length - ready} 条。只补空白日期，不覆盖已有记录。`,
                    `Ready ${ready} · Skipped ${preview.rows.length - ready}. Fills blank dates only.`,
                  )}
              </p>
              <div className="att-preview">
                {preview.rows.slice(0, limit).map((r) => (
                  <div key={r.line}>
                    {bi(`第 ${r.line} 行`, `Row ${r.line}`)} · {r.code} · {r.date} · {r.punch.start} {r.punch.end}{' '}
                    {r.punch.mark} <b>{r.issue}</b>
                  </div>
                ))}
              </div>
              {preview.rows.length > limit && (
                <button className="btn btn-sm" onClick={() => setLimit(limit + 50)}>
                  {bi('查看更多', 'Show More')}
                </button>
              )}
              <button className="btn btn-sm" disabled={!ready} onClick={() => apply(applyAttendance(data, preview))}>
                {bi(`将 ${ready} 条加入草稿`, `Add ${ready} Row(s) to Draft`)}
              </button>
            </>
          )}
        </>
      )}
    </section>
  );
}

export function Attendance({
  project: initial, initialMonth,
  files,
  onClose,
  workspace,
  projects = [],
}: {
  initialMonth?: string; project: number | null;
  files: FileOption[];
  onClose: () => void;
  workspace?: 'attendance' | 'payroll';
  projects?: { id: number; name: string }[];
}) {
  const { bi, locale } = useLocale();
  const [project, setProject] = useState(initial);
  const [view, setView] = useState(workspace);
  const finance = view === 'payroll';
  const today = localDay();
  const [month, setMonth] = useState(initialMonth||today.slice(0, 7));
  const [saved, setSaved] = useState<SavedMonth>();
  const [draft, setDraft] = useState<Month>();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [upload, setUpload] = useState<false | 'attendance' | 'pay'>(false);
  const [overview, setOverview] = useState(false);
  const [autoCarry, setAutoCarry] = useState(false);
  const [roster, setRoster] = useState<HrEmployee[]>([]);
  const [sheetFiles, setSheetFiles] = useState<FileOption[]>(files);

  const rosterByCode = useMemo(() => {
    const map = new Map<string, HrEmployee>();
    for (const emp of roster) {
      if (emp.empCode) map.set(emp.empCode, emp);
    }
    return map;
  }, [roster]);

  const displayPerson = (empCode: string) => {
    const emp = rosterByCode.get(empCode);
    return emp ? `${empCode} · ${emp.name}` : empCode;
  };

  const totals = useMemo(() => (overview && draft ? payrollSummary(draft, today) : undefined), [overview, draft, today]);
  const [filter, setFilter] = useState(false);
  const dirty = saved?.data !== draft;
  const person = draft?.people.find((p) => p.code === code);
  const selectedHr = person ? rosterByCode.get(person.code) : undefined;
  const rows = draft ? attendanceRows(draft, person ?? { code: '', days: {} }, today) : [];

  React.useEffect(() => {
    let live = true;
    api
      .hrList({ status: '' })
      .then((list) => {
        if (live) setRoster(list);
      })
      .catch(() => {
        // Optional HR enrichment; ignore if unavailable.
      });
    return () => {
      live = false;
    };
  }, []);

  React.useEffect(() => {
    let live = true;
    const loadSheets = async () => {
      try {
        if (extApi.listOfficeSheets) {
          const list = await extApi.listOfficeSheets(project);
          if (live) setSheetFiles(list.map((f) => ({ fileId: f.fileId, fileName: f.fileName })));
          return;
        }
        if (project === initial && files.length > 0) {
          if (live) setSheetFiles(files);
          return;
        }
        if (project !== null) {
          const board = await api.getBoard(project);
          if (live) {
            setSheetFiles(
              board.items
                .filter((i) => i.type === 'file' && i.fileId)
                .map((i) => ({ fileId: i.fileId ?? null, fileName: i.fileName ?? '' })),
            );
          }
          return;
        }
        const recent = await api.query({ sort: 'mtime_desc', limit: 80 });
        if (live) {
          setSheetFiles(
            recent
              .filter((f) => /\.(xlsx|xlsm|csv|tsv)$/i.test(f.name))
              .map((f) => ({ fileId: f.id, fileName: f.name })),
          );
        }
      } catch {
        if (live) setSheetFiles(project === initial ? files : []);
      }
    };
    void loadSheets();
    return () => {
      live = false;
    };
  }, [project, initial, files]);

  React.useEffect(() => {
    let live = true;
    setSaved(undefined);
    setDraft(undefined);
    setMessage(bi('读取中…', 'Loading…'));
    setUpload(false);
    setOverview(finance);
    setName('');
    setFilter(false);
    const req = autoCarry
      ? extApi.attendanceMonth(project, month, undefined, { carryFixedPay: true })
      : api.attendanceMonth(project, month);
    req
      .then((result) => {
        if (!live) return;
        setSaved(result);
        setDraft(result.data);
        setCode(result.data.people[0]?.code ?? '');
        setMessage(
          result.revision
            ? ''
            : result.data.people.length
              ? autoCarry
                ? bi('已沿用上月员工、排班与固定薪资基数，请核对后保存。', 'Carried prior staff, schedule & fixed pay; review and save.')
                : bi('沿用上月员工和排班，请核对后保存。', 'Carried prior staff and schedule; review and save.')
              : bi('首次使用请核对基准周。', 'First time here — verify anchor week.'),
        );
      })
      .catch((e) => {
        if (live) setMessage(String(e));
      });
    return () => {
      live = false;
    };
  }, [project, month]);

  async function canLeave() {
    return (
      !busy &&
      (!dirty ||
        (await confirmDialog(
          bi('放弃未保存的考勤？', 'Discard unsaved changes?'),
          bi('当前月份的修改将丢失。', 'Unsaved edits for this month will be lost.'),
          bi('放弃修改', 'Discard'),
          true,
        )))
    );
  }
  async function close() {
    if (await canLeave()) onClose();
  }
  function update(next: Month) {
    try {
      validateMonth(next);
      setDraft(next);
      setMessage(bi('尚未保存', 'Unsaved changes'));
      return true;
    } catch (e) {
      setMessage(String(e));
      return false;
    }
  }
  function edit(date: string, patch: Partial<Punch>) {
    if (!draft || !person) return;
    const days = { ...person.days, [date]: { ...blankPunch(), ...person.days[date], ...patch } };
    if (!Object.values(days[date]).some(Boolean)) delete days[date];
    update({ ...draft, people: draft.people.map((p) => (p === person ? { ...p, days } : p)) });
  }
  async function save() {
    if (!draft || !saved) return;
    setBusy(true);
    try {
      validateMonth(draft);
      const result = await api.attendanceMonth(project, month, { revision: saved.revision, data: draft });
      setSaved(result);
      setDraft(result.data);
      setMessage(bi('本月考勤已保存到本机', 'Saved locally'));
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncHrRoster() {
    if (!draft) return;
    setBusy(true);
    try {
      const list = await api.hrList({ status: '' });
      setRoster(list);
      const active = list.filter((e) => e.status === 'probation' || e.status === 'active');
      const existing = new Set(draft.people.map((p) => p.code));
      const toAdd: { code: string; days: Record<string, Punch> }[] = [];
      let skippedInvalid = 0;
      for (const e of active) {
        const empCode = e.empCode.trim();
        if (!validCode(empCode)) {
          skippedInvalid += 1;
          continue;
        }
        if (existing.has(empCode)) continue;
        existing.add(empCode);
        toAdd.push({ code: empCode, days: {} });
      }
      if (!toAdd.length) {
        setMessage(
          active.length
            ? bi('花名册在职与试用员工已全部在本月名单中', 'All active/probation HR staff are already listed')
            : bi('花名册中暂无在职或试用员工', 'No active or probation staff found in HR roster'),
        );
        return;
      }
      const room = Math.max(0, 500 - draft.people.length);
      const added = toAdd.slice(0, room);
      if (!added.length) {
        setMessage(bi('本月员工已达 500 人上限', 'Monthly cap of 500 staff reached'));
        return;
      }
      const next = { ...draft, people: [...draft.people, ...added] };
      if (update(next)) {
        if (!code) setCode(added[0].code);
        const extra = skippedInvalid
          ? bi(`（跳过 ${skippedInvalid} 条无效工号）`, ` (${skippedInvalid} invalid code skipped)`)
          : '';
        const msg = bi(
          `已从花名册同步 ${added.length} 名在职员工${extra}，核对后请保存本月`,
          `Synced ${added.length} active staff from HR${extra}; save when ready`,
        );
        setMessage(msg);
        toast(msg, 'ok');
      }
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleCarryFixedPay() {
    if (!draft) return;
    setBusy(true);
    try {
      let payByCode: Record<string, Payroll> = {};
      let previousMonth = '';
      if (extApi.attendanceCarryFixedPay) {
        const res = await extApi.attendanceCarryFixedPay(project, month);
        payByCode = res.payByCode;
        previousMonth = res.previousMonth;
      } else {
        const res = await extApi.attendanceMonth(project, month, undefined, { carryFixedPay: true });
        for (const p of res.data.people) {
          if (p.pay) payByCode[p.code] = p.pay;
        }
      }
      if (!Object.keys(payByCode).length) {
        setMessage(
          previousMonth
            ? bi(`上月（${previousMonth}）暂无可沿用的固定薪资与社保基数`, `No fixed pay found in ${previousMonth}`)
            : bi('上月暂无可沿用的固定薪资与社保基数', 'No fixed pay found in previous month'),
        );
        return;
      }
      let matched = 0;
      const people = draft.people.map((p) => {
        const fixed = payByCode[p.code];
        if (!fixed) return p;
        matched += 1;
        if (p.pay) {
          return {
            ...p,
            pay: {
              ...p.pay,
              salary: fixed.salary,
              basis: fixed.basis,
              custom: fixed.custom,
              personal: [...fixed.personal],
              company: [...fixed.company],
            },
          };
        }
        return { ...p, pay: fixed };
      });
      if (!matched) {
        setMessage(
          bi(
            '本月名单中没有与上月匹配的员工代号，请先同步或添加员工后再沿用。',
            'No staff codes match the previous month. Sync or add staff first.',
          ),
        );
        return;
      }
      if (update({ ...draft, people })) {
        const msg = bi(
          `已沿用 ${matched} 名员工的上月固定薪资与五险一金基数，核对后请保存本月`,
          `Carried fixed pay & social security for ${matched} staff; save when ready`,
        );
        setMessage(msg);
        toast(msg, 'ok');
      }
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleExportPayrollCsv() {
    if (!draft) return;
    setBusy(true);
    try {
      if (!extApi.payrollSaveCsv) {
        setMessage(bi('薪资 CSV 导出尚未连接', 'Payroll CSV export is not wired'));
        return;
      }
      const res = await extApi.payrollSaveCsv(project, month, draft);
      if (res) {
        const msg = bi(
          `已导出 ${res.rows} 人月度薪资 CSV 到 ${res.file}`,
          `Exported ${res.rows} payroll row(s) to ${res.file}`,
        );
        setMessage(msg);
        toast(msg, 'ok');
      }
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={
        workspace
          ? finance
            ? bi('财务薪资', 'Finance Payroll')
            : bi('人事考勤', 'HR Attendance')
          : bi('考勤与工资', 'Attendance & Payroll')
      }
      className="att-modal"
      width={940}
      onClose={close}
      footer={
        <>
          <span role="status">{message}</span>
          <button className="btn" onClick={close}>
            {bi('关闭', 'Close')}
          </button>
          <button
            className="btn btn-primary"
            disabled={busy || !draft || (!dirty && !!saved?.revision)}
            onClick={save}
          >
            {bi('保存本月', 'Save Month')}
          </button>
        </>
      }
    >
      <fieldset disabled={busy} className="att-body">
        {workspace && (
          <div className="att-fields att-switch">
            <button
              className={'btn ' + (!finance ? 'btn-primary' : '')}
              aria-pressed={!finance}
              onClick={() => {
                setView('attendance');
                setOverview(false);
                setUpload(false);
              }}
            >
              {bi('人事考勤', 'Attendance')}
            </button>
            <button
              className={'btn ' + (finance ? 'btn-primary' : '')}
              aria-pressed={finance}
              onClick={() => {
                setView('payroll');
                setOverview(true);
                setUpload(false);
              }}
            >
              {bi('财务薪资', 'Payroll')}
            </button>
            <label>
              {bi('记录范围', 'Ledger Scope')}
              <select
                value={project ?? ''}
                onChange={async (e) => {
                  const next = e.target.value ? Number(e.target.value) : null;
                  if (await canLeave()) setProject(next);
                }}
              >
                <option value="">{bi('工作台 · 独立台账', 'Workbench · Standalone')}</option>
                {projects.map((p) => (
                  <option value={p.id} key={p.id}>
                    {bi(`项目 · ${p.name}`, `Project · ${p.name}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <div className="att-fields">
          <label>
            {bi('考勤月份', 'Month')}
            <input
              type="month"
              value={month}
              min="1900-01"
              max="2199-12"
              onChange={async (e) => {
                const next = e.target.value;
                if (next && (await canLeave())) setMonth(next);
              }}
            />
          </label>
          {draft && !finance && (
            <>
              <label>
                {bi('班制', 'Schedule')}
                <select value={draft.mode} onChange={(e) => update({ ...draft, mode: e.target.value as Month['mode'] })}>
                  {modes.map((m) => (
                    <option key={m} value={m}>
                      {bi(m, MODE_EN[m])}
                    </option>
                  ))}
                </select>
              </label>
              {draft.mode === '大小周' && (
                <>
                  <label>
                    {bi('基准周内任一天', 'Anchor Date')}
                    <input
                      type="date"
                      value={draft.anchor}
                      onChange={(e) => {
                        if (e.target.value) update({ ...draft, anchor: e.target.value });
                      }}
                    />
                  </label>
                  <label>
                    {bi('该周安排', 'Anchor Saturday')}
                    <select value={String(draft.single)} onChange={(e) => update({ ...draft, single: e.target.value === 'true' })}>
                      <option value="true">{bi('周六上班 · 单休', 'Sat Work · 1-day off')}</option>
                      <option value="false">{bi('周六休息 · 双休', 'Sat Off · 2-day off')}</option>
                    </select>
                  </label>
                </>
              )}
            </>
          )}
          {view !== 'attendance' && (
            <label>
              <input
                type="checkbox"
                checked={autoCarry}
                onChange={(e) => setAutoCarry(e.target.checked)}
                data-testid="att-auto-carry-toggle"
              />
              {bi('新月份自动沿用上月固定薪资', 'Auto-carry fixed pay for new months')}
            </label>
          )}
        </div>
        {draft && (
          <>
            {finance ? (
              <p className="muted">
                {bi(
                  '按当前台账的考勤记录试算。切换到人事考勤可核对排班和缺勤。',
                  'Calculated from current attendance records. Switch to Attendance to verify schedules and absences.',
                )}
              </p>
            ) : (
              <p className="muted">
                {draft.mode === '大小周'
                  ? bi(
                      `${monday(draft.anchor)} 起每周交替，跨月延续。`,
                      `Alternates weekly from ${monday(draft.anchor)} across months. `,
                    )
                  : ''}
                {bi(
                  '周日默认休息。排班调整应用于本月全员，节假日请手动设置。',
                  'Sundays default to rest. Schedule overrides apply to all staff; set public holidays manually.',
                )}
              </p>
            )}
            <div className="att-fields">
              <label>
                {bi('当前员工', 'Employee')}
                <select
                  value={code}
                  disabled={!draft.people.length}
                  onChange={(e) => {
                    setCode(e.target.value);
                    setFilter(false);
                  }}
                >
                  {!draft.people.length && <option value="">{bi('未添加', 'None')}</option>}
                  {draft.people.map((p) => (
                    <option key={p.code} value={p.code}>
                      {displayPerson(p.code)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {bi('新员工代号', 'New Code')}
                <input
                  maxLength={32}
                  value={name}
                  placeholder={bi('例如 A012', 'e.g. A012')}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <button
                className="btn"
                disabled={!name.trim()}
                onClick={() => {
                  const id = name.trim();
                  if (!validCode(id) || draft.people.some((p) => p.code === id)) {
                    return setMessage(
                      bi(
                        '请使用不重复的字母、数字、中文、短横线或下划线',
                        'Use a unique code with letters, numbers, CJK, hyphen or underscore',
                      ),
                    );
                  }
                  if (update({ ...draft, people: [...draft.people, { code: id, days: {} }] })) {
                    setCode(id);
                    setName('');
                    setFilter(false);
                  }
                }}
              >
                {bi('添加员工', 'Add Staff')}
              </button>
              <button
                className="btn"
                type="button"
                data-testid="att-sync-hr"
                onClick={() => void handleSyncHrRoster()}
              >
                {bi('从花名册同步在职员工', 'Sync Active Staff from HR')}
              </button>
              {person && (
                <button
                  className="btn btn-sm"
                  onClick={async () => {
                    if (
                      await confirmDialog(
                        bi(`从本月移除 ${displayPerson(person.code)}？`, `Remove ${displayPerson(person.code)} from this month?`),
                        bi(
                          '该员工本月的考勤和工资将在保存后移除，其他月份保留。',
                          'This month’s records will be removed after saving; other months remain intact.',
                        ),
                        bi('移除', 'Remove'),
                        true,
                      )
                    ) {
                      const people = draft.people.filter((p) => p !== person);
                      if (update({ ...draft, people })) {
                        setCode(people[0]?.code ?? '');
                        setFilter(false);
                      }
                    }
                  }}
                >
                  {bi('移出本月', 'Remove')}
                </button>
              )}
              {!finance && (
                <button
                  className="btn"
                  aria-expanded={upload === 'attendance'}
                  onClick={() => {
                    setOverview(false);
                    setUpload(upload === 'attendance' ? false : 'attendance');
                  }}
                >
                  {upload === 'attendance' ? bi('收起导入', 'Hide Import') : bi('导入考勤表', 'Import Attendance')}
                </button>
              )}
              {view !== 'attendance' && (
                <button
                  className="btn"
                  type="button"
                  disabled={!draft.people.length}
                  data-testid="att-carry-fixed-pay"
                  onClick={() => void handleCarryFixedPay()}
                >
                  {bi('沿用上月固定薪资与社保基数', 'Carry Prior Fixed Pay & SS')}
                </button>
              )}
              {view !== 'attendance' && (
                <button
                  className="btn"
                  disabled={!draft.people.length}
                  aria-expanded={upload === 'pay'}
                  onClick={() => {
                    setOverview(false);
                    setUpload(upload === 'pay' ? false : 'pay');
                  }}
                >
                  {upload === 'pay' ? bi('收起计薪导入', 'Hide Pay Import') : bi('导入计件、绩效、提成', 'Import Variable Pay')}
                </button>
              )}
              {view !== 'attendance' && (
                <button
                  className="btn"
                  disabled={!draft.people.length}
                  aria-expanded={overview}
                  onClick={() => {
                    setUpload(false);
                    setOverview(!overview);
                  }}
                >
                  {overview ? bi('收起工资表', 'Hide Payroll Table') : bi('全员工资表', 'Payroll Summary')}
                </button>
              )}
              {view !== 'attendance' && (
                <button
                  className="btn"
                  type="button"
                  disabled={!draft.people.length}
                  data-testid="payroll-export-csv"
                  onClick={() => void handleExportPayrollCsv()}
                >
                  {bi('导出月度薪资 CSV', 'Export Payroll CSV')}
                </button>
              )}
            </div>
            {totals && draft.people.length > 0 && (
              <section className="att-pay" data-testid="payroll-summary">
                <b>
                  {bi(
                    `本月试算 · 已计入 ${totals.count}/${totals.entries.length} 人 · 预计实发 ${totals.net} 元`,
                    `Estimate · ${totals.count}/${totals.entries.length} Ready · Est. Net ¥${totals.net}`,
                  )}
                </b>
                <p>
                  {bi(
                    `计件 ${totals.piece} 元 · 绩效 ${totals.performance} 元 · 提成 ${totals.commission} 元`,
                    `Piece ¥${totals.piece} · Perf ¥${totals.performance} · Comm ¥${totals.commission}`,
                  )}
                </p>
                <p>
                  {bi(
                    `应发 ${totals.gross} 元 · 个人五险一金 ${totals.personal} 元 · 单位五险一金 ${totals.company} 元 · 单位成本 ${totals.cost} 元`,
                    `Gross ¥${totals.gross} · Emp SS ¥${totals.personal} · Co SS ¥${totals.company} · Cost ¥${totals.cost}`,
                  )}
                </p>
                <p>
                  {bi(
                    '缺卡和假别未定不扣款。工资未填或无效的员工未计入。个税和缴费空白项暂按零计算。',
                    'Missing punches & unconfirmed leaves are not deducted. Staff without valid base salary are excluded.',
                  )}
                </p>
                <div className="att-preview">
                  {totals.entries.map(({ code: id, result }) => (
                    <div key={id}>
                      <button
                        className="lg-link"
                        onClick={() => {
                          setCode(id);
                          setFilter(false);
                          setOverview(false);
                        }}
                      >
                        {displayPerson(id)}
                      </button>{' '}
                      ·{' '}
                      {result.error ||
                        bi(
                          `预计实发 ${result.net} 元 · 无薪缺勤 ${result.unpaid?.length} 天 · 待核实 ${result.pending} 天`,
                          `Net ¥${result.net} · Unpaid ${result.unpaid?.length}d · Pending ${result.pending}d`,
                        )}
                    </div>
                  ))}
                </div>
                <details>
                  <summary>{bi('与实发清单对账', 'Reconcile Net-Pay Sheet')}</summary>
                  <ImportAttendance project={project} files={sheetFiles} data={draft} review={totals} apply={() => {}} />
                </details>
              </section>
            )}
            {upload && (
              <ImportAttendance
                key={upload}
                variable={upload === 'pay'}
                project={project}
                files={sheetFiles}
                data={draft}
                apply={(next) => {
                  if (update(next)) {
                    setCode(code || next.people[0].code);
                    setUpload(false);
                    setMessage(bi('已导入草稿，核对后保存本月', 'Imported into draft; review and save'));
                  }
                }}
              />
            )}
            <div className="att-summary">
              <b>{bi(`应出勤 ${rows.filter((r) => r.expected).length} 天`, `Scheduled ${rows.filter((r) => r.expected).length}d`)}</b>
              {person && (
                <>
                  {' '}
                  ·{' '}
                  {bi(
                    `工作日出勤 ${rows.filter((r) => r.expected && r.attended).length} 天 · 请假 ${rows.filter((r) => r.expected && ['请假', '带薪假', '无薪缺勤'].includes(r.status)).length} 天`,
                    `Attended ${rows.filter((r) => r.expected && r.attended).length}d · Leave ${rows.filter((r) => r.expected && ['请假', '带薪假', '无薪缺勤'].includes(r.status)).length}d`,
                  )}
                  {!finance && (
                    <label>
                      <input type="checkbox" checked={filter} onChange={(e) => setFilter(e.target.checked)} />
                      {bi(
                        `只看待核实 ${rows.filter((r) => r.pending).length} 天`,
                        `Pending only (${rows.filter((r) => r.pending).length}d)`,
                      )}
                    </label>
                  )}
                </>
              )}
            </div>
            {view !== 'attendance' && person && (
              <PayrollPanel
                expanded={finance}
                key={code}
                data={draft}
                person={person}
                personName={selectedHr?.name}
                personDepartment={selectedHr?.department}
                today={today}
                change={(pay) => {
                  setDraft({ ...draft, people: draft.people.map((p) => (p === person ? { ...p, pay } : p)) });
                  setMessage(bi('尚未保存', 'Unsaved changes'));
                }}
              />
            )}
            {!person && (
              <p>
                {finance
                  ? bi(
                      '请先添加员工、从花名册同步，或切换至人事考勤导入考勤表。',
                      'Add staff, sync from HR roster, or switch to Attendance to import a sheet.',
                    )
                  : bi(
                      '添加员工、从花名册同步或导入考勤表后即可登记。当前可预览全员排班。',
                      'Add staff, sync from HR, or import a sheet to begin. Schedule preview shown below.',
                    )}
              </p>
            )}
            {!finance &&
              rows
                .filter((r) => !person || !filter || r.pending)
                .map((r) => {
                  const prefix = r.date + ' ';
                  return (
                    <div className="att-day" key={r.date} data-rest={!r.work}>
                      <b>
                        {r.date.slice(5)}{' '}
                        {locale === 'en' ? WEEKDAY_EN[r.weekday] : `周${'日一二三四五六'[r.weekday]}`}
                      </b>
                      <select
                        aria-label={prefix + bi('全员排班', 'Team schedule')}
                        value={r.override ?? ''}
                        onChange={(e) => {
                          const overrides = { ...draft.overrides };
                          if (!e.target.value) delete overrides[r.date];
                          else overrides[r.date] = e.target.value as '上班' | '休息';
                          update({ ...draft, overrides });
                        }}
                      >
                        <option value="">
                          {bi(
                            `默认 · ${r.weekday === 0 || (r.weekday === 6 && !r.single) ? '休息' : '上班'}`,
                            `Default · ${r.weekday === 0 || (r.weekday === 6 && !r.single) ? 'Rest' : 'Work'}`,
                          )}
                        </option>
                        <option value="上班">{bi('上班', 'Work')}</option>
                        <option value="休息">{bi('休息', 'Rest')}</option>
                      </select>
                      {person && (
                        <>
                          <input
                            type="time"
                            aria-label={prefix + bi('上班', 'In')}
                            value={r.punch.start}
                            onChange={(e) => edit(r.date, { start: e.target.value })}
                          />
                          <input
                            type="time"
                            aria-label={prefix + bi('下班', 'Out')}
                            value={r.punch.end}
                            onChange={(e) => edit(r.date, { end: e.target.value })}
                          />
                          <select
                            aria-label={prefix + bi('考勤状态', 'Status')}
                            value={r.punch.mark}
                            onChange={(e) => edit(r.date, { mark: e.target.value as Punch['mark'] })}
                          >
                            {marks.map((m) => (
                              <option value={m} key={m}>
                                {m || bi('自动判断', 'Auto')}
                              </option>
                            ))}
                          </select>
                          <span className={r.pending ? 'warn-text' : ''}>{r.status}</span>
                          <input
                            aria-label={prefix + bi('备注', 'Note')}
                            placeholder={bi('备注', 'Note')}
                            maxLength={100}
                            value={r.punch.note}
                            onChange={(e) => edit(r.date, { note: e.target.value })}
                          />
                        </>
                      )}
                    </div>
                  );
                })}
          </>
        )}
      </fieldset>
    </Modal>
  );
}
