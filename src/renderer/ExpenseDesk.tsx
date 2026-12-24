import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AdminAdvance,
  AdminExpense,
  AdvanceFilter,
  AdvanceInput,
  AdvanceKind,
  AdvanceStatus,
  ExpenseCategory,
  ExpenseFilter,
  ExpenseInput,
  ExpenseStatus,
  ExpenseStatusOpts,
  ExpenseSummary,
} from '../core/expenses';
import type { ArchiveEntry } from '../core/company-form';
import type { InvoiceRecord } from '../core/invoices';
import type { InvoiceExpenseIntent } from './InvoiceDesk';
import { api, today, type HrEmployee } from './api';
import { useLocale } from './i18n';
import { attempt, confirmDialog, Icon, Modal, toast } from './ui';
import {
  centsToYuanInput,
  daysUntil,
  fmtBreakdownTotals,
  fmtCurrencyKpi,
  fmtMoney,
  parseYuanToCents,
} from './finance/money';
import {
  ADVANCE_KINDS,
  ADVANCE_STATUSES,
  EMPTY_SUMMARY,
  emptyItemRow,
  expApi,
  EXPENSE_CATEGORIES,
  EXPENSE_STATUSES,
  advanceStatusPillClass,
  expenseStatusPillClass,
  nextUid,
  normalizeInvoiceNo,
  type AdvanceDraftState,
  type DraftItemRow,
  type ExpenseDraftState,
} from './finance/expense/helpers';
import { AdvanceEditorModal, ExpenseEditorModal } from './finance/expense/ExpenseModals';


