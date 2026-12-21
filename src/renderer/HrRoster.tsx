import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  HrChecklistItem,
  HrChecklistStage,
  HrEmployee,
  HrEmployeeInput,
  HrEmployeeStatus,
  HrOffboardingPack,
  HrSocialSecurityStatus,
  HrSummary,
} from '../core/hr';
import { api, today } from './api';
import { FilePickerField } from './AdminModals';
import { useLocale } from './i18n';
import { attempt, confirmDialog, Icon, Modal, toast } from './ui';

const EMP_STATUS_ORDER: HrEmployeeStatus[] = ['probation', 'active', 'leaving', 'left'];
const SOCIAL_STATUS_ORDER: HrSocialSecurityStatus[] = ['pending', 'enrolled', 'stopped', 'exempt'];
const STAGE_ORDER: HrChecklistStage[] = ['onboarding', 'probation', 'offboarding'];

function statusPillClass(st: HrEmployeeStatus): string {
  if (st === 'active') return 'st-active';
  if (st === 'probation') return 'st-warming';
  if (st === 'leaving') return 'st-limited';
  return 'st-retired';
}

function socialPillClass(st: HrSocialSecurityStatus): string {
  if (st === 'enrolled') return 'st-active';
  if (st === 'pending') return 'is-warn';
  if (st === 'stopped') return 'st-retired';
  return '';
}

