import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  Commitment, CommitmentCategory, CommitmentCycle, CommitmentFilter,
  CommitmentInput, CommitmentLog, CommitmentMeta, CommitmentStatus,
  CommitmentsSummary, CompleteCommitmentInput, CompleteCommitmentResult,
} from '../core/commitments';
import { daysBetween, isYmd } from '../core/calendar';
import { FilePickerField } from './AdminModals';
import { api as baseApi, today, type HrEmployee } from './api';
import { useLocale } from './i18n';
import { attempt, confirmDialog, Icon, Modal, toast } from './ui';

type CommitmentsApi = typeof baseApi & {
  commitList: (filter?: CommitmentFilter) => Promise<Commitment[]>;
  commitSave: (input: CommitmentInput) => Promise<Commitment>;
  commitDelete: (id: number) => Promise<void>;
  commitLogs: (commitmentId?: number) => Promise<CommitmentLog[]>;
  commitComplete: (input: CompleteCommitmentInput) => Promise<CompleteCommitmentResult>;
  commitSummary: (today?: string) => Promise<CommitmentsSummary>;
  commitSaveCsv: (filter?: CommitmentFilter) => Promise<{ file: string; rows: number } | null>;
};

const api = baseApi as CommitmentsApi;

const COMMITMENT_CATEGORIES: readonly CommitmentCategory[] = [
  'lease', 'vehicle', 'subscription', 'compliance', 'utility', 'insurance',
];
const COMMITMENT_CYCLES: readonly CommitmentCycle[] = [
  'monthly', 'quarterly', 'semiannual', 'yearly', 'once',
];
const COMMITMENT_STATUSES: readonly CommitmentStatus[] = ['active', 'paused', 'ended'];
const DEFAULT_COMMITMENT_REMIND_DAYS: readonly number[] = [30, 7, 1];