export function ExpenseDesk({
  dataVersion,
  initialSearch,
  initialSubTab,
  invoiceIntent,
  onConsumeInvoiceIntent,
  onSelectFile,
  onOpenForms,
  onChanged,
}: {
  dataVersion: number;
  initialSearch?: string;
  initialSubTab?: 'expenses' | 'advances';
  invoiceIntent?: InvoiceExpenseIntent | null;
  onConsumeInvoiceIntent?: () => void;
  onSelectFile: (id: number) => void;
  onOpenForms?: (formKey?: string) => void;
  onChanged: () => void;
}) {
  const { bi } = useLocale();
  const todayStr = today();
  const defaultMonth = todayStr.slice(0, 7);

  const [subTab, setSubTab] = useState<'expenses' | 'advances'>(initialSubTab ?? 'expenses');
  const [month, setMonth] = useState(defaultMonth);

  // Expense filters
  const [expQ, setExpQ] = useState(initialSubTab === 'advances' ? '' : (initialSearch ?? ''));
  const [expStatus, setExpStatus] = useState<ExpenseStatus | ''>('');
  const [expCategory, setExpCategory] = useState<ExpenseCategory | ''>('');
  const [expDept, setExpDept] = useState('');
  const [filterByMonth, setFilterByMonth] = useState(false);

  // Advance filters
  const [advQ, setAdvQ] = useState(initialSubTab === 'advances' ? (initialSearch ?? '') : '');
  const [advStatus, setAdvStatus] = useState<AdvanceStatus | ''>('');
  const [advKind, setAdvKind] = useState<AdvanceKind | ''>('');

  // Data
  const [expenses, setExpenses] = useState<AdminExpense[]>([]);
  const [allExpensesForDedup, setAllExpensesForDedup] = useState<AdminExpense[]>([]);
  const [advances, setAdvances] = useState<AdminAdvance[]>([]);
  const [allAdvances, setAllAdvances] = useState<AdminAdvance[]>([]);
  const [hrEmployees, setHrEmployees] = useState<HrEmployee[]>([]);
  const [summary, setSummary] = useState<ExpenseSummary>(() => EMPTY_SUMMARY(defaultMonth));
  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});

  // Modals
  const [editExpense, setEditExpense] = useState<ExpenseDraftState | null>(null);
  const [editAdvance, setEditAdvance] = useState<AdvanceDraftState | null>(null);
  const [settleTarget, setSettleTarget] = useState<AdminAdvance | null>(null);
  const [settleYuan, setSettleYuan] = useState('');
  const [settleNote, setSettleNote] = useState('');
  const [approveTarget, setApproveTarget] = useState<{ exp: AdminExpense; nextStatus: 'approved' | 'paid' | 'rejected' } | null>(null);
  const [approveApprover, setApproveApprover] = useState('');
  const [approvePaidDate, setApprovePaidDate] = useState(todayStr);
  const [approveNote, setApproveNote] = useState('');

  const categoryLabel = useCallback(
    (c: ExpenseCategory): string => {
      const map: Record<ExpenseCategory, [string, string]> = {
        travel: ['差旅交通', 'Travel'],
        entertainment: ['业务招待', 'Entertainment'],
        office: ['办公行政', 'Office'],
        logistics: ['快递物流', 'Logistics'],
        vehicle: ['车辆油路', 'Vehicle'],
        exhibition: ['展会市场', 'Exhibition'],
        other: ['其他费用', 'Other'],
      };
      const pair = map[c] ?? map.other;
      return bi(pair[0], pair[1]);
    },
    [bi],
  );

  const expenseStatusLabel = useCallback(
    (s: ExpenseStatus): string => {
      const map: Record<ExpenseStatus, [string, string]> = {
        draft: ['草稿', 'Draft'],
        submitted: ['待审批', 'Pending'],
        approved: ['已批准', 'Approved'],
        paid: ['已付款', 'Paid'],
        rejected: ['已驳回', 'Rejected'],
      };
      const pair = map[s] ?? map.draft;
      return bi(pair[0], pair[1]);
    },
    [bi],
  );

  const advanceKindLabel = useCallback(
    (k: AdvanceKind): string => {
      const map: Record<AdvanceKind, [string, string]> = {
        travel: ['差旅备用金', 'Travel Advance'],
        petty_cash: ['日常备用金', 'Petty Cash'],
        loan: ['个人借款', 'Staff Loan'],
      };
      const pair = map[k] ?? map.travel;
      return bi(pair[0], pair[1]);
    },
    [bi],
  );

  const advanceStatusLabel = useCallback(
    (s: AdvanceStatus): string => {
      const map: Record<AdvanceStatus, [string, string]> = {
        draft: ['草稿', 'Draft'],
        open: ['未核销', 'Open'],
        partial: ['部分冲账', 'Partial'],
        settled: ['已结清', 'Settled'],
      };
      const pair = map[s] ?? map.open;
      return bi(pair[0], pair[1]);
    },
    [bi],
  );

  const loadAll = useCallback(async () => {
    const expFilter: ExpenseFilter = {
      q: expQ || undefined,
      status: expStatus || undefined,
      category: expCategory || undefined,
      department: expDept || undefined,
      month: filterByMonth ? month : undefined,
    };
    const advFilter: AdvanceFilter = {
      q: advQ || undefined,
      status: advStatus || undefined,
      kind: advKind || undefined,
    };
    const [eList, eAll, aList, aAll, sum, hrs] = await Promise.all([
      expApi.expList(expFilter),
      expApi.expList({}),
      expApi.advList(advFilter),
      expApi.advList({}),
      expApi.expSummary(month),
      api.hrList().catch(() => [] as HrEmployee[]),
    ]);
    setExpenses(eList);
    setAllExpensesForDedup(eAll);
    setAdvances(aList);
    setAllAdvances(aAll);
    setSummary(sum);
    setHrEmployees(hrs);
  }, [expQ, expStatus, expCategory, expDept, filterByMonth, month, advQ, advStatus, advKind]);

  useEffect(() => {
    void loadAll().catch((e) => toast(String(e?.message ?? e), 'error'));
  }, [loadAll, dataVersion]);

  const refreshAfterMutation = useCallback(async () => {
    await loadAll();
    onChanged();
  }, [loadAll, onChanged]);

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
    if (initialSearch !== undefined) {
      if ((initialSubTab ?? 'expenses') === 'advances') setAdvQ(initialSearch);
      else setExpQ(initialSearch);
    }
  }, [initialSearch, initialSubTab]);

  useEffect(() => {
    if (!invoiceIntent) return;
    setSubTab('expenses');
    if (invoiceIntent.claimCode) {
      setExpQ(invoiceIntent.claimCode);
      const hit = allExpensesForDedup.find((x) => x.code === invoiceIntent.claimCode);
      if (hit) setExpandedIds((prev) => ({ ...prev, [hit.id]: true }));
    } else if (invoiceIntent.invoice) {
      const inv = invoiceIntent.invoice;
      const cleanAmt = String(inv.amount ?? '').replace(/[,¥￥$€\s]/g, '');
      const row: DraftItemRow = {
        ...emptyItemRow(inv.date || todayStr),
        description: inv.party ? `${inv.party} (${inv.original})` : inv.original,
        amountYuan: cleanAmt,
        invoiceId: inv.id,
        invoiceNo: inv.number,
      };
      setEditExpense({
        code: '',
        applicant: '',
        empCode: '',
        department: '',
        category: 'travel',
        title: inv.party ? `${inv.party} 发票报销` : '发票报销',
        offsetAdvanceId: null,
        offsetYuan: '',
        currency: 'CNY',
        status: 'draft',
        claimDate: todayStr,
        paidDate: '',
        approver: '',
        note: '',
        items: [row],
      });
    }
    onConsumeInvoiceIntent?.();
  }, [invoiceIntent, allExpensesForDedup, todayStr, onConsumeInvoiceIntent]);

  const openNewExpense = (preset?: Partial<ExpenseDraftState>) => {
    setEditExpense({
      code: '',
      applicant: preset?.applicant ?? '',
      empCode: preset?.empCode ?? '',
      department: preset?.department ?? '',
      category: preset?.category ?? 'travel',
      title: preset?.title ?? '',
      offsetAdvanceId: preset?.offsetAdvanceId ?? null,
      offsetYuan: preset?.offsetYuan ?? '',
      currency: preset?.currency ?? 'CNY',
      status: 'draft',
      claimDate: todayStr,
      paidDate: '',
      approver: '',
      note: preset?.note ?? '',
      items: preset?.items?.length ? preset.items : [emptyItemRow(todayStr)],
    });
  };

  const openEditExpense = (exp: AdminExpense) => {
    setEditExpense({
      id: exp.id,
      code: exp.code,
      applicant: exp.applicant,
      empCode: exp.empCode,
      department: exp.department,
      category: exp.category,
      title: exp.title,
      offsetAdvanceId: exp.offsetAdvanceId,
      offsetYuan: centsToYuanInput(exp.offsetCents),
      currency: exp.currency || 'CNY',
      status: exp.status,
      claimDate: exp.claimDate || todayStr,
      paidDate: exp.paidDate || '',
      approver: exp.approver || '',
      note: exp.note || '',
      items: exp.items.length
        ? exp.items.map((it) => ({
            uid: nextUid(),
            itemDate: it.itemDate,
            feeType: it.feeType,
            description: it.description,
            amountYuan: centsToYuanInput(it.amountCents),
            invoiceId: it.invoiceId,
            invoiceNo: it.invoiceNo,
            fileId: it.fileId,
            fileName: it.fileName,
            note: it.note,
          }))
        : [emptyItemRow(exp.claimDate || todayStr)],
    });
  };

  const openNewAdvance = () => {
    setEditAdvance({
      code: '',
      applicant: '',
      empCode: '',
      department: '',
      kind: 'travel',
      purpose: '',
      amountYuan: '',
      currency: 'CNY',
      issuedDate: todayStr,
      expectedSettleDate: '',
      status: 'open',
      note: '',
    });
  };

  const openEditAdvance = (adv: AdminAdvance) => {
    setEditAdvance({
      id: adv.id,
      code: adv.code,
      applicant: adv.applicant,
      empCode: adv.empCode,
      department: adv.department,
      kind: adv.kind,
      purpose: adv.purpose,
      amountYuan: centsToYuanInput(adv.amountCents),
      currency: adv.currency || 'CNY',
      issuedDate: adv.issuedDate || todayStr,
      expectedSettleDate: adv.expectedSettleDate || '',
      status: adv.status,
      note: adv.note || '',
    });
  };

  const quickStatusChange = async (exp: AdminExpense, nextStatus: ExpenseStatus, opts?: ExpenseStatusOpts) => {
    const res = await attempt(
      () => expApi.expSetStatus(exp.id, nextStatus, opts),
      bi(`报销单 ${exp.code} 已更新为「${expenseStatusLabel(nextStatus)}」`, `Claim ${exp.code} updated to ${expenseStatusLabel(nextStatus)}`),
    );
    if (res) await refreshAfterMutation();
  };

  const handleExportCsv = () =>
    attempt(async () => {
      const filter: ExpenseFilter = {
        q: expQ || undefined,
        status: expStatus || undefined,
        category: expCategory || undefined,
        department: expDept || undefined,
        month: filterByMonth ? month : undefined,
      };
      const res = await expApi.expSaveCsv(filter);
      if (res) {
        toast(bi(`已导出 ${res.rows} 条报销记录到 ${res.file}`, `Exported ${res.rows} expense records to ${res.file}`), 'ok');
      }
      return res;
    });

  const handleCreateExpenseForm = async (exp: AdminExpense) => {
    const res = await attempt(
      () => expApi.expCreateForm(exp.id),
      bi(`已生成签字报销单草稿：${exp.code}`, `Created printable form for ${exp.code}`),
    );
    if (res) {
      await refreshAfterMutation();
      onOpenForms?.(res.key);
    }
  };

  const monthKpi = fmtCurrencyKpi(summary.monthTotalByCurrency ?? summary.byCurrency, summary.monthTotalCents);
  const advanceKpi = fmtCurrencyKpi(summary.openAdvanceBalanceByCurrency, summary.openAdvanceBalanceCents);
  const yearKpi = fmtCurrencyKpi(summary.yearPaidByCurrency, summary.yearPaidCents);

  return (
    <div className="v5-admin-section" data-testid="expense-desk">
      {/* KPI Bar */}
      <div className="v5-admin-kpis">
        <div className="v5-stat-card">
          <span className="muted small">
            {bi(`本月报销总额（${summary.month}）`, `Monthly Claims (${summary.month})`)}
          </span>
          <b className="mono" data-testid="exp-kpi-month">{monthKpi.main}</b>
          {monthKpi.hint && <span className="muted small mono" data-testid="exp-kpi-month-ccy">{monthKpi.hint}</span>}
        </div>
        <div className={`v5-stat-card ${summary.pendingApprovalCount > 0 ? 'has-warn' : ''}`}>
          <span className="muted small">
            {bi('待审批笔数', 'Pending Approval')}
            {summary.approvedUnpaidCount > 0 && ` · ${bi(`已批待付 ${summary.approvedUnpaidCount}`, `${summary.approvedUnpaidCount} unpaid`)}`}
          </span>
          <b data-testid="exp-kpi-pending">
            {bi(`${summary.pendingApprovalCount} 笔`, `${summary.pendingApprovalCount} claim(s)`)}
          </b>
        </div>
        <div className={`v5-stat-card ${summary.openAdvanceBalanceCents > 0 ? 'has-warn' : ''}`}>
          <span className="muted small">
            {bi(`未冲账备用金余额（${summary.openAdvanceCount} 笔）`, `Open Advance Balance (${summary.openAdvanceCount})`)}
          </span>
          <b className="mono" data-testid="exp-kpi-advance">{advanceKpi.main}</b>
          {advanceKpi.hint && <span className="muted small mono" data-testid="exp-kpi-advance-ccy">{advanceKpi.hint}</span>}
        </div>
        <div className="v5-stat-card">
          <span className="muted small">
            {bi(`本年累计已付（${summary.month.slice(0, 4)}）`, `YTD Paid (${summary.month.slice(0, 4)})`)}
          </span>
          <b className="mono" data-testid="exp-kpi-year">{yearKpi.main}</b>
          {yearKpi.hint && <span className="muted small mono" data-testid="exp-kpi-year-ccy">{yearKpi.hint}</span>}
        </div>
      </div>

      {/* Sub-switch & Month Picker */}
      <div className="v5-admin-toolbar">
        <div className="pb-edge-modes" role="tablist" aria-label={bi('报销与备用金视图切换', 'Expense & Advance Views')}>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'expenses'}
            className={`pb-mode-pill ${subTab === 'expenses' ? 'on' : ''}`}
            onClick={() => setSubTab('expenses')}
            data-testid="exp-subtab-expenses"
          >
            {bi('费用报销单', 'Expense Claims')} ({allExpensesForDedup.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'advances'}
            className={`pb-mode-pill ${subTab === 'advances' ? 'on' : ''}`}
            onClick={() => setSubTab('advances')}
            data-testid="exp-subtab-advances"
          >
            {bi('差旅备用金与借款', 'Travel Advances & Loans')} ({allAdvances.length})
          </button>
        </div>

        <label className="row gap center small muted">
          <span>{bi('统计月份', 'Month')}</span>
          <input
            type="month"
            className="input input-sm"
            value={month}
            onChange={(e) => setMonth(e.target.value || defaultMonth)}
            data-testid="exp-month-picker"
          />
        </label>

        {subTab === 'expenses' && (
          <label className="row gap center small muted">
            <input
              type="checkbox"
              checked={filterByMonth}
              onChange={(e) => setFilterByMonth(e.target.checked)}
            />
            <span>{bi('列表仅看该月', 'Filter list by month')}</span>
          </label>
        )}

        <div className="spacer" />

        {onOpenForms && (
          <button
            type="button"
            className="btn"
            onClick={() => onOpenForms()}
            data-testid="exp-open-forms"
          >
            <Icon name="word" size={14} /> {bi('行政签字单据库', 'Signable Forms')}
          </button>
        )}

        {subTab === 'expenses' ? (
          <>
            <button type="button" className="btn" onClick={handleExportCsv} data-testid="exp-export-csv">
              <Icon name="share" size={14} /> {bi('导出 CSV', 'Export CSV')}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => openNewExpense()} data-testid="exp-new-btn">
              <Icon name="plus" size={14} /> {bi('新建报销单', 'New Claim')}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-primary" onClick={openNewAdvance} data-testid="adv-new-btn">
            <Icon name="plus" size={14} /> {bi('登记备用金 / 借款', 'New Advance')}
          </button>
        )}
      </div>

      {/* Monthly Breakdown Pills */}
      {subTab === 'expenses' && (summary.byCategory.length > 0 || summary.byDepartment.length > 0) && (
        <div className="v5-daily-stats" data-testid="exp-breakdown-pills">
          {summary.byCategory.map((c) => {
            const active = expCategory === c.category;
            return (
              <button
                key={`cat-${c.category}`}
                type="button"
                className={`v5-daily-stat ${active ? 'is-info' : ''}`}
                onClick={() => setExpCategory(active ? '' : c.category)}
              >
                <span>{categoryLabel(c.category)}</span>
                <b className="mono">{fmtBreakdownTotals(summary.categoryByCurrency?.[c.category], c.totalCents)}</b>
                <span className="muted">({c.count})</span>
              </button>
            );
          })}
          {summary.byDepartment.map((d) => {
            const active = expDept === d.department;
            return (
              <button
                key={`dept-${d.department}`}
                type="button"
                className={`v5-daily-stat ${active ? 'is-ok' : ''}`}
                onClick={() => setExpDept(active ? '' : d.department)}
              >
                <span>{d.department}</span>
                <b className="mono">{fmtBreakdownTotals(summary.departmentByCurrency?.[d.department], d.totalCents)}</b>
                <span className="muted">({d.count})</span>
              </button>
            );
          })}
          {(expCategory || expDept) && (
            <button
              type="button"
              className="link small"
              onClick={() => {
                setExpCategory('');
                setExpDept('');
              }}
            >
              {bi('清除汇总筛选', 'Clear breakdown filter')}
            </button>
          )}
        </div>
      )}

      {/* Expenses List Pane */}
      {subTab === 'expenses' ? (
        <div className="v5-admin-section" data-testid="exp-list-pane">
          <div className="v5-admin-toolbar">
            <input
              className="input input-sm"
              value={expQ}
              onChange={(e) => setExpQ(e.target.value)}
              placeholder={bi('搜单号、申请人、部门、标题、发票号…', 'Search code, applicant, dept, title, invoice no…')}
              data-testid="exp-search-input"
            />
            <select
              className="input input-sm"
              value={expStatus}
              onChange={(e) => setExpStatus(e.target.value as ExpenseStatus | '')}
              data-testid="exp-status-filter"
            >
              <option value="">{bi('全部状态', 'All Statuses')}</option>
              {EXPENSE_STATUSES.map((s) => (
                <option key={s} value={s}>{expenseStatusLabel(s)}</option>
              ))}
            </select>
            <select
              className="input input-sm"
              value={expCategory}
              onChange={(e) => setExpCategory(e.target.value as ExpenseCategory | '')}
              data-testid="exp-category-filter"
            >
              <option value="">{bi('全部费用类别', 'All Categories')}</option>
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{categoryLabel(c)}</option>
              ))}
            </select>
          </div>

          {!expenses.length ? (
            <div className="empty-state">
              <Icon name="clipboard" size={32} />
              <h3>{bi('暂无费用报销单', 'No Expense Claims Yet')}</h3>
              <p>
                {bi(
                  '支持多明细报销、从发票档案选票自动防重报、差旅备用金自动冲账与净付计算，并可一键跳转生成签字报销单。',
                  'Track multi-line expense claims, prevent duplicate invoice claims via Invoice Desk, offset travel advances automatically, and export printable forms.',
                )}
              </p>
              <button type="button" className="btn btn-primary" onClick={() => openNewExpense()}>
                {bi('新建第一笔报销单', 'Create First Expense Claim')}
              </button>
            </div>
          ) : (
            <div className="v5-phone-list">
              {expenses.map((exp) => {
                const isExpanded = expandedIds[exp.id] ?? exp.items.length <= 4;
                return (
                  <div key={exp.id} className="v5-phone-card" data-testid="exp-card">
                    <div className="v5-phone-head">
                      <div className="v5-phone-title">
                        <b className="mono">{exp.code}</b>
                        <span>{exp.title}</span>
                        <span className="pill">{categoryLabel(exp.category)}</span>
                        <span className={expenseStatusPillClass(exp.status)}>{expenseStatusLabel(exp.status)}</span>
                      </div>
                      <div className="row gap center">
                        {exp.status === 'draft' && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => void quickStatusChange(exp, 'submitted')}
                            data-testid="exp-action-submit"
                          >
                            {bi('提交审批', 'Submit')}
                          </button>
                        )}
                        {exp.status === 'submitted' && (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => {
                                setApproveApprover(exp.approver || '');
                                setApproveNote(exp.note || '');
                                setApproveTarget({ exp, nextStatus: 'approved' });
                              }}
                              data-testid="exp-action-approve"
                            >
                              {bi('批准', 'Approve')}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setApproveApprover(exp.approver || '');
                                setApproveNote(exp.note || '');
                                setApproveTarget({ exp, nextStatus: 'rejected' });
                              }}
                              data-testid="exp-action-reject"
                            >
                              {bi('驳回', 'Reject')}
                            </button>
                          </>
                        )}
                        {exp.status === 'approved' && (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => {
                                setApproveApprover(exp.approver || '');
                                setApprovePaidDate(todayStr);
                                setApproveNote(exp.note || '');
                                setApproveTarget({ exp, nextStatus: 'paid' });
                              }}
                              data-testid="exp-action-pay"
                            >
                              {bi('确认付款', 'Mark Paid')}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setApproveApprover(exp.approver || '');
                                setApproveNote(exp.note || '');
                                setApproveTarget({ exp, nextStatus: 'rejected' });
                              }}
                            >
                              {bi('驳回', 'Reject')}
                            </button>
                          </>
                        )}
                        {exp.status === 'paid' && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={async () => {
                              const ok = await confirmDialog(
                                bi('撤回付款状态', 'Revert Paid Status'),
                                bi(
                                  `将报销单 ${exp.code} 退回「已批准」状态${exp.offsetCents > 0 ? `，并自动回退已冲账的 ${fmtMoney(exp.offsetCents, exp.currency)} 备用金余额` : ''}。`,
                                  `Revert ${exp.code} to Approved${exp.offsetCents > 0 ? ` and reverse ${fmtMoney(exp.offsetCents, exp.currency)} advance offset` : ''}.`,
                                ),
                              );
                              if (ok) await quickStatusChange(exp, 'approved');
                            }}
                          >
                            {bi('撤回付款', 'Revert Paid')}
                          </button>
                        )}
                        {exp.status === 'rejected' && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void quickStatusChange(exp, 'draft')}
                          >
                            {bi('退回草稿', 'Reopen Draft')}
                          </button>
                        )}
                        {onOpenForms && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void handleCreateExpenseForm(exp)}
                            data-testid="exp-create-form"
                          >
                            {bi('生成签字报销单', 'Sign Form')}
                          </button>
                        )}
                        <button type="button" className="btn btn-sm" onClick={() => openEditExpense(exp)}>
                          {bi('编辑', 'Edit')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={async () => {
                            const ok = await confirmDialog(
                              bi('删除报销单', 'Delete Expense Claim'),
                              bi(
                                `确定删除报销单 ${exp.code}「${exp.title}」？${exp.status === 'paid' && exp.offsetCents > 0 ? '已冲账的备用金余额将自动回退。' : ''}`,
                                `Delete claim ${exp.code} (${exp.title})?${exp.status === 'paid' && exp.offsetCents > 0 ? ' Linked advance offset will be reversed.' : ''}`,
                              ),
                              bi('删除', 'Delete'),
                              true,
                            );
                            if (!ok) return;
                            await attempt(() => expApi.expDelete(exp.id), bi('已删除报销单', 'Expense claim deleted'));
                            await refreshAfterMutation();
                          }}
                        >
                          {bi('删除', 'Delete')}
                        </button>
                      </div>
                    </div>

                    <div className="v5-phone-meta">
                      <span>
                        {bi('申请人', 'Applicant')}: <b>{exp.applicant}</b>
                        {exp.empCode ? <span className="muted mono"> ({exp.empCode})</span> : null}
                      </span>
                      {exp.department && <span>{bi('部门', 'Dept')}: {exp.department}</span>}
                      <span>{bi('申请日', 'Claim Date')}: <b className="mono">{exp.claimDate || '—'}</b></span>
                      {exp.approver && <span>{bi('审批人', 'Approver')}: {exp.approver}</span>}
                      {exp.paidDate && <span>{bi('付款日', 'Paid Date')}: <b className="mono">{exp.paidDate}</b></span>}
                      <span>
                        {bi('报销总额', 'Total')}: <b className="mono">{fmtMoney(exp.totalCents, exp.currency)}</b>
                      </span>
                      {exp.offsetCents > 0 && (
                        <span>
                          {bi('冲账', 'Offset')}: <b className="mono v5-loan-open">-{fmtMoney(exp.offsetCents, exp.currency)}</b>
                          {exp.offsetAdvanceCode ? <span className="muted mono"> ({exp.offsetAdvanceCode})</span> : null}
                        </span>
                      )}
                      <span>
                        {bi('净付金额', 'Net Pay')}: <b className="mono">{fmtMoney(exp.netPayCents, exp.currency)}</b>
                      </span>
                    </div>

                    {exp.note && <div className="muted small">{bi('备注', 'Note')}: {exp.note}</div>}

                    <div className="v5-social-nested">
                      <div className="v5-social-nested-head">
                        <span className="small muted">
                          {bi(`费用明细（${exp.items.length} 项）`, `Line Items (${exp.items.length})`)}
                        </span>
                        <button
                          type="button"
                          className="link small"
                          onClick={() => setExpandedIds((prev) => ({ ...prev, [exp.id]: !isExpanded }))}
                        >
                          {isExpanded ? bi('收起明细', 'Hide items') : bi('展开明细', 'Show items')}
                        </button>
                      </div>
                      {isExpanded && (
                        <table className="v5-admin-log-table small">
                          <thead>
                            <tr>
                              <th>{bi('发生日期', 'Date')}</th>
                              <th>{bi('费用项', 'Type')}</th>
                              <th>{bi('说明', 'Description')}</th>
                              <th>{bi('发票号', 'Invoice No')}</th>
                              <th>{bi('凭证文件', 'Attachment')}</th>
                              <th>{bi('金额', 'Amount')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {exp.items.map((it) => (
                              <tr key={it.id}>
                                <td className="mono">{it.itemDate || '—'}</td>
                                <td>{it.feeType || '—'}</td>
                                <td>{it.description || it.note || '—'}</td>
                                <td className="mono">
                                  {it.invoiceNo ? <span className="pill">{it.invoiceNo}</span> : '—'}
                                </td>
                                <td>
                                  {it.fileId ? (
                                    <button
                                      type="button"
                                      className="link small"
                                      onClick={() => onSelectFile(it.fileId!)}
                                    >
                                      {it.fileName || `#${it.fileId}`}
                                    </button>
                                  ) : (
                                    <span className="muted">{it.fileName || '—'}</span>
                                  )}
                                </td>
                                <td className="mono"><b>{fmtMoney(it.amountCents, exp.currency)}</b></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Advances List Pane */
        <div className="v5-admin-section" data-testid="adv-list-pane">
          <div className="v5-admin-toolbar">
            <input
              className="input input-sm"
              value={advQ}
              onChange={(e) => setAdvQ(e.target.value)}
              placeholder={bi('搜单号、申请人、部门、事由…', 'Search code, applicant, dept, purpose…')}
              data-testid="adv-search-input"
            />
            <select
              className="input input-sm"
              value={advStatus}
              onChange={(e) => setAdvStatus(e.target.value as AdvanceStatus | '')}
              data-testid="adv-status-filter"
            >
              <option value="">{bi('全部核销状态', 'All Statuses')}</option>
              {ADVANCE_STATUSES.map((s) => (
                <option key={s} value={s}>{advanceStatusLabel(s)}</option>
              ))}
            </select>
            <select
              className="input input-sm"
              value={advKind}
              onChange={(e) => setAdvKind(e.target.value as AdvanceKind | '')}
              data-testid="adv-kind-filter"
            >
              <option value="">{bi('全部借款类型', 'All Kinds')}</option>
              {ADVANCE_KINDS.map((k) => (
                <option key={k} value={k}>{advanceKindLabel(k)}</option>
              ))}
            </select>
          </div>

          {!advances.length ? (
            <div className="empty-state">
              <Icon name="clipboard" size={32} />
              <h3>{bi('暂无备用金与借款记录', 'No Advances or Loans')}</h3>
              <p>
                {bi(
                  '登记差旅预支、日常备用金或个人借款后，可在费用报销单中一键冲账，付款确认时自动扣减未冲余额并在到期前触发提醒。',
                  'Register travel advances, petty cash, or loans. Offsets deduct automatically when linked expense claims are marked paid, with due-date reminders.',
                )}
              </p>
              <button type="button" className="btn btn-primary" onClick={openNewAdvance}>
                {bi('登记第一笔备用金', 'Register First Advance')}
              </button>
            </div>
          ) : (
            <div className="v5-phone-list">
              {advances.map((adv) => {
                const days = adv.expectedSettleDate ? daysUntil(adv.expectedSettleDate, todayStr) : null;
                const isDueSoon = (adv.status === 'open' || adv.status === 'partial') && days !== null && days <= 7;
                const pct = adv.amountCents > 0 ? Math.min(100, Math.round((adv.settledCents / adv.amountCents) * 100)) : 0;
                return (
                  <div key={adv.id} className="v5-phone-card" data-testid="adv-card">
                    <div className="v5-phone-head">
                      <div className="v5-phone-title">
                        <b className="mono">{adv.code}</b>
                        <span>{adv.purpose || advanceKindLabel(adv.kind)}</span>
                        <span className="pill">{advanceKindLabel(adv.kind)}</span>
                        <span className={advanceStatusPillClass(adv.status)}>{advanceStatusLabel(adv.status)}</span>
                        {isDueSoon && days !== null && (
                          <span className="v5-status-pill is-warn">
                            {days < 0
                              ? bi(`超期 ${-days} 天`, `${-days}d overdue`)
                              : days === 0
                                ? bi('今日应核销', 'Due today')
                                : bi(`${days} 天后核销`, `Due in ${days}d`)}
                          </span>
                        )}
                      </div>
                      <div className="row gap center">
                        {(adv.status === 'open' || adv.status === 'partial') && (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => {
                                setSubTab('expenses');
                                openNewExpense({
                                  applicant: adv.applicant,
                                  empCode: adv.empCode,
                                  department: adv.department,
                                  category: adv.kind === 'travel' ? 'travel' : 'office',
                                  title: adv.purpose ? `${adv.purpose} 报销` : '',
                                  offsetAdvanceId: adv.id,
                                  offsetYuan: centsToYuanInput(adv.remainingCents),
                                  currency: adv.currency,
                                });
                              }}
                            >
                              {bi('发起冲账报销', 'Claim & Offset')}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setSettleTarget(adv);
                                setSettleYuan(centsToYuanInput(adv.remainingCents));
                                setSettleNote('');
                              }}
                              data-testid="adv-action-settle"
                            >
                              {bi('现金退回/结清', 'Cash Settle')}
                            </button>
                          </>
                        )}
                        {adv.status === 'draft' && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={async () => {
                              const res = await attempt(
                                () => expApi.advSave({ ...adv, status: 'open' }),
                                bi('已标记为未核销发放状态', 'Advance marked as open'),
                              );
                              if (res) await refreshAfterMutation();
                            }}
                          >
                            {bi('确认发放', 'Issue')}
                          </button>
                        )}
                        <button type="button" className="btn btn-sm" onClick={() => openEditAdvance(adv)}>
                          {bi('编辑', 'Edit')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={async () => {
                            const ok = await confirmDialog(
                              bi('删除备用金记录', 'Delete Advance'),
                              bi(
                                `确定删除备用金 ${adv.code}（${adv.applicant}）？若已被已付款报销单冲账引用将被阻止删除。`,
                                `Delete advance ${adv.code} (${adv.applicant})? Deletion is blocked if referenced by a paid claim.`,
                              ),
                              bi('删除', 'Delete'),
                              true,
                            );
                            if (!ok) return;
                            const res = await attempt(async () => {
                              await expApi.advDelete(adv.id);
                              return true;
                            }, bi('已删除备用金记录', 'Advance deleted'));
                            if (res) await refreshAfterMutation();
                          }}
                        >
                          {bi('删除', 'Delete')}
                        </button>
                      </div>
                    </div>

                    <div className="v5-phone-meta">
                      <span>
                        {bi('借款人', 'Applicant')}: <b>{adv.applicant}</b>
                        {adv.empCode ? <span className="muted mono"> ({adv.empCode})</span> : null}
                      </span>
                      {adv.department && <span>{bi('部门', 'Dept')}: {adv.department}</span>}
                      <span>{bi('发放日', 'Issued')}: <b className="mono">{adv.issuedDate || '—'}</b></span>
                      <span>{bi('预计核销日', 'Due')}: <b className="mono">{adv.expectedSettleDate || '—'}</b></span>
                      <span>{bi('借款总额', 'Amount')}: <b className="mono">{fmtMoney(adv.amountCents, adv.currency)}</b></span>
                      <span>{bi('已冲账', 'Settled')}: <b className="mono">{fmtMoney(adv.settledCents, adv.currency)}</b></span>
                      <span>
                        {bi('未冲余额', 'Remaining')}:{' '}
                        <b className={`mono ${adv.remainingCents > 0 ? 'v5-loan-open' : ''}`}>
                          {fmtMoney(adv.remainingCents, adv.currency)}
                        </b>
                      </span>
                    </div>

                    {/* Settlement progress bar using CSS variables only */}
                    <div
                      style={{
                        height: 6,
                        borderRadius: 999,
                        background: 'var(--inset-bg)',
                        border: '1px solid var(--line)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          width: `${pct}%`,
                          height: '100%',
                          background: pct >= 100 ? 'var(--accent)' : 'var(--primary)',
                        }}
                      />
                    </div>

                    {adv.note && <div className="muted small">{bi('备注', 'Note')}: {adv.note}</div>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Add/Edit Expense Modal */}
      {editExpense && (
        <ExpenseEditorModal
          initial={editExpense}
          advances={allAdvances}
          existingExpenses={allExpensesForDedup}
          hrEmployees={hrEmployees}
          categoryLabel={categoryLabel}
          onClose={() => setEditExpense(null)}
          onSaved={async () => {
            setEditExpense(null);
            await refreshAfterMutation();
          }}
        />
      )}

      {/* Add/Edit Advance Modal */}
      {editAdvance && (
        <AdvanceEditorModal
          initial={editAdvance}
          hrEmployees={hrEmployees}
          advanceKindLabel={advanceKindLabel}
          advanceStatusLabel={advanceStatusLabel}
          onClose={() => setEditAdvance(null)}
          onSaved={async () => {
            setEditAdvance(null);
            await refreshAfterMutation();
          }}
        />
      )}

      {/* Direct Cash Settle Advance Modal */}
      {settleTarget && (
        <Modal
          title={bi(`现金退回/结清 · ${settleTarget.code}`, `Cash Settle Advance · ${settleTarget.code}`)}
          onClose={() => setSettleTarget(null)}
          width={480}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setSettleTarget(null)}>
                {bi('取消', 'Cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  const cents = parseYuanToCents(settleYuan);
                  if (cents <= 0) {
                    toast(bi('请填写大于 0 的退回/结清金额', 'Enter an amount greater than 0'), 'error');
                    return;
                  }
                  const res = await attempt(
                    () => expApi.advSettle(settleTarget.id, cents, settleNote.trim() || undefined),
                    bi(`备用金 ${settleTarget.code} 已登记结清`, `Advance ${settleTarget.code} settled`),
                  );
                  if (res) {
                    setSettleTarget(null);
                    await refreshAfterMutation();
                  }
                }}
                data-testid="adv-settle-confirm"
              >
                {bi('确认结清', 'Confirm Settle')}
              </button>
            </>
          }
        >
          <div className="v5-admin-section">
            <div className="small muted">
              {bi('借款人', 'Applicant')}: <b>{settleTarget.applicant}</b>
              {' · '}
              {bi('借款总额', 'Total')}: <b className="mono">{fmtMoney(settleTarget.amountCents, settleTarget.currency)}</b>
              {' · '}
              {bi('当前未冲余额', 'Remaining')}: <b className="mono v5-loan-open">{fmtMoney(settleTarget.remainingCents, settleTarget.currency)}</b>
            </div>
            <label className="form-row">
              <span>{bi(`本次现金退回/结清金额 (${settleTarget.currency}) *`, `Cash Repayment / Settlement (${settleTarget.currency}) *`)}</span>
              <div className="row gap center">
                <input
                  className="input mono grow"
                  value={settleYuan}
                  onChange={(e) => setSettleYuan(e.target.value)}
                  placeholder="0.00"
                  autoFocus
                  data-testid="adv-settle-yuan"
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setSettleYuan(centsToYuanInput(settleTarget.remainingCents))}
                >
                  {bi('全额结清', 'Full Balance')}
                </button>
              </div>
            </label>
            <label className="form-row">
              <span>{bi('退回方式 / 备注', 'Method / Note')}</span>
              <input
                className="input"
                value={settleNote}
                onChange={(e) => setSettleNote(e.target.value)}
                placeholder={bi('如：银行转账退回 / 现金归还财务', 'e.g., Bank transfer / Cash returned')}
                data-testid="adv-settle-note"
              />
            </label>
          </div>
        </Modal>
      )}

      {/* Approve / Pay / Reject Confirmation Modal */}
      {approveTarget && (
        <Modal
          title={
            approveTarget.nextStatus === 'paid'
              ? bi(`确认付款 · ${approveTarget.exp.code}`, `Confirm Payment · ${approveTarget.exp.code}`)
              : approveTarget.nextStatus === 'approved'
                ? bi(`批准报销单 · ${approveTarget.exp.code}`, `Approve Claim · ${approveTarget.exp.code}`)
                : bi(`驳回报销单 · ${approveTarget.exp.code}`, `Reject Claim · ${approveTarget.exp.code}`)
          }
          onClose={() => setApproveTarget(null)}
          width={480}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setApproveTarget(null)}>
                {bi('取消', 'Cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  const target = approveTarget;
                  setApproveTarget(null);
                  await quickStatusChange(target.exp, target.nextStatus, {
                    approver: approveApprover,
                    paidDate: target.nextStatus === 'paid' ? approvePaidDate : undefined,
                    note: approveNote,
                  });
                }}
                data-testid="exp-status-confirm"
              >
                {bi('确认', 'Confirm')}
              </button>
            </>
          }
        >
          <div className="v5-admin-section">
            <div className="small muted">
              {bi('报销总额', 'Total')}: <b className="mono">{fmtMoney(approveTarget.exp.totalCents, approveTarget.exp.currency)}</b>
              {approveTarget.exp.offsetCents > 0 && (
                <>
                  {' · '}
                  {bi('自动冲账', 'Auto-offset')}: <b className="mono">-{fmtMoney(approveTarget.exp.offsetCents, approveTarget.exp.currency)}</b>
                </>
              )}
              {' · '}
              {bi('净付', 'Net Pay')}: <b className="mono">{fmtMoney(approveTarget.exp.netPayCents, approveTarget.exp.currency)}</b>
            </div>
            <label className="form-row">
              <span>{bi('审批人 / 财务经办', 'Approver / Finance Handler')}</span>
              <input
                className="input"
                value={approveApprover}
                onChange={(e) => setApproveApprover(e.target.value)}
                placeholder={bi('如：财务-林总', 'e.g., Finance Director')}
              />
            </label>
            {approveTarget.nextStatus === 'paid' && (
              <label className="form-row">
                <span>{bi('实际付款日期', 'Payment Date')}</span>
                <input
                  type="date"
                  className="input"
                  value={approvePaidDate}
                  onChange={(e) => setApprovePaidDate(e.target.value)}
                />
              </label>
            )}
            <label className="form-row">
              <span>{bi('审批 / 付款备注', 'Remarks')}</span>
              <input
                className="input"
                value={approveNote}
                onChange={(e) => setApproveNote(e.target.value)}
                placeholder={bi('可选，如转账流水号或驳回原因', 'Optional transfer ref or rejection reason')}
              />
            </label>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Modals