function daysUntil(target: string, base: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(target) || !/^\d{4}-\d{2}-\d{2}$/.test(base)) return null;
  const a = Date.parse(`${target}T00:00:00Z`);
  const b = Date.parse(`${base}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((a - b) / 86400000);
}

function fmtMoney(cents: number, currency = 'CNY'): string {
  const amt = (cents / 100).toFixed(2);
  return currency === 'CNY' || currency === 'RMB' ? `¥${amt}` : `${currency} ${amt}`;
}

export function HrRosterView({
  dataVersion,
  onSelectFile,
  onChanged,
  onOpenTab,
  onOpenAttendance,
}: {
  dataVersion: number;
  onSelectFile: (id: number) => void;
  onChanged: () => void;
  onOpenTab?: (tab: string, search?: string) => void;
  onOpenAttendance?: () => void;
}) {
  const { bi } = useLocale();
  const [employees, setEmployees] = useState<HrEmployee[]>([]);
  const [summary, setSummary] = useState<HrSummary | null>(null);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');

  const [editEmp, setEditEmp] = useState<(HrEmployeeInput & { idFileName?: string; contractFileName?: string }) | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [panelMode, setPanelMode] = useState<'checklist' | 'offboarding'>('checklist');
  const [stageTab, setStageTab] = useState<HrChecklistStage>('onboarding');
  const [checklists, setChecklists] = useState<HrChecklistItem[]>([]);
  const [pack, setPack] = useState<HrOffboardingPack | null>(null);

  // Quick-add checklist inputs
  const [newCheckTitle, setNewCheckTitle] = useState('');
  const [newCheckRole, setNewCheckRole] = useState('');
  const [newCheckDue, setNewCheckDue] = useState('');

  const empStatusLabel = useCallback(
    (s: HrEmployeeStatus) => {
      switch (s) {
        case 'probation': return bi('试用期', 'Probation');
        case 'active': return bi('在职', 'Active');
        case 'leaving': return bi('离职交接中', 'Offboarding');
        case 'left': return bi('已离职', 'Left');
      }
    },
    [bi],
  );

  const socialStatusLabel = useCallback(
    (s: HrSocialSecurityStatus) => {
      switch (s) {
        case 'pending': return bi('待增员', 'Pending');
        case 'enrolled': return bi('正常参保', 'Enrolled');
        case 'stopped': return bi('已减员停保', 'Stopped');
        case 'exempt': return bi('免缴/返聘', 'Exempt');
      }
    },
    [bi],
  );

  const stageLabel = useCallback(
    (s: HrChecklistStage) => {
      switch (s) {
        case 'onboarding': return bi('入职办理', 'Onboarding');
        case 'probation': return bi('试用转正', 'Probation');
        case 'offboarding': return bi('离职交接', 'Offboarding');
      }
    },
    [bi],
  );

  const loadRoster = useCallback(async () => {
    const [list, sum] = await Promise.all([api.hrList({}), api.hrSummary()]);
    setEmployees(list);
    setSummary(sum);
  }, []);

  const loadDetail = useCallback(async (empId: number) => {
    const [checks, offPack] = await Promise.all([
      api.hrChecklists(empId),
      api.hrOffboardingPack(empId),
    ]);
    setChecklists(checks);
    setPack(offPack);
  }, []);

  useEffect(() => {
    void loadRoster();
  }, [loadRoster, dataVersion]);

  useEffect(() => {
    if (!selectedId) {
      setChecklists([]);
      setPack(null);
      return;
    }
    if (!employees.some((e) => e.id === selectedId)) {
      setSelectedId(null);
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId, employees, dataVersion, loadDetail]);

  const refreshAll = async () => {
    await loadRoster();
    if (selectedId) await loadDetail(selectedId);
    onChanged();
  };

  const departments = useMemo(
    () => [...new Set(employees.map((e) => e.department).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh')),
    [employees],
  );

  const visible = useMemo(() => {
    let out = employees;
    if (statusFilter) out = out.filter((e) => e.status === statusFilter);
    if (deptFilter) out = out.filter((e) => e.department === deptFilter);
    const qq = q.trim().toLowerCase();
    if (qq) {
      out = out.filter((e) =>
        [e.empCode, e.name, e.department, e.title, e.phone, e.email, e.note, e.leaveReason]
          .join(' ')
          .toLowerCase()
          .includes(qq),
      );
    }
    return out;
  }, [employees, statusFilter, deptFilter, q]);

  const selectedEmp = useMemo(
    () => employees.find((e) => e.id === selectedId) ?? null,
    [employees, selectedId],
  );

  const stageItems = useMemo(
    () => checklists.filter((c) => c.stage === stageTab),
    [checklists, stageTab],
  );

  const todayStr = today();

  const openPanel = (emp: HrEmployee, mode: 'checklist' | 'offboarding') => {
    setSelectedId(emp.id);
    setPanelMode(mode);
    if (mode === 'checklist') {
      if (emp.status === 'leaving' || emp.status === 'left') setStageTab('offboarding');
      else if (emp.status === 'probation') setStageTab('probation');
      else setStageTab('onboarding');
    }
  };

  const handleAddChecklist = async () => {
    if (!selectedEmp || !newCheckTitle.trim()) return;
    const res = await attempt(
      () =>
        api.hrAddChecklist({
          employeeId: selectedEmp.id,
          stage: stageTab,
          title: newCheckTitle.trim(),
          ownerRole: newCheckRole.trim(),
          dueDate: newCheckDue,
        }),
      bi('已添加清单事项', 'Checklist item added'),
    );
    if (res) {
      setNewCheckTitle('');
      setNewCheckRole('');
      setNewCheckDue('');
      await refreshAll();
    }
  };

  const handleStartOffboarding = async (emp: HrEmployee) => {
    const ok = await confirmDialog(
      bi('启动离职交接', 'Start Offboarding'),
      bi(
        `将 ${emp.name}（${emp.empCode}）状态切换为「离职交接中」，并自动生成 6 项标准离职交接清单？`,
        `Move ${emp.name} (${emp.empCode}) to Offboarding and seed the 6-item offboarding checklist?`,
      ),
    );
    if (!ok) return;
    await attempt(
      () => api.hrSave({ id: emp.id, name: emp.name, status: 'leaving', leaveDate: emp.leaveDate || todayStr }),
      bi('已启动离职交接流程', 'Offboarding started'),
    );
    setPanelMode('offboarding');
    setStageTab('offboarding');
    await refreshAll();
  };

  const handleCompleteOffboarding = async (emp: HrEmployee, blockers: number) => {
    const msg =
      blockers > 0
        ? bi(
            `当前仍有 ${blockers} 项未清理的交接阻塞项（借用物料/手机卡/社媒/未核销借款/未完清单）。确认仍将 ${emp.name} 标记为「已离职」？`,
            `${blockers} offboarding blocker(s) remain (loans/SIMs/social/advances/checklist). Still mark ${emp.name} as Left?`,
          )
        : bi(
            `所有交接核销项已清空。确认将 ${emp.name} 标记为「已离职」并更新社保状态为已减员？`,
            `All blockers cleared. Mark ${emp.name} as Left and social security as Stopped?`,
          );
    const ok = await confirmDialog(bi('办结离职', 'Complete Offboarding'), msg);
    if (!ok) return;
    await attempt(
      () =>
        api.hrSave({
          id: emp.id,
          name: emp.name,
          status: 'left',
          socialSecurityStatus: emp.socialSecurityStatus === 'exempt' ? 'exempt' : 'stopped',
          leaveDate: emp.leaveDate || todayStr,
        }),
      bi('已办结离职归档', 'Employee marked as left'),
    );
    await refreshAll();
  };

  const handleExportCsv = () =>
    attempt(async () => {
      const res = await api.hrSaveCsv({ q, status: statusFilter, department: deptFilter });
      if (res) toast(bi(`已导出 ${res.rows} 条花名册记录到 ${res.file}`, `Exported ${res.rows} row(s) to ${res.file}`), 'ok');
      return res;
    });

  return (
    <div className="v5-admin-section" data-testid="hr-roster-view">
      <div className="v5-admin-kpis">
        <div className="v5-stat-card">
          <span className="muted small">{bi('在职 / 交接总人数', 'Active Headcount')}</span>
          <b data-testid="hr-kpi-active">
            {bi(
              `${summary?.totalActive ?? 0} 人（已离职 ${summary?.leftCount ?? 0}）`,
              `${summary?.totalActive ?? 0} (${summary?.leftCount ?? 0} left)`,
            )}
          </b>
        </div>
        <div className="v5-stat-card">
          <span className="muted small">{bi('试用期 / 社保待增员', 'Probation / SS Pending')}</span>
          <b data-testid="hr-kpi-probation">
            {bi(
              `${summary?.probationCount ?? 0} 试用 · ${summary?.socialPendingCount ?? 0} 待增员`,
              `${summary?.probationCount ?? 0} prob. · ${summary?.socialPendingCount ?? 0} pending`,
            )}
          </b>
        </div>
        <div className={`v5-stat-card ${(summary?.unsignedContractCount ?? 0) + (summary?.expiringContractCount ?? 0) > 0 ? 'has-warn' : ''}`}>
          <span className="muted small">{bi('待签合同红线 / 45天内到期', 'Unsigned / Expiring Contracts')}</span>
          <b data-testid="hr-kpi-contracts">
            {bi(
              `${summary?.unsignedContractCount ?? 0} 未签 · ${summary?.expiringContractCount ?? 0} 临期`,
              `${summary?.unsignedContractCount ?? 0} unsigned · ${summary?.expiringContractCount ?? 0} expiring`,
            )}
          </b>
        </div>
        <div className={`v5-stat-card ${(summary?.leavingCount ?? 0) > 0 ? 'has-warn' : ''}`}>
          <span className="muted small">{bi('离职交接中', 'Offboarding Active')}</span>
          <b data-testid="hr-kpi-leaving">
            {bi(`${summary?.leavingCount ?? 0} 人`, `${summary?.leavingCount ?? 0}`)}
          </b>
        </div>
      </div>

      <div className="v5-admin-toolbar">
        <input
          className="input input-sm"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={bi('搜工号、姓名、部门、岗位、手机号…', 'Search code, name, dept, title, phone…')}
          data-testid="hr-search"
        />
        <select
          className="input input-sm"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          data-testid="hr-filter-status"
        >
          <option value="">{bi('全部状态', 'All Statuses')}</option>
          {EMP_STATUS_ORDER.map((s) => (
            <option key={s} value={s}>{empStatusLabel(s)}</option>
          ))}
        </select>
        <select
          className="input input-sm"
          value={deptFilter}
          onChange={(e) => setDeptFilter(e.target.value)}
          data-testid="hr-filter-dept"
        >
          <option value="">{bi('全部部门', 'All Departments')}</option>
          {departments.map((d) => (
            <option key={d} value={d}>{d}</option>
          ))}
        </select>
        <div className="spacer" />
        <button className="btn" onClick={handleExportCsv} data-testid="hr-export-csv">
          <Icon name="share" size={14} /> {bi('导出 CSV', 'Export CSV')}
        </button>
        <button
          className="btn btn-primary"
          onClick={() =>
            setEditEmp({
              name: '',
              department: '',
              title: '',
              status: 'probation',
              hireDate: todayStr,
              socialSecurityStatus: 'pending',
              contractCount: 1,
            })
          }
          data-testid="hr-new-btn"
        >
          <Icon name="plus" size={14} /> {bi('登记员工', 'Add Employee')}
        </button>
      </div>

      {!visible.length ? (
        <div className="empty-state">
          <Icon name="clipboard" size={32} />
          <h3>{bi('花名册暂无匹配员工', 'No Employees Found')}</h3>
          <p>
            {bi(
              '登记员工后会自动生成入职/转正/离职核对清单，监控 30 日劳动合同红线、试用期转正、合同到期及第 2 次续签无固定期限风险，并在离职时自动汇总名下行政借用物料、手机卡、社媒账号与未核销备用金。',
              'Register staff to auto-seed onboarding/probation/offboarding checklists, monitor 30-day contract signing & expiry deadlines, and aggregate admin loans, SIMs, social accounts, and open advances during offboarding.',
            )}
          </p>
          <button
            className="btn btn-primary"
            onClick={() =>
              setEditEmp({
                name: '',
                department: '',
                title: '',
                status: 'probation',
                hireDate: todayStr,
                socialSecurityStatus: 'pending',
                contractCount: 1,
              })
            }
          >
            {bi('登记第一位员工', 'Add First Employee')}
          </button>
        </div>
      ) : (
        <div className="v5-admin-logs-panel">
          <table className="table v5-admin-log-table" data-testid="hr-table">
            <thead>
              <tr>
                <th>{bi('工号 / 姓名', 'Code / Name')}</th>
                <th>{bi('部门与岗位', 'Dept & Title')}</th>
                <th>{bi('在职状态', 'Status')}</th>
                <th>{bi('入职 / 试用截止', 'Hire / Probation')}</th>
                <th>{bi('劳动合同', 'Labor Contract')}</th>
                <th>{bi('社保状态', 'Social Sec.')}</th>
                <th>{bi('清单进度', 'Checklist')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {visible.map((e) => {
                const contractLeft = daysUntil(e.contractEnd, todayStr);
                const contractSoon = (e.status === 'probation' || e.status === 'active') && contractLeft !== null && contractLeft <= 45;
                const probLeft = daysUntil(e.probationEndDate, todayStr);
                const probSoon = e.status === 'probation' && probLeft !== null && probLeft <= 14;
                const isSelected = selectedId === e.id;
                return (
                  <tr key={e.id} className={isSelected ? 'selected' : ''} data-testid="hr-row">
                    <td>
                      <b className="mono">{e.empCode}</b> · <b>{e.name}</b>
                      {(e.phone || e.email) && (
                        <div className="muted small">{[e.phone, e.email].filter(Boolean).join(' · ')}</div>
                      )}
                    </td>
                    <td className="small">
                      <div>{e.department || '—'}</div>
                      <div className="muted">{e.title || '—'}</div>
                    </td>
                    <td>
                      <span className={`v5-status-pill ${statusPillClass(e.status)}`}>{empStatusLabel(e.status)}</span>
                      {e.leaveDate && <div className="muted small mono">{bi('离职', 'Leave')} {e.leaveDate}</div>}
                    </td>
                    <td className="small mono">
                      <div>{e.hireDate || '—'}</div>
                      {e.probationEndDate && (
                        <div className="muted">
                          {bi('转正', 'Prob.')} {e.probationEndDate}
                          {probSoon && (
                            <span className="v5-status-pill is-warn" style={{ marginLeft: 4 }}>
                              {probLeft! < 0 ? bi(`超 ${-probLeft!}天`, `${-probLeft!}d late`) : bi(`${probLeft}天`, `${probLeft}d`)}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="small">
                      {e.unsignedContract ? (
                        <span className="v5-status-pill is-warn">{bi('未签合同（30日红线）', 'Unsigned (30d redline)')}</span>
                      ) : (
                        <>
                          <div className="mono">
                            {e.contractStart || '—'} ~ {e.contractEnd || '—'}
                          </div>
                          <div className="row gap wrap center">
                            <span className="muted">{bi(`第 ${e.contractCount} 次`, `#${e.contractCount}`)}</span>
                            {e.contractCount >= 2 && (e.status === 'probation' || e.status === 'active') && (
                              <span className="v5-status-pill is-warn">{bi('无固定期限风险', 'Open-ended risk')}</span>
                            )}
                            {contractSoon && (
                              <span className="v5-status-pill is-warn">
                                {contractLeft! < 0 ? bi(`过期 ${-contractLeft!}天`, `${-contractLeft!}d over`) : bi(`${contractLeft}天到期`, `${contractLeft}d left`)}
                              </span>
                            )}
                            {e.contractFileId && (
                              <button className="link small" onClick={() => onSelectFile(e.contractFileId!)}>
                                {e.contractFileName || bi('查看合同', 'Contract')}
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </td>
                    <td>
                      <span className={`v5-status-pill ${socialPillClass(e.socialSecurityStatus)}`}>
                        {socialStatusLabel(e.socialSecurityStatus)}
                      </span>
                    </td>
                    <td className="mono small">
                      {e.checklistDone}/{e.checklistTotal}
                    </td>
                    <td>
                      <div className="row gap nowrap">
                        <button
                          className={`btn btn-xs ${isSelected && panelMode === 'checklist' ? 'btn-primary' : ''}`}
                          onClick={() => openPanel(e, 'checklist')}
                          data-testid="hr-open-checklist"
                        >
                          {bi('清单', 'Checklist')}
                        </button>
                        <button
                          className={`btn btn-xs ${isSelected && panelMode === 'offboarding' ? 'btn-primary' : ''}`}
                          onClick={() => openPanel(e, 'offboarding')}
                          data-testid="hr-open-offboarding"
                        >
                          {bi('离职交接', 'Offboarding')}
                        </button>
                        <button
                          className="btn btn-xs"
                          onClick={() =>
                            setEditEmp({
                              ...e,
                              idFileName: e.idFileName,
                              contractFileName: e.contractFileName,
                            })
                          }
                          data-testid="hr-edit-btn"
                        >
                          {bi('编辑', 'Edit')}
                        </button>
                        <button
                          className="btn btn-xs"
                          onClick={async () => {
                            const ok = await confirmDialog(
                              bi('删除员工档案', 'Delete Employee'),
                              bi(`确认删除 ${e.name}（${e.empCode}）及其全部办理清单？此操作不可撤销。`, `Delete ${e.name} (${e.empCode}) and all checklist items?`),
                              bi('删除', 'Delete'),
                              true,
                            );
                            if (!ok) return;
                            await attempt(() => api.hrDelete(e.id), bi('已删除员工档案', 'Employee deleted'));
                            if (selectedId === e.id) setSelectedId(null);
                            await refreshAll();
                          }}
                        >
                          {bi('删除', 'Delete')}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {selectedEmp && (
        <div className="v5-phone-card" data-testid="hr-detail-panel">
          <div className="v5-phone-head">
            <div className="v5-phone-title">
              <Icon name="clipboard" size={16} />
              <b>{selectedEmp.name}</b>
              <span className="pill mono">{selectedEmp.empCode}</span>
              <span className={`v5-status-pill ${statusPillClass(selectedEmp.status)}`}>{empStatusLabel(selectedEmp.status)}</span>
              {selectedEmp.idFileId && (
                <button className="link small" onClick={() => onSelectFile(selectedEmp.idFileId!)}>
                  {bi('身份/入职件：', 'ID Doc: ')}{selectedEmp.idFileName}
                </button>
              )}
            </div>
            <div className="row gap wrap">
              <button
                className={`btn btn-sm ${panelMode === 'checklist' ? 'btn-primary' : ''}`}
                onClick={() => setPanelMode('checklist')}
              >
                {bi('生命周期清单', 'Lifecycle Checklist')}
              </button>
              <button
                className={`btn btn-sm ${panelMode === 'offboarding' ? 'btn-primary' : ''}`}
                onClick={() => setPanelMode('offboarding')}
              >
                {bi('离职交接核销', 'Offboarding Clearance')}
                {pack && pack.blockerCount > 0 ? ` (${pack.blockerCount})` : ''}
              </button>
              <button className="btn btn-sm" onClick={() => setSelectedId(null)}>
                <Icon name="x" size={13} /> {bi('收起', 'Close')}
              </button>
            </div>
          </div>

          {panelMode === 'checklist' ? (
            <div className="v5-admin-section">
              <div className="row gap wrap center">
                {STAGE_ORDER.map((st) => {
                  const total = checklists.filter((c) => c.stage === st).length;
                  const done = checklists.filter((c) => c.stage === st && c.done).length;
                  return (
                    <button
                      key={st}
                      className={`btn btn-sm ${stageTab === st ? 'btn-primary' : ''}`}
                      onClick={() => setStageTab(st)}
                      data-testid={`hr-stage-${st}`}
                    >
                      {stageLabel(st)} ({done}/{total})
                    </button>
                  );
                })}
              </div>

              {!stageItems.length ? (
                <div className="muted small" style={{ padding: '6px 0' }}>
                  {bi(
                    '当前阶段暂无清单项。可在下方快速添加，或将员工切换为「试用期 / 离职交接中」以自动生成标准清单。',
                    'No checklist items for this stage yet. Add one below or transition employee status to auto-seed.',
                  )}
                </div>
              ) : (
                <div className="v5-handover-list">
                  {stageItems.map((item) => {
                    const left = daysUntil(item.dueDate, todayStr);
                    const overdue = !item.done && left !== null && left < 0;
                    return (
                      <div key={item.id} className="row between center v5-handover-item" data-testid="hr-checklist-item">
                        <label className="row center gap grow" style={{ cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={item.done}
                            onChange={async () => {
                              await attempt(() => api.hrToggleChecklist(item.id));
                              await refreshAll();
                            }}
                          />
                          <span style={item.done ? { textDecoration: 'line-through', opacity: 0.6 } : undefined}>
                            {item.title}
                          </span>
                        </label>
                        <div className="row center gap nowrap">
                          {item.ownerRole && <span className="pill">{item.ownerRole}</span>}
                          {item.dueDate && (
                            <span className={`small mono ${overdue ? 'v5-loan-open' : 'muted'}`}>
                              {bi('截止', 'Due')} {item.dueDate}
                            </span>
                          )}
                          <button
                            type="button"
                            className="btn btn-xs"
                            title={bi('删除该清单事项', 'Delete checklist item')}
                            data-testid="hr-checklist-delete"
                            onClick={async () => {
                              const ok = await confirmDialog(
                                bi('删除清单事项', 'Delete Checklist Item'),
                                bi(`确认删除「${item.title}」？`, `Delete "${item.title}"?`),
                                bi('删除', 'Delete'),
                                true,
                              );
                              if (!ok) return;
                              await attempt(
                                () => api.hrDeleteChecklist(item.id),
                                bi('已删除清单事项', 'Checklist item deleted'),
                              );
                              await refreshAll();
                            }}
                          >
                            <Icon name="x" size={12} /> {bi('删除', 'Delete')}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="row gap wrap center">
                <input
                  className="input input-sm grow"
                  value={newCheckTitle}
                  onChange={(e) => setNewCheckTitle(e.target.value)}
                  placeholder={bi('添加自定义办理事项，如：签订保密协议 / 收回门禁卡…', 'Add custom item, e.g. Sign NDA / Return badge…')}
                  onKeyDown={(e) => e.key === 'Enter' && void handleAddChecklist()}
                  data-testid="hr-checklist-new-title"
                />
                <input
                  className="input input-sm"
                  style={{ width: 130 }}
                  value={newCheckRole}
                  onChange={(e) => setNewCheckRole(e.target.value)}
                  placeholder={bi('负责角色（如 行政）', 'Owner role')}
                />
                <input
                  className="input input-sm"
                  type="date"
                  value={newCheckDue}
                  onChange={(e) => setNewCheckDue(e.target.value)}
                />
                <button
                  className="btn btn-sm btn-primary"
                  disabled={!newCheckTitle.trim()}
                  onClick={() => void handleAddChecklist()}
                  data-testid="hr-checklist-add-btn"
                >
                  <Icon name="plus" size={13} /> {bi('添加', 'Add')}
                </button>
              </div>
            </div>
          ) : pack ? (
            <div className="v5-admin-section" data-testid="hr-offboarding-panel">
              <div className="row between center wrap gap">
                <div className="row center gap wrap">
                  <span className={`v5-status-pill ${pack.blockerCount > 0 ? 'is-warn' : 'st-active'}`}>
                    {pack.blockerCount > 0
                      ? bi(`仍有 ${pack.blockerCount} 项待清理阻塞项`, `${pack.blockerCount} blocker(s) pending`)
                      : bi('全部交接项已清空，可办结离职', 'All handover items cleared')}
                  </span>
                  <span className="muted small">
                    {bi(
                      `未完离职清单 ${pack.pendingChecklistCount} · 未还物料 ${pack.handover.openLoans.length} · 手机卡 ${pack.handover.phones.length} · 社媒 ${pack.handover.operatedAccounts.length} · 保管资产 ${pack.handover.custodianItems.length} · 未核销借款 ${pack.openAdvances.length}`,
                      `Checklist ${pack.pendingChecklistCount} · Loans ${pack.handover.openLoans.length} · SIMs ${pack.handover.phones.length} · Social ${pack.handover.operatedAccounts.length} · Assets ${pack.handover.custodianItems.length} · Advances ${pack.openAdvances.length}`,
                    )}
                  </span>
                </div>
                <div className="row gap wrap">
                  {(selectedEmp.status === 'active' || selectedEmp.status === 'probation') && (
                    <button className="btn btn-sm" onClick={() => void handleStartOffboarding(selectedEmp)}>
                      {bi('启动离职交接', 'Start Offboarding')}
                    </button>
                  )}
                  {selectedEmp.status === 'leaving' && (
                    <button className="btn btn-sm" onClick={() => void handleCompleteOffboarding(selectedEmp, pack.blockerCount)}>
                      <Icon name="check" size={13} /> {bi('办结并标为已离职', 'Mark as Left')}
                    </button>
                  )}
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() =>
                      attempt(
                        async () => {
                          await api.copyText(pack.markdown);
                        },
                        bi('已复制离职交接核销单 (Markdown)', 'Copied offboarding Markdown'),
                      )
                    }
                    data-testid="hr-copy-offboarding"
                  >
                    <Icon name="copy" size={13} /> {bi('复制离职交接单', 'Copy Offboarding Sheet')}
                  </button>
                </div>
              </div>

              <div className="v5-handover-grid">
                <div className="v5-result-panel">
                  <div className="row between center gap wrap">
                    <b>{bi(`一、未归还借用物料（${pack.handover.openLoans.length} 笔）`, `1. Unreturned Loans (${pack.handover.openLoans.length})`)}</b>
                    {onOpenTab && (
                      <div className="row gap wrap">
                        {pack.handover.openLoans.length > 0 && (
                          <button
                            type="button"
                            className="btn btn-xs btn-primary"
                            data-testid="hr-jump-handover"
                            onClick={() => onOpenTab('handover', pack.employee.name)}
                          >
                            {bi('去按人交接办理归还', 'Return in Handover')}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-xs"
                          data-testid="hr-jump-items"
                          onClick={() => onOpenTab('items', pack.employee.name)}
                        >
                          {bi('去物料台账处理', 'Open Items')}
                        </button>
                      </div>
                    )}
                  </div>
                  {!pack.handover.openLoans.length ? (
                    <p className="muted small">{bi('无未归还物料。', 'None.')}</p>
                  ) : (
                    <div className="v5-handover-list">
                      {pack.handover.openLoans.map((l) => (
                        <div key={l.id} className="v5-handover-item">
                          <b>{l.itemName}</b> · {bi('未还', 'Open')} {l.remainingQty}{l.itemUnit}
                          {l.dueDate ? `（${bi('应还', 'Due')} ${l.dueDate}）` : ''}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="v5-result-panel">
                  <div className="row between center gap wrap">
                    <b>{bi(`二、未核销备用金 / 借款（${pack.openAdvances.length} 笔）`, `2. Open Advances (${pack.openAdvances.length})`)}</b>
                    {onOpenTab && (
                      <button
                        type="button"
                        className="btn btn-xs"
                        data-testid="hr-jump-expenses"
                        onClick={() => onOpenTab('expenses', pack.employee.name)}
                      >
                        {bi('去费用与借款处理', 'Open Expenses')}
                      </button>
                    )}
                  </div>
                  {!pack.openAdvances.length ? (
                    <p className="muted small">{bi('无未核销借款或备用金。', 'None.')}</p>
                  ) : (
                    <div className="v5-handover-list">
                      {pack.openAdvances.map((a) => (
                        <div key={a.id} className="v5-handover-item">
                          <b className="mono">{a.code || `#${a.id}`}</b> · {a.purpose} ·{' '}
                          <span className="v5-loan-open">{fmtMoney(a.remainingCents, a.currency)}</span>
                          {a.expectedSettleDate ? `（${bi('应还', 'Due')} ${a.expectedSettleDate}）` : ''}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="v5-result-panel">
                  <div className="row between center gap wrap">
                    <b>{bi(`三、工作手机卡与社媒账号（${pack.handover.phones.length} 卡 / ${pack.handover.operatedAccounts.length} 运营号）`, `3. Work SIMs & Social (${pack.handover.phones.length} SIMs)`)}</b>
                    {onOpenTab && (
                      <button
                        type="button"
                        className="btn btn-xs"
                        data-testid="hr-jump-phones"
                        onClick={() => onOpenTab('phones', pack.employee.name)}
                      >
                        {bi('去手机卡与社媒处理', 'Open SIMs & Social')}
                      </button>
                    )}
                  </div>
                  {!pack.handover.phones.length && !pack.handover.operatedAccounts.length ? (
                    <p className="muted small">{bi('名下无工作手机卡或社媒账号。', 'None.')}</p>
                  ) : (
                    <div className="v5-handover-list">
                      {pack.handover.phones.map((p) => (
                        <div key={p.id} className="v5-handover-phone">
                          <div>
                            <b className="mono">{p.phoneNumber}</b> {p.label && <span className="pill">{p.label}</span>}
                          </div>
                          <div className="v5-handover-sub">
                            {p.accounts.length
                              ? p.accounts.map((a) => <span key={a.id} className="pill">【{a.platform}】{a.accountName}</span>)
                              : <span className="muted small">{bi('暂无挂载社媒账号', 'No social accounts')}</span>}
                          </div>
                        </div>
                      ))}
                      {pack.handover.operatedAccounts.map((a) => (
                        <div key={a.id} className="v5-handover-item">
                          <b>【{a.platform}】{a.accountName}</b> · <span className="mono">{a.phoneNumber}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="v5-result-panel">
                  <div className="row between center gap wrap">
                    <b>{bi(`四、默认保管资产 / 印章（${pack.handover.custodianItems.length} 项）`, `4. Custodian Assets (${pack.handover.custodianItems.length})`)}</b>
                    {onOpenTab && (
                      <button
                        type="button"
                        className="btn btn-xs"
                        data-testid="hr-jump-custodian-items"
                        onClick={() => onOpenTab('items', pack.employee.name)}
                      >
                        {bi('去资产台账处理', 'Open Items')}
                      </button>
                    )}
                  </div>
                  {!pack.handover.custodianItems.length ? (
                    <p className="muted small">{bi('无默认保管资产或印章。', 'None.')}</p>
                  ) : (
                    <div className="v5-handover-list">
                      {pack.handover.custodianItems.map((i) => (
                        <div key={i.id} className="v5-handover-item">
                          <b>{i.name}</b>{i.code ? `（${i.code}）` : ''} · {i.category} · {i.availableQty}/{i.totalQty}{i.unit}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="v5-result-panel" style={{ gridColumn: '1 / -1' }}>
                  <b>{bi('五、签字版离职交接核销单预览 (Markdown)', '5. Offboarding Handover Preview (Markdown)')}</b>
                  <pre className="v5-handover-md" data-testid="hr-offboarding-md">{pack.markdown}</pre>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {editEmp && (
        <HrEmployeeModal
          initial={editEmp}
          empStatusLabel={empStatusLabel}
          socialStatusLabel={socialStatusLabel}
          onClose={() => setEditEmp(null)}
          onSaved={refreshAll}
          onOpenAttendance={onOpenAttendance}
        />
      )}
    </div>
  );
}

function HrEmployeeModal({
  initial,
  empStatusLabel,
  socialStatusLabel,
  onClose,
  onSaved,
  onOpenAttendance,
}: {
  initial: HrEmployeeInput & { idFileName?: string; contractFileName?: string };
  empStatusLabel: (s: HrEmployeeStatus) => string;
  socialStatusLabel: (s: HrSocialSecurityStatus) => string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onOpenAttendance?: () => void;
}) {
  const { bi } = useLocale();
  const [form, setForm] = useState(initial);

  const save = async () => {
    const isNewActive = !form.id && form.status !== 'left';
    const res = await attempt(() => api.hrSave(form), isNewActive && onOpenAttendance ? undefined : bi('已保存员工档案', 'Employee saved'));
    if (res) {
      await onSaved();
      onClose();
      if (isNewActive && onOpenAttendance) {
        toast(bi('已保存员工档案，可同步至考勤表', 'Employee saved — ready to sync attendance'), 'ok', {
          label: bi('去同步考勤', 'Sync Attendance'),
          onClick: onOpenAttendance,
        });
      }
    }
  };

  return (
    <Modal
      title={<><Icon name="clipboard" /> {form.id ? bi('编辑员工档案', 'Edit Employee') : bi('登记新员工', 'Register Employee')}</>}
      onClose={onClose}
      width={620}
      footer={
        <>
          <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" onClick={save} data-testid="hr-modal-save">{bi('保存', 'Save')}</button>
        </>
      }
    >
      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('员工姓名 *', 'Full Name *')}</span>
          <input
            className="input"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder={bi('如 林青', 'e.g. Lin Qing')}
            autoFocus
            data-testid="hr-input-name"
          />
        </label>
        <label className="form-row grow">
          <span>{bi('员工工号（留空自动生成）', 'Employee Code (auto if blank)')}</span>
          <input
            className="input mono"
            value={form.empCode ?? ''}
            onChange={(e) => setForm({ ...form, empCode: e.target.value })}
            placeholder="EMP-001"
            data-testid="hr-input-code"
          />
        </label>
      </div>

      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('部门', 'Department')}</span>
          <input
            className="input"
            value={form.department ?? ''}
            onChange={(e) => setForm({ ...form, department: e.target.value })}
            placeholder={bi('外贸业务部 / 综合行政', 'Sales / Admin')}
          />
        </label>
        <label className="form-row grow">
          <span>{bi('岗位职务', 'Job Title')}</span>
          <input
            className="input"
            value={form.title ?? ''}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            placeholder={bi('外贸跟单 / 综合行政专员', 'Account Exec / Admin')}
          />
        </label>
      </div>

      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('在职状态', 'Employment Status')}</span>
          <select
            className="input"
            value={form.status ?? 'probation'}
            onChange={(e) => setForm({ ...form, status: e.target.value as HrEmployeeStatus })}
            data-testid="hr-input-status"
          >
            {EMP_STATUS_ORDER.map((s) => (
              <option key={s} value={s}>{empStatusLabel(s)}</option>
            ))}
          </select>
        </label>
        <label className="form-row grow">
          <span>{bi('社保 / 公积金状态', 'Social Security Status')}</span>
          <select
            className="input"
            value={form.socialSecurityStatus ?? 'pending'}
            onChange={(e) => setForm({ ...form, socialSecurityStatus: e.target.value as HrSocialSecurityStatus })}
          >
            {SOCIAL_STATUS_ORDER.map((s) => (
              <option key={s} value={s}>{socialStatusLabel(s)}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('联系电话', 'Phone')}</span>
          <input
            className="input mono"
            value={form.phone ?? ''}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            placeholder="138-xxxx-xxxx"
          />
        </label>
        <label className="form-row grow">
          <span>{bi('工作邮箱', 'Email')}</span>
          <input
            className="input"
            value={form.email ?? ''}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            placeholder="name@company.com"
          />
        </label>
      </div>

      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('入职日期', 'Hire Date')}</span>
          <input
            className="input"
            type="date"
            value={form.hireDate ?? ''}
            onChange={(e) => setForm({ ...form, hireDate: e.target.value })}
          />
        </label>
        <label className="form-row grow">
          <span>{bi('试用期截止日', 'Probation End Date')}</span>
          <input
            className="input"
            type="date"
            value={form.probationEndDate ?? ''}
            onChange={(e) => setForm({ ...form, probationEndDate: e.target.value })}
          />
        </label>
      </div>

      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('劳动合同开始日', 'Contract Start')}</span>
          <input
            className="input"
            type="date"
            value={form.contractStart ?? ''}
            onChange={(e) => setForm({ ...form, contractStart: e.target.value })}
          />
        </label>
        <label className="form-row grow">
          <span>{bi('劳动合同到期日', 'Contract End')}</span>
          <input
            className="input"
            type="date"
            value={form.contractEnd ?? ''}
            onChange={(e) => setForm({ ...form, contractEnd: e.target.value })}
          />
        </label>
        <label className="form-row" style={{ width: 120 }}>
          <span>{bi('签订次数', 'Renewals')}</span>
          <input
            className="input mono"
            type="number"
            min={0}
            max={20}
            value={form.contractCount ?? 1}
            onChange={(e) => setForm({ ...form, contractCount: Number(e.target.value) })}
          />
        </label>
      </div>

      {(form.status === 'leaving' || form.status === 'left' || form.leaveDate || form.leaveReason) && (
        <div className="row gap">
          <label className="form-row grow">
            <span>{bi('最后工作日 / 离职日', 'Last Working Day')}</span>
            <input
              className="input"
              type="date"
              value={form.leaveDate ?? ''}
              onChange={(e) => setForm({ ...form, leaveDate: e.target.value })}
            />
          </label>
          <label className="form-row grow">
            <span>{bi('离职原因', 'Leave Reason')}</span>
            <input
              className="input"
              value={form.leaveReason ?? ''}
              onChange={(e) => setForm({ ...form, leaveReason: e.target.value })}
              placeholder={bi('个人发展 / 试用期未通过 / 协商解除', 'Resignation / Probation / Mutual')}
            />
          </label>
        </div>
      )}

      <FilePickerField
        label={bi('入职登记/身份证档案（可选）', 'ID / Onboarding File (Optional)')}
        fileId={form.idFileId}
        fileName={form.idFileName}
        placeholder={bi('搜索文件名关联入职档案…', 'Search file to attach…')}
        onPick={(f) => setForm({ ...form, idFileId: f.id, idFileName: f.name })}
      />
      <FilePickerField
        label={bi('劳动合同扫描件（可选）', 'Signed Labor Contract Scan (Optional)')}
        fileId={form.contractFileId}
        fileName={form.contractFileName}
        placeholder={bi('搜索文件名关联劳动合同…', 'Search contract file…')}
        onPick={(f) => setForm({ ...form, contractFileId: f.id, contractFileName: f.name })}
      />

      <label className="form-row">
        <span>{bi('备注', 'Notes')}</span>
        <input
          className="input"
          value={form.note ?? ''}
          onChange={(e) => setForm({ ...form, note: e.target.value })}
          placeholder={bi('如：外派驻厂 / 持驾照 / 紧急联系人…', 'e.g. Emergency contact / notes…')}
        />
      </label>
    </Modal>
  );
}