function advanceCommitmentDate(baseDate: string, cycle: CommitmentCycle): string {
  const months = cycle === 'monthly' ? 1 : cycle === 'quarterly' ? 3 : cycle === 'semiannual' ? 6 : cycle === 'yearly' ? 12 : 0;
  if (!months || !isYmd(baseDate)) return baseDate;
  const [y, m, d] = baseDate.split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const targetDay = Math.min(d, lastDay);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${String(targetYear).padStart(4, '0')}-${p(targetMonthIndex + 1)}-${p(targetDay)}`;
}

const CAT_LABELS: Record<CommitmentCategory, [string, string]> = {
  lease: ['房租物业', 'Lease & Property'],
  vehicle: ['公司车辆', 'Company Fleet'],
  subscription: ['软件订阅', 'Subscriptions'],
  compliance: ['证照年检', 'Compliance'],
  utility: ['水电快递', 'Utilities & Courier'],
  insurance: ['保险', 'Insurance'],
};

const CYCLE_LABELS: Record<CommitmentCycle, [string, string]> = {
  monthly: ['按月', 'Monthly'],
  quarterly: ['按季', 'Quarterly'],
  semiannual: ['每半年', 'Semi-annual'],
  yearly: ['按年', 'Yearly'],
  once: ['一次性', 'One-time'],
};

const STATUS_LABELS: Record<CommitmentStatus, [string, string]> = {
  active: ['生效中', 'Active'],
  paused: ['已暂停', 'Paused'],
  ended: ['已终止', 'Ended'],
};

const CURRENCIES = ['CNY', 'USD', 'EUR', 'HKD', 'GBP', 'JPY'];

function fmtMoney(cents: number, currency = 'CNY'): string {
  const num = (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (currency === 'CNY') return `¥${num}`;
  return `${currency} ${num}`;
}

function fmtCurrencyKpi(byCur: Record<string, number> | undefined, fallbackCents: number): { main: string; hint: string } {
  const entries = Object.entries(byCur ?? {})
    .filter(([, v]) => v > 0)
    .sort(([a], [b]) => (a === 'CNY' ? -1 : b === 'CNY' ? 1 : a.localeCompare(b)));
  if (entries.length === 0) return { main: fmtMoney(fallbackCents, 'CNY'), hint: '' };
  if (entries.length === 1) return { main: fmtMoney(entries[0][1], entries[0][0]), hint: '' };
  return {
    main: fmtMoney(entries[0][1], entries[0][0]),
    hint: entries.map(([c, v]) => fmtMoney(v, c)).join(' + '),
  };
}

function centsToYuanText(cents: number | undefined | null): string {
  if (cents === undefined || cents === null || !Number.isFinite(cents)) return '';
  if (cents === 0) return '0';
  return (cents / 100).toFixed(2).replace(/\.00$/, '');
}

function yuanTextToCents(raw: string, label: string): number {
  const clean = raw.trim().replace(/,/g, '');
  if (!clean) return 0;
  const n = Number(clean);
  if (!Number.isFinite(n) || n < 0) throw new Error(label);
  return Math.round(n * 100);
}

function statusPillClass(status: CommitmentStatus): string {
  if (status === 'active') return 'v5-status-pill st-active';
  if (status === 'paused') return 'v5-status-pill st-suspended';
  return 'v5-status-pill st-retired';
}

const EMPTY_SUMMARY: CommitmentsSummary = {
  monthlyFixedBurnCents: 0,
  monthlyBurnByCurrency: {},
  due30Count: 0,
  due30Cents: 0,
  due30ByCurrency: {},
  overdueCount: 0,
  overdueCents: 0,
  overdueByCurrency: {},
  activeCount: 0,
  pausedCount: 0,
  endedCount: 0,
  totalCount: 0,
};

interface CommitmentDraft {
  id?: number;
  category: CommitmentCategory;
  title: string;
  vendor: string;
  accountRef: string;
  owner: string;
  cycle: CommitmentCycle;
  amountYuan: string;
  currency: string;
  nextDueDate: string;
  remindDaysText: string;
  status: CommitmentStatus;
  plateNo: string;
  insuranceCo: string;
  mileageKm: string;
  address: string;
  depositYuan: string;
  regNo: string;
  authority: string;
  fileId: number | null;
  fileName: string;
  note: string;
}

function makeDraft(item?: Commitment, defaultCategory?: CommitmentCategory): CommitmentDraft {
  if (!item) {
    return {
      category: defaultCategory ?? 'lease',
      title: '',
      vendor: '',
      accountRef: '',
      owner: '',
      cycle: 'monthly',
      amountYuan: '',
      currency: 'CNY',
      nextDueDate: '',
      remindDaysText: DEFAULT_COMMITMENT_REMIND_DAYS.join(', '),
      status: 'active',
      plateNo: '',
      insuranceCo: '',
      mileageKm: '',
      address: '',
      depositYuan: '',
      regNo: '',
      authority: '',
      fileId: null,
      fileName: '',
      note: '',
    };
  }
  return {
    id: item.id,
    category: item.category,
    title: item.title,
    vendor: item.vendor,
    accountRef: item.accountRef,
    owner: item.owner,
    cycle: item.cycle,
    amountYuan: centsToYuanText(item.amountCents),
    currency: item.currency || 'CNY',
    nextDueDate: item.nextDueDate,
    remindDaysText: item.remindDays.join(', '),
    status: item.status,
    plateNo: item.meta.plateNo ?? '',
    insuranceCo: item.meta.insuranceCo ?? '',
    mileageKm: item.meta.mileageKm !== undefined ? String(item.meta.mileageKm) : '',
    address: item.meta.address ?? '',
    depositYuan: item.meta.depositCents !== undefined ? centsToYuanText(item.meta.depositCents) : '',
    regNo: item.meta.regNo ?? '',
    authority: item.meta.authority ?? '',
    fileId: item.fileId,
    fileName: item.fileName,
    note: item.note,
  };
}

function CommitmentEditorModal({
  initial,
  hrEmployees,
  onClose,
  onSaved,
}: {
  initial: CommitmentDraft;
  hrEmployees: HrEmployee[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [d, setD] = useState<CommitmentDraft>(initial);

  const save = async () => {
    const res = await attempt(async () => {
      if (!d.title.trim()) throw new Error(bi('请填写事项名称', 'Title is required'));
      const amountCents = yuanTextToCents(d.amountYuan, bi('每期金额必须为非负数字', 'Amount must be a non-negative number'));
      const meta: CommitmentMeta = {};
      if (d.category === 'vehicle') {
        if (d.plateNo.trim()) meta.plateNo = d.plateNo.trim();
        if (d.insuranceCo.trim()) meta.insuranceCo = d.insuranceCo.trim();
        if (d.mileageKm.trim()) {
          const km = Number(d.mileageKm.trim());
          if (!Number.isFinite(km) || km < 0) throw new Error(bi('当前里程必须为非负数字', 'Mileage must be a non-negative number'));
          meta.mileageKm = Math.round(km);
        }
      } else if (d.category === 'lease') {
        if (d.address.trim()) meta.address = d.address.trim();
        if (d.depositYuan.trim()) {
          meta.depositCents = yuanTextToCents(d.depositYuan, bi('押金必须为非负数字', 'Deposit must be a non-negative number'));
        }
      } else if (d.category === 'compliance') {
        if (d.regNo.trim()) meta.regNo = d.regNo.trim();
        if (d.authority.trim()) meta.authority = d.authority.trim();
      }
      const payload: CommitmentInput = {
        id: d.id,
        category: d.category,
        title: d.title.trim(),
        vendor: d.vendor.trim(),
        accountRef: d.accountRef.trim(),
        owner: d.owner.trim(),
        cycle: d.cycle,
        amountCents,
        currency: d.currency.trim().toUpperCase() || 'CNY',
        nextDueDate: d.nextDueDate.trim(),
        remindDays: d.remindDaysText.trim() || DEFAULT_COMMITMENT_REMIND_DAYS.join(','),
        status: d.status,
        meta,
        fileId: d.fileId,
        note: d.note.trim(),
      };
      return api.commitSave(payload);
    }, bi('已保存周期台账', 'Commitment saved'));

    if (res) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={<><Icon name="clock" /> {d.id ? bi('编辑周期台账', 'Edit Commitment') : bi('登记周期台账', 'New Commitment')}</>}
      onClose={onClose}
      width={620}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" type="button" onClick={save} data-testid="commit-modal-save">
            {bi('保存', 'Save')}
          </button>
        </>
      }
    >
      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('类别 *', 'Category *')}</span>
          <select
            className="input"
            value={d.category}
            onChange={(e) => setD({ ...d, category: e.target.value as CommitmentCategory })}
            data-testid="commit-input-category"
          >
            {COMMITMENT_CATEGORIES.map((c) => (
              <option key={c} value={c}>{bi(CAT_LABELS[c][0], CAT_LABELS[c][1])}</option>
            ))}
          </select>
        </label>
        <label className="form-row grow">
          <span>{bi('事项名称 *', 'Title *')}</span>
          <input
            className="input"
            value={d.title}
            onChange={(e) => setD({ ...d, title: e.target.value })}
            placeholder={bi('如 总部办公室房租 / 浙A·88888 年检与交强险', 'e.g. HQ Office Lease / Fleet Inspection')}
            autoFocus
            data-testid="commit-input-title"
          />
        </label>
      </div>

      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('供应商 / 收款方', 'Vendor / Payee')}</span>
          <input
            className="input"
            value={d.vendor}
            onChange={(e) => setD({ ...d, vendor: e.target.value })}
            placeholder={bi('物业公司 / 保险机构 / 云服务商', 'Landlord / Insurer / SaaS Vendor')}
          />
        </label>
        <label className="form-row grow">
          <span>{bi('账号 / 合同编号', 'Account / Contract Ref')}</span>
          <input
            className="input mono"
            value={d.accountRef}
            onChange={(e) => setD({ ...d, accountRef: e.target.value })}
            placeholder={bi('如 HT-2026-018 / 户号', 'e.g. CT-2026-018 / Account ID')}
          />
        </label>
      </div>

      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('周期 *', 'Cycle *')}</span>
          <select
            className="input"
            value={d.cycle}
            onChange={(e) => setD({ ...d, cycle: e.target.value as CommitmentCycle })}
            data-testid="commit-input-cycle"
          >
            {COMMITMENT_CYCLES.map((cy) => (
              <option key={cy} value={cy}>{bi(CYCLE_LABELS[cy][0], CYCLE_LABELS[cy][1])}</option>
            ))}
          </select>
        </label>
        <label className="form-row grow">
          <span>{bi('每期金额（元）', 'Amount')}</span>
          <input
            className="input mono"
            type="number"
            min="0"
            step="0.01"
            value={d.amountYuan}
            onChange={(e) => setD({ ...d, amountYuan: e.target.value })}
            placeholder="0.00"
            data-testid="commit-input-amount"
          />
        </label>
        <label className="form-row" style={{ width: 110 }}>
          <span>{bi('币种', 'Currency')}</span>
          <select
            className="input mono"
            value={CURRENCIES.includes(d.currency) ? d.currency : 'CNY'}
            onChange={(e) => setD({ ...d, currency: e.target.value })}
          >
            {CURRENCIES.map((cur) => <option key={cur} value={cur}>{cur}</option>)}
          </select>
        </label>
      </div>

      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('下次到期日（自动同步提醒）', 'Next Due Date')}</span>
          <input
            className="input mono"
            type="date"
            value={d.nextDueDate}
            onChange={(e) => setD({ ...d, nextDueDate: e.target.value })}
            data-testid="commit-input-due"
          />
        </label>
        <label className="form-row grow">
          <span>{bi('提前提醒天数（逗号分隔）', 'Remind Days (comma-separated)')}</span>
          <input
            className="input mono"
            value={d.remindDaysText}
            onChange={(e) => setD({ ...d, remindDaysText: e.target.value })}
            placeholder="30, 7, 1"
          />
        </label>
        <label className="form-row" style={{ width: 120 }}>
          <span>{bi('台账状态', 'Status')}</span>
          <select
            className="input"
            value={d.status}
            onChange={(e) => setD({ ...d, status: e.target.value as CommitmentStatus })}
            data-testid="commit-input-status"
          >
            {COMMITMENT_STATUSES.map((st) => (
              <option key={st} value={st}>{bi(STATUS_LABELS[st][0], STATUS_LABELS[st][1])}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('内部负责人', 'Internal Owner')}</span>
          <input
            className="input"
            list="commit-hr-employees"
            value={d.owner}
            onChange={(e) => setD({ ...d, owner: e.target.value })}
            placeholder={bi('跟进续费/年检的同事（支持花名册联想）', 'Person responsible (HR autocomplete)')}
          />
          <datalist id="commit-hr-employees">
            {hrEmployees.map((emp) => (
              <option key={emp.id} value={emp.name}>
                {[emp.empCode, emp.department].filter(Boolean).join(' · ')}
              </option>
            ))}
          </datalist>
        </label>
      </div>

      {d.category === 'vehicle' && (
        <div className="row gap">
          <label className="form-row grow">
            <span>{bi('车牌号', 'Plate No.')}</span>
            <input
              className="input mono"
              value={d.plateNo}
              onChange={(e) => setD({ ...d, plateNo: e.target.value })}
              placeholder={bi('如 浙A·88888', 'e.g. ABC-1234')}
            />
          </label>
          <label className="form-row grow">
            <span>{bi('承保公司', 'Insurance Co.')}</span>
            <input
              className="input"
              value={d.insuranceCo}
              onChange={(e) => setD({ ...d, insuranceCo: e.target.value })}
              placeholder={bi('平安 / 人保 / 太保', 'Insurer name')}
            />
          </label>
          <label className="form-row" style={{ width: 140 }}>
            <span>{bi('当前里程 (km)', 'Mileage (km)')}</span>
            <input
              className="input mono"
              type="number"
              min="0"
              step="1"
              value={d.mileageKm}
              onChange={(e) => setD({ ...d, mileageKm: e.target.value })}
              placeholder="35000"
            />
          </label>
        </div>
      )}

      {d.category === 'lease' && (
        <div className="row gap">
          <label className="form-row grow">
            <span>{bi('场地 / 物业地址', 'Property Address')}</span>
            <input
              className="input"
              value={d.address}
              onChange={(e) => setD({ ...d, address: e.target.value })}
              placeholder={bi('园区楼栋 / 厂房地址', 'Building / Factory address')}
            />
          </label>
          <label className="form-row" style={{ width: 160 }}>
            <span>{bi('租赁押金（元）', 'Deposit')}</span>
            <input
              className="input mono"
              type="number"
              min="0"
              step="0.01"
              value={d.depositYuan}
              onChange={(e) => setD({ ...d, depositYuan: e.target.value })}
              placeholder="0.00"
            />
          </label>
        </div>
      )}

      {d.category === 'compliance' && (
        <div className="row gap">
          <label className="form-row grow">
            <span>{bi('证照 / 注册编号', 'Registration No.')}</span>
            <input
              className="input mono"
              value={d.regNo}
              onChange={(e) => setD({ ...d, regNo: e.target.value })}
              placeholder={bi('海关编码 / ISO 证书号 / 商标号', 'License / ISO / Reg ID')}
            />
          </label>
          <label className="form-row grow">
            <span>{bi('主管 / 发证机关', 'Issuing Authority')}</span>
            <input
              className="input"
              value={d.authority}
              onChange={(e) => setD({ ...d, authority: e.target.value })}
              placeholder={bi('市场监管局 / 海关 / 认证机构', 'Regulatory body / Certifier')}
            />
          </label>
        </div>
      )}

      <FilePickerField
        label={bi('关联合同 / 保单 / 证照文件（可选）', 'Linked Contract / Policy / License File (optional)')}
        fileId={d.fileId}
        fileName={d.fileName}
        onPick={(f) => setD({ ...d, fileId: f.id, fileName: f.name })}
        placeholder={bi('搜索 Vektor 内合同、保单、行驶证或营业执照…', 'Search indexed contracts, policies, or licenses…')}
      />

      <label className="form-row">
        <span>{bi('备注', 'Notes')}</span>
        <input
          className="input"
          value={d.note}
          onChange={(e) => setD({ ...d, note: e.target.value })}
          placeholder={bi('付款账户、开票要求、续约阶梯涨幅等说明…', 'Payment bank info, invoicing rules, renewal terms…')}
        />
      </label>
    </Modal>
  );
}

function CompletePeriodModal({
  item,
  onClose,
  onCompleted,
}: {
  item: Commitment;
  onClose: () => void;
  onCompleted: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [completedDate, setCompletedDate] = useState<string>(today());
  const [amountYuan, setAmountYuan] = useState<string>(centsToYuanText(item.amountCents));
  const [handler, setHandler] = useState<string>(item.owner);
  const [fileId, setFileId] = useState<number | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [note, setNote] = useState<string>('');

  const previewNextDue = useMemo(() => {
    if (item.cycle === 'once') return null;
    const base = isYmd(item.nextDueDate) ? item.nextDueDate : (isYmd(completedDate) ? completedDate : '');
    if (!base) return null;
    try {
      return advanceCommitmentDate(base, item.cycle);
    } catch {
      return null;
    }
  }, [item.cycle, item.nextDueDate, completedDate]);

  const submit = async () => {
    const res = await attempt(async () => {
      const amountCents = yuanTextToCents(amountYuan, bi('实付金额必须为非负数字', 'Actual amount must be non-negative'));
      return api.commitComplete({
        commitmentId: item.id,
        completedDate: completedDate.trim() || today(),
        amountCents,
        handler: handler.trim(),
        fileId,
        note: note.trim(),
      });
    });

    if (res) {
      toast(
        item.cycle === 'once'
          ? bi('已登记完成并将一次性事项标记为「已终止」', 'Completed and marked one-time commitment as ended')
          : bi(`已登记本期完成，下期到期日已顺延至 ${res.nextDueDate}`, `Completed; next due date rolled to ${res.nextDueDate}`),
        'ok',
      );
      await onCompleted();
      onClose();
    }
  };

  return (
    <Modal
      title={
        <>
          <Icon name="check" />{' '}
          {item.cycle === 'once'
            ? bi('登记完成并归档', 'Complete & End Commitment')
            : bi('完成本期并顺延下期', 'Complete Period & Rollover')}
        </>
      }
      onClose={onClose}
      width={540}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" type="button" onClick={submit} data-testid="commit-complete-submit">
            {item.cycle === 'once'
              ? bi('确认完成', 'Confirm Completion')
              : bi('确认完成并顺延', 'Confirm & Rollover')}
          </button>
        </>
      }
    >
      <div className="v5-social-nested" style={{ marginBottom: 12 }}>
        <div className="row between center gap">
          <b>{item.title}</b>
          <span className="v5-status-pill mode-reusable">
            {bi(CYCLE_LABELS[item.cycle][0], CYCLE_LABELS[item.cycle][1])}
          </span>
        </div>
        <div className="small muted">
          {item.cycle === 'once' ? (
            bi('一次性事项：完成后将写入履约记录并自动置为「已终止」。', 'One-time item: completing records a log and sets status to Ended.')
          ) : (
            <>
              {bi('到期日顺延预览：', 'Due date rollover preview: ')}
              <b className="mono">{item.nextDueDate || bi('未设', 'None')}</b>
              {' → '}
              <b className="mono">{previewNextDue || '—'}</b>
            </>
          )}
        </div>
      </div>

      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('实际完成 / 付款日期 *', 'Completed / Paid Date *')}</span>
          <input
            className="input mono"
            type="date"
            value={completedDate}
            onChange={(e) => setCompletedDate(e.target.value)}
            data-testid="commit-complete-date"
          />
        </label>
        <label className="form-row grow">
          <span>{bi(`实付金额（${item.currency}）`, `Actual Amount (${item.currency})`)}</span>
          <input
            className="input mono"
            type="number"
            min="0"
            step="0.01"
            value={amountYuan}
            onChange={(e) => setAmountYuan(e.target.value)}
            data-testid="commit-complete-amount"
          />
        </label>
      </div>

      <label className="form-row">
        <span>{bi('经办人', 'Handler')}</span>
        <input
          className="input"
          value={handler}
          onChange={(e) => setHandler(e.target.value)}
          placeholder={bi('付款或办理年检的同事', 'Person who handled this period')}
        />
      </label>

      <FilePickerField
        label={bi('回单 / 发票 / 年检合格凭证（可选）', 'Receipt / Invoice / Inspection Proof (optional)')}
        fileId={fileId}
        fileName={fileName}
        onPick={(f) => { setFileId(f.id); setFileName(f.name); }}
        placeholder={bi('搜索 Vektor 内银行回单、发票或年检报告…', 'Search indexed receipts, invoices, or reports…')}
      />

      <label className="form-row">
        <span>{bi('本期备注', 'Period Note')}</span>
        <input
          className="input"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={bi('如 实付含滞纳金 / 已拿到电子发票…', 'e.g. Paid via bank transfer / invoice received…')}
        />
      </label>
    </Modal>
  );
}

export function CommitmentsDesk({
  dataVersion,
  initialSearch,
  onSelectFile,
  onChanged,
}: {
  dataVersion: number;
  initialSearch?: string;
  onSelectFile: (id: number) => void;
  onChanged: () => void;
}) {
  const { bi } = useLocale();
  const [items, setItems] = useState<Commitment[]>([]);
  const [allItems, setAllItems] = useState<Commitment[]>([]);
  const [hrEmployees, setHrEmployees] = useState<HrEmployee[]>([]);
  const [logs, setLogs] = useState<CommitmentLog[]>([]);
  const [summary, setSummary] = useState<CommitmentsSummary>(EMPTY_SUMMARY);

  const [category, setCategory] = useState<CommitmentCategory | ''>('');
  const [status, setStatus] = useState<CommitmentStatus | ''>('');
  const [q, setQ] = useState(initialSearch ?? '');
  useEffect(() => {
    if (initialSearch !== undefined) setQ(initialSearch);
  }, [initialSearch]);
  const [subView, setSubView] = useState<'list' | 'logs'>('list');
  const [logCommitmentId, setLogCommitmentId] = useState<number>(0);

  const [editDraft, setEditDraft] = useState<CommitmentDraft | null>(null);
  const [completeTarget, setCompleteTarget] = useState<Commitment | null>(null);

  const todayStr = today();

  const loadData = useCallback(async () => {
    const filter: CommitmentFilter = {
      q: q.trim() || undefined,
      category: category || undefined,
      status: status || undefined,
    };
    const [filtered, full, sum, logList, hrs] = await Promise.all([
      api.commitList(filter),
      api.commitList({}),
      api.commitSummary(todayStr),
      api.commitLogs(logCommitmentId > 0 ? logCommitmentId : undefined),
      baseApi.hrList().catch(() => [] as HrEmployee[]),
    ]);
    setItems(filtered);
    setAllItems(full);
    setSummary(sum);
    setLogs(logList);
    setHrEmployees(hrs);
  }, [q, category, status, logCommitmentId, todayStr]);

  useEffect(() => {
    void loadData();
  }, [dataVersion, loadData]);

  const refreshAll = async () => {
    await loadData();
    onChanged();
  };

  const categoryCounts = useMemo(() => {
    const map: Record<string, number> = { all: allItems.length };
    for (const c of COMMITMENT_CATEGORIES) map[c] = 0;
    for (const it of allItems) {
      map[it.category] = (map[it.category] ?? 0) + 1;
    }
    return map;
  }, [allItems]);

  const burnKpi = useMemo(
    () => fmtCurrencyKpi(summary.monthlyBurnByCurrency, summary.monthlyFixedBurnCents),
    [summary.monthlyBurnByCurrency, summary.monthlyFixedBurnCents],
  );
  const due30Kpi = useMemo(
    () => fmtCurrencyKpi(summary.due30ByCurrency, summary.due30Cents),
    [summary.due30ByCurrency, summary.due30Cents],
  );
  const overdueKpi = useMemo(
    () => fmtCurrencyKpi(summary.overdueByCurrency, summary.overdueCents),
    [summary.overdueByCurrency, summary.overdueCents],
  );

  const handleDelete = async (it: Commitment) => {
    const ok = await confirmDialog(
      bi('删除周期台账', 'Delete Commitment'),
      bi(
        `确定删除「${it.title}」及其全部履约/缴费记录吗？此操作不可恢复。`,
        `Delete "${it.title}" and all of its completion logs? This cannot be undone.`,
      ),
      bi('确认删除', 'Delete'),
      true,
    );
    if (!ok) return;
    await attempt(() => api.commitDelete(it.id), bi('已删除台账记录', 'Commitment deleted'));
    if (logCommitmentId === it.id) setLogCommitmentId(0);
    await refreshAll();
  };

  const handleExportCsv = () =>
    attempt(async () => {
      const filter: CommitmentFilter = {
        q: q.trim() || undefined,
        category: category || undefined,
        status: status || undefined,
      };
      const res = await api.commitSaveCsv(filter);
      if (res) {
        toast(bi(`已导出 ${res.rows} 条记录到 ${res.file}`, `Exported ${res.rows} rows to ${res.file}`), 'ok');
      }
      return res;
    });

  const openLogsFor = (commitmentId: number) => {
    setLogCommitmentId(commitmentId);
    setSubView('logs');
  };

  const renderDueBadge = (it: Commitment) => {
    if (!it.nextDueDate) {
      return <span className="muted small">{bi('未设到期日', 'No due date')}</span>;
    }
    const left = isYmd(it.nextDueDate) ? daysBetween(todayStr, it.nextDueDate) : null;
    if (it.status !== 'active' || left === null) {
      return <span className="mono small">{it.nextDueDate}</span>;
    }
    if (left < 0) {
      return (
        <>
          <b className="mono">{it.nextDueDate}</b>
          <span className="v5-status-pill st-canceled">
            {bi(`已逾期 ${-left} 天`, `${-left}d overdue`)}
          </span>
        </>
      );
    }
    if (left === 0) {
      return (
        <>
          <b className="mono">{it.nextDueDate}</b>
          <span className="v5-status-pill is-warn">{bi('今天到期', 'Due today')}</span>
        </>
      );
    }
    if (left <= 30) {
      return (
        <>
          <b className="mono">{it.nextDueDate}</b>
          <span className="v5-status-pill is-warn">
            {bi(`${left} 天后到期`, `In ${left}d`)}
          </span>
        </>
      );
    }
    return (
      <>
        <b className="mono">{it.nextDueDate}</b>
        <span className="muted small">{bi(`还有 ${left} 天`, `${left}d left`)}</span>
      </>
    );
  };

  const renderMetaChips = (it: Commitment) => {
    const chips: string[] = [];
    if (it.meta.plateNo) chips.push(`${bi('车牌', 'Plate')}: ${it.meta.plateNo}`);
    if (it.meta.insuranceCo) chips.push(`${bi('承保', 'Insurer')}: ${it.meta.insuranceCo}`);
    if (typeof it.meta.mileageKm === 'number') chips.push(`${bi('里程', 'Mileage')}: ${it.meta.mileageKm.toLocaleString()} km`);
    if (it.meta.address) chips.push(`${bi('地址', 'Address')}: ${it.meta.address}`);
    if (typeof it.meta.depositCents === 'number') chips.push(`${bi('押金', 'Deposit')}: ${fmtMoney(it.meta.depositCents, it.currency)}`);
    if (it.meta.regNo) chips.push(`${bi('证号', 'Reg No.')}: ${it.meta.regNo}`);
    if (it.meta.authority) chips.push(`${bi('机关', 'Authority')}: ${it.meta.authority}`);
    return chips;
  };

  return (
    <div className="v5-admin-section v5-commit-desk" data-testid="commitments-desk">
      {/* KPI Bar */}
      <div className="v5-admin-kpis" data-testid="commit-kpis">
        <div className="v5-stat-card">
          <span className="muted small">{bi('月均固定支出估算', 'Est. Monthly Fixed Burn')}</span>
          <b className="mono" data-testid="commit-kpi-burn">
            {burnKpi.main}
          </b>
          {burnKpi.hint && <span className="muted small mono" data-testid="commit-kpi-burn-ccy">{burnKpi.hint}</span>}
        </div>
        <div className={`v5-stat-card ${summary.due30Count > 0 ? 'has-warn' : ''}`}>
          <span className="muted small">{bi('30天内到期（笔数 / 金额）', 'Due Within 30 Days')}</span>
          <b className="mono" data-testid="commit-kpi-due30">
            {bi(`${summary.due30Count} 笔 · ${due30Kpi.main}`, `${summary.due30Count} · ${due30Kpi.main}`)}
          </b>
          {due30Kpi.hint && <span className="muted small mono" data-testid="commit-kpi-due30-ccy">{due30Kpi.hint}</span>}
        </div>
        <div className={`v5-stat-card ${summary.overdueCount > 0 ? 'has-warn' : ''}`}>
          <span className="muted small">{bi('已逾期项', 'Overdue Items')}</span>
          <b className={`mono ${summary.overdueCount > 0 ? 'is-received' : ''}`} data-testid="commit-kpi-overdue">
            {bi(`${summary.overdueCount} 项`, `${summary.overdueCount}`)}
          </b>
          {summary.overdueCents > 0 && (
            <span className="muted small mono" data-testid="commit-kpi-overdue-ccy">
              {overdueKpi.hint || overdueKpi.main}
            </span>
          )}
        </div>
        <div className="v5-stat-card">
          <span className="muted small">{bi('生效台账数', 'Active Commitments')}</span>
          <b className="mono is-created" data-testid="commit-kpi-active">
            {bi(`${summary.activeCount} / ${summary.totalCount} 项`, `${summary.activeCount} / ${summary.totalCount}`)}
          </b>
        </div>
      </div>

      {/* Category filter pills */}
      <div className="v5-daily-stats v5-commit-pills" role="group" aria-label={bi('类别筛选', 'Category filter')}>
        <button
          type="button"
          className={`v5-daily-stat ${category === '' ? 'is-info' : ''}`}
          onClick={() => { setCategory(''); setSubView('list'); }}
          data-testid="commit-cat-all"
        >
          {bi('全部', 'All')} ({categoryCounts.all ?? 0})
        </button>
        {COMMITMENT_CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            className={`v5-daily-stat ${category === c ? 'is-info' : ''}`}
            onClick={() => { setCategory(c); setSubView('list'); }}
            data-testid={`commit-cat-${c}`}
          >
            {bi(CAT_LABELS[c][0], CAT_LABELS[c][1])} ({categoryCounts[c] ?? 0})
          </button>
        ))}
      </div>

      {/* Toolbar */}
      <div className="v5-admin-toolbar">
        <input
          className="input input-sm"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={bi('搜名称、供应商、车牌、证号、负责人…', 'Search title, vendor, plate, reg no., owner…')}
          data-testid="commit-search"
        />
        <select
          className="input input-sm"
          value={status}
          onChange={(e) => setStatus(e.target.value as CommitmentStatus | '')}
          data-testid="commit-status-filter"
        >
          <option value="">{bi('全部状态', 'All Statuses')}</option>
          {COMMITMENT_STATUSES.map((st) => (
            <option key={st} value={st}>{bi(STATUS_LABELS[st][0], STATUS_LABELS[st][1])}</option>
          ))}
        </select>

        <div className="row gap center">
          <button
            type="button"
            className={`btn btn-sm ${subView === 'list' ? 'btn-on' : ''}`}
            onClick={() => setSubView('list')}
            data-testid="commit-view-list"
          >
            <Icon name="list" size={14} /> {bi('周期台账', 'Commitments')} ({items.length})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${subView === 'logs' ? 'btn-on' : ''}`}
            onClick={() => setSubView('logs')}
            data-testid="commit-view-logs"
          >
            <Icon name="history" size={14} /> {bi('履约记录', 'History Logs')} ({logs.length})
          </button>
        </div>

        <div className="spacer" />

        <button type="button" className="btn btn-sm" onClick={handleExportCsv} data-testid="commit-export-csv">
          <Icon name="share" size={14} /> {bi('导出 CSV', 'Export CSV')}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => setEditDraft(makeDraft(undefined, category || undefined))}
          data-testid="commit-new-btn"
        >
          <Icon name="plus" size={14} /> {bi('登记周期事项', 'New Commitment')}
        </button>
      </div>

      {subView === 'list' ? (
        !items.length ? (
          <div className="empty-state" data-testid="commit-empty">
            <Icon name="clock" size={32} />
            <h3>{bi('暂无周期性支出与合规台账', 'No Recurring Commitments Yet')}</h3>
            <p>
              {bi(
                '集中管理房租物业、公司车辆年检保险、软件订阅、证照年报与水电快递；每期完成后一键顺延下期并自动刷新到期提醒。',
                'Track leases, fleet inspections, SaaS renewals, compliance filings, and utilities with one-click period rollover and automatic reminder re-arming.',
              )}
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setEditDraft(makeDraft(undefined, category || undefined))}
            >
              {bi('登记第一条周期事项', 'Add First Commitment')}
            </button>
          </div>
        ) : (
          <div className="v5-item-list" data-testid="commit-list">
            {items.map((it) => {
              const left = it.status === 'active' && isYmd(it.nextDueDate) ? daysBetween(todayStr, it.nextDueDate) : null;
              const isAlert = left !== null && left <= 30;
              const metaChips = renderMetaChips(it);
              return (
                <div
                  key={it.id}
                  className={`v5-item-card ${isAlert ? 'is-low' : ''}`}
                  data-testid={`commit-card-${it.id}`}
                >
                  <div className="v5-phone-head">
                    <div className="v5-phone-title">
                      <span className="v5-device-chip">
                        {bi(CAT_LABELS[it.category][0], CAT_LABELS[it.category][1])}
                      </span>
                      <b>{it.title}</b>
                      <span className={statusPillClass(it.status)}>
                        {bi(STATUS_LABELS[it.status][0], STATUS_LABELS[it.status][1])}
                      </span>
                      <span className="v5-status-pill mode-reusable">
                        {bi(CYCLE_LABELS[it.cycle][0], CYCLE_LABELS[it.cycle][1])}
                      </span>
                    </div>
                    <div className="row gap center">
                      <b className="mono">{fmtMoney(it.amountCents, it.currency)}</b>
                      {it.status !== 'ended' && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => setCompleteTarget(it)}
                          data-testid={`commit-complete-btn-${it.id}`}
                        >
                          <Icon name="check" size={14} />{' '}
                          {it.cycle === 'once'
                            ? bi('完成并归档', 'Complete & End')
                            : bi('完成本期并顺延下期', 'Complete & Rollover')}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => openLogsFor(it.id)}
                        data-testid={`commit-logs-btn-${it.id}`}
                      >
                        <Icon name="history" size={14} /> {bi('记录', 'Logs')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setEditDraft(makeDraft(it))}
                        data-testid={`commit-edit-btn-${it.id}`}
                      >
                        {bi('编辑', 'Edit')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => void handleDelete(it)}
                        data-testid={`commit-del-btn-${it.id}`}
                      >
                        {bi('删除', 'Delete')}
                      </button>
                    </div>
                  </div>

                  <div className="v5-item-meta">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {bi('下次到期：', 'Next Due: ')}
                      {renderDueBadge(it)}
                    </span>
                    {it.vendor && (
                      <span>
                        {bi('供应商：', 'Vendor: ')}
                        <b>{it.vendor}</b>
                      </span>
                    )}
                    {it.accountRef && (
                      <span>
                        {bi('编号/账号：', 'Ref: ')}
                        <span className="mono">{it.accountRef}</span>
                      </span>
                    )}
                    {it.owner && (
                      <span>
                        {bi('负责人：', 'Owner: ')}
                        <b>{it.owner}</b>
                      </span>
                    )}
                    <span>
                      {bi('提前提醒：', 'Remind: ')}
                      <span className="mono">{it.remindDays.join('/')}</span> {bi('天', 'd')}
                    </span>
                    {it.fileId ? (
                      <button
                        type="button"
                        className="link"
                        onClick={() => onSelectFile(it.fileId!)}
                      >
                        <Icon name="file" size={12} /> {it.fileName || bi(`凭证 #${it.fileId}`, `File #${it.fileId}`)}
                      </button>
                    ) : it.fileName ? (
                      <span className="muted small">
                        <Icon name="file" size={12} /> {it.fileName} ({bi('已移出索引', 'unlinked')})
                      </span>
                    ) : null}
                  </div>

                  {(metaChips.length > 0 || it.note) && (
                    <div className="v5-item-meta">
                      {metaChips.map((chip) => (
                        <span key={chip} className="pill">{chip}</span>
                      ))}
                      {it.note && <span className="muted">{it.note}</span>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : (
        /* History Logs View */
        <div className="v5-admin-logs-panel" data-testid="commit-logs-pane">
          <div className="row between center gap">
            <div className="row center gap">
              <b>{bi('履约与续费历史记录', 'Completion & Renewal History')}</b>
              <select
                className="input input-sm"
                value={logCommitmentId}
                onChange={(e) => setLogCommitmentId(Number(e.target.value))}
                data-testid="commit-logs-filter"
              >
                <option value={0}>{bi('全部台账项目', 'All Commitments')}</option>
                {allItems.map((it) => (
                  <option key={it.id} value={it.id}>
                    [{bi(CAT_LABELS[it.category][0], CAT_LABELS[it.category][1])}] {it.title}
                  </option>
                ))}
              </select>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => setSubView('list')}>
              {bi('返回台账列表', 'Back to Commitments')}
            </button>
          </div>

          {!logs.length ? (
            <div className="empty-state" style={{ margin: '20px auto' }}>
              <p className="muted">
                {bi('暂无完成记录。点击台账中的「完成本期并顺延下期」即可自动沉淀回单与实付台账。', 'No completion logs yet. Use "Complete & Rollover" on any commitment to log receipts.')}
              </p>
            </div>
          ) : (
            <table className="v5-admin-log-table">
              <thead>
                <tr>
                  <th>{bi('完成日期', 'Completed')}</th>
                  <th>{bi('台账事项', 'Commitment')}</th>
                  <th>{bi('原到期日', 'Period Due')}</th>
                  <th>{bi('实付金额', 'Amount Paid')}</th>
                  <th>{bi('经办人', 'Handler')}</th>
                  <th>{bi('回单凭证', 'Receipt')}</th>
                  <th>{bi('备注', 'Note')}</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id} data-testid={`commit-log-row-${log.id}`}>
                    <td className="mono">{log.completedDate}</td>
                    <td>
                      <span className="pill" style={{ marginRight: 6 }}>
                        {bi(CAT_LABELS[log.commitmentCategory][0], CAT_LABELS[log.commitmentCategory][1])}
                      </span>
                      <b>{log.commitmentTitle || `#${log.commitmentId}`}</b>
                    </td>
                    <td className="mono muted">{log.periodDueDate || '—'}</td>
                    <td className="mono">{fmtMoney(log.amountCents, log.currency)}</td>
                    <td>{log.handler || '—'}</td>
                    <td>
                      {log.fileId ? (
                        <button type="button" className="link" onClick={() => onSelectFile(log.fileId!)}>
                          {log.fileName || `#${log.fileId}`}
                        </button>
                      ) : log.fileName ? (
                        <span className="muted small">{log.fileName}</span>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="muted">{log.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {editDraft && (
        <CommitmentEditorModal
          initial={editDraft}
          hrEmployees={hrEmployees}
          onClose={() => setEditDraft(null)}
          onSaved={refreshAll}
        />
      )}

      {completeTarget && (
        <CompletePeriodModal
          item={completeTarget}
          onClose={() => setCompleteTarget(null)}
          onCompleted={refreshAll}
        />
      )}
    </div>
  );
}
