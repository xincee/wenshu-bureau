import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  api,
  today,
  type AdminItem,
  type HrEmployee,
} from './api';
import type { ArchiveEntry } from '../core/company-form';
import type {
  AdminRequisition,
  ProcurementSummary,
  ReceiveRequisitionOpts,
  ReceiveRequisitionResult,
  RequisitionFilter,
  RequisitionInput,
  RequisitionQuote,
  RequisitionQuoteInput,
  RequisitionStatus,
  RequisitionStatusOpts,
  RequisitionUrgency,
} from '../core/procurement';
import { useLocale } from './i18n';
import { attempt, confirmDialog, Icon, Modal, toast } from './ui';
import { daysDiff, fmtCurrencyKpi, fmtMoney } from './finance/money';
import {
  ALL_STATUSES,
  draftFromExisting,
  draftFromPrefill,
  EMPTY_SUMMARY,
  makeBlankRow,
  procApi,
  statusPillClass,
  type QuoteDraft,
  type ReqDraft,
} from './finance/procurement/helpers';
import {
  ApproveModal,
  OrderModal,
  QuoteModal,
  ReceiveModal,
  RequisitionModal,
} from './finance/procurement/ProcurementModals';


export function ProcurementDesk({
  dataVersion,
  initialSearch,
  prefillItem,
  onClearPrefill,
  onSelectFile,
  onOpenForms,
  onChanged,
}: {
  dataVersion: number;
  initialSearch?: string;
  prefillItem?: AdminItem | null;
  onClearPrefill?: () => void;
  onSelectFile: (id: number) => void;
  onOpenForms?: (formKey?: string) => void;
  onChanged: () => void;
}) {
  const { bi, isEn } = useLocale();
  const [reqs, setReqs] = useState<AdminRequisition[]>([]);
  const [summary, setSummary] = useState<ProcurementSummary>(EMPTY_SUMMARY);
  const [adminItems, setAdminItems] = useState<AdminItem[]>([]);
  const [hrEmployees, setHrEmployees] = useState<HrEmployee[]>([]);

  // Filters
  const [q, setQ] = useState(initialSearch ?? '');
  useEffect(() => {
    if (initialSearch !== undefined) setQ(initialSearch);
  }, [initialSearch]);
  const [statusFilter, setStatusFilter] = useState<RequisitionStatus | ''>('');
  const [urgencyFilter, setUrgencyFilter] = useState<RequisitionUrgency | ''>('');

  // Modals
  const [editReq, setEditReq] = useState<ReqDraft | null>(null);
  const [editQuote, setEditQuote] = useState<QuoteDraft | null>(null);
  const [approveTarget, setApproveTarget] = useState<AdminRequisition | null>(null);
  const [orderTarget, setOrderTarget] = useState<AdminRequisition | null>(null);
  const [receiveTarget, setReceiveTarget] = useState<AdminRequisition | null>(null);

  const statusLabel = useCallback(
    (st: RequisitionStatus) => {
      switch (st) {
        case 'draft':
          return bi('草稿', 'Draft');
        case 'quoting':
          return bi('比价中', 'Quoting');
        case 'approved':
          return bi('已审批', 'Approved');
        case 'ordered':
          return bi('已下单在途', 'Ordered');
        case 'received':
          return bi('已验收入库', 'Received');
        case 'canceled':
          return bi('已取消', 'Canceled');
      }
    },
    [bi],
  );

  const loadAll = useCallback(async () => {
    const [list, sum, items, hrs] = await Promise.all([
      procApi.reqList({ q, status: statusFilter, urgency: urgencyFilter }),
      procApi.reqSummary(),
      api.adminListItems({}),
      api.hrList().catch(() => [] as HrEmployee[]),
    ]);
    setReqs(list);
    setSummary(sum);
    setAdminItems(items);
    setHrEmployees(hrs);
  }, [q, statusFilter, urgencyFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, dataVersion]);

  useEffect(() => {
    if (!prefillItem) return;
    setEditReq(draftFromPrefill(prefillItem, isEn));
    onClearPrefill?.();
  }, [prefillItem, isEn, onClearPrefill]);

  const refreshAfterMutation = async () => {
    await loadAll();
    onChanged();
  };

  const todayStr = today();

  const handleExportCsv = () =>
    attempt(async () => {
      const res = await procApi.reqSaveCsv({ q, status: statusFilter, urgency: urgencyFilter });
      if (res) {
        toast(bi(`已导出 ${res.rows} 条请购记录到 ${res.file}`, `Exported ${res.rows} requisition(s) to ${res.file}`), 'ok');
      }
      return res;
    });

  const handleSelectQuote = async (req: AdminRequisition, quote: RequisitionQuote) => {
    const res = await attempt(
      () => procApi.reqSelectQuote(req.id, quote.id),
      bi(`已选定「${quote.vendor}」的报价 (${fmtMoney(quote.totalCents, req.currency)})`, `Selected quote from ${quote.vendor} (${fmtMoney(quote.totalCents, req.currency)})`),
    );
    if (res) await refreshAfterMutation();
  };

  const handleSubmitQuoting = async (req: AdminRequisition) => {
    const res = await attempt(
      () => procApi.reqSetStatus(req.id, 'quoting'),
      bi(`请购单 ${req.code} 已提交进入比价`, `Requisition ${req.code} moved to Quoting`),
    );
    if (res) await refreshAfterMutation();
  };

  const handleCancelReq = async (req: AdminRequisition) => {
    const ok = await confirmDialog(
      bi('取消请购单', 'Cancel Requisition'),
      bi(`确认将请购单「${req.code} · ${req.title}」标记为已取消？`, `Mark requisition "${req.code} · ${req.title}" as canceled?`),
      bi('确认取消', 'Cancel Requisition'),
      true,
    );
    if (!ok) return;
    const res = await attempt(() => procApi.reqSetStatus(req.id, 'canceled'), bi('已取消请购单', 'Requisition canceled'));
    if (res) await refreshAfterMutation();
  };

  const handleDeleteReq = async (req: AdminRequisition) => {
    const ok = await confirmDialog(
      bi('删除请购单', 'Delete Requisition'),
      bi(`确认永久删除「${req.code} · ${req.title}」及其全部明细和供应商报价记录？`, `Permanently delete "${req.code} · ${req.title}" with all line items and vendor quotes?`),
      bi('删除', 'Delete'),
      true,
    );
    if (!ok) return;
    await attempt(() => procApi.reqDelete(req.id), bi('已删除请购单', 'Requisition deleted'));
    await refreshAfterMutation();
  };

  const handleDeleteQuote = async (quote: RequisitionQuote) => {
    const ok = await confirmDialog(
      bi('删除供应商报价', 'Delete Quote'),
      bi(`确认移除「${quote.vendor}」这条报价记录？`, `Remove quote from "${quote.vendor}"?`),
      bi('删除', 'Delete'),
      true,
    );
    if (!ok) return;
    await attempt(() => procApi.reqDeleteQuote(quote.id), bi('已删除报价', 'Quote deleted'));
    await refreshAfterMutation();
  };

  const openNewReq = () =>
    setEditReq({
      title: '',
      requester: '',
      department: '',
      urgency: 'normal',
      neededDate: '',
      currency: 'CNY',
      fileId: null,
      fileName: '',
      note: '',
      items: [makeBlankRow()],
    });

  const openNewQuote = (req: AdminRequisition) =>
    setEditQuote({
      reqId: req.id,
      reqTitle: `${req.code} · ${req.title}`,
      currency: req.currency || 'CNY',
      vendor: '',
      contact: '',
      totalYuan: req.totalCents > 0 ? (req.totalCents / 100).toFixed(2) : '',
      leadDays: '3',
      taxIncluded: true,
      paymentTerms: bi('对公月结 / 货到付款', 'Net 30 / COD'),
      fileId: null,
      fileName: '',
      note: '',
    });

  const openEditQuote = (req: AdminRequisition, quote: RequisitionQuote) =>
    setEditQuote({
      id: quote.id,
      reqId: req.id,
      reqTitle: `${req.code} · ${req.title}`,
      currency: req.currency || 'CNY',
      vendor: quote.vendor,
      contact: quote.contact,
      totalYuan: (quote.totalCents / 100).toFixed(2),
      leadDays: String(quote.leadDays),
      taxIncluded: quote.taxIncluded,
      paymentTerms: quote.paymentTerms,
      fileId: quote.fileId,
      fileName: quote.fileName,
      note: quote.note,
    });

  const handleCreateReqForm = async (req: AdminRequisition) => {
    const res = await attempt(
      () => procApi.reqCreateForm(req.id),
      bi(`已生成采购请购单草稿：${req.code}`, `Created requisition form for ${req.code}`),
    );
    if (res) {
      await refreshAfterMutation();
      onOpenForms?.(res.key);
    }
  };

  const monthSpendKpi = fmtCurrencyKpi(summary.monthTotalByCurrency ?? summary.byCurrency, summary.monthTotalCents, summary.currency);
  const totalSpendKpi = fmtCurrencyKpi(summary.totalByCurrency, summary.totalCents, summary.currency);

  return (
    <div className="v5-admin-section v5-proc-desk" data-testid="procurement-desk">
      {/* KPI Bar */}
      <div className="v5-admin-kpis">
        <div className="v5-stat-card">
          <span className="muted small">{bi('待比价 / 审批', 'Pending Quote / Approval')}</span>
          <b data-testid="proc-kpi-pending">{bi(`${summary.pendingCount} 单`, `${summary.pendingCount}`)}</b>
          <span className="muted small">
            {bi(`比价/草稿 ${summary.quotingCount} · 待下单 ${summary.approvedCount}`, `Draft/Quote ${summary.quotingCount} · Approved ${summary.approvedCount}`)}
          </span>
        </div>
        <div className={`v5-stat-card ${summary.orderedCount > 0 ? 'has-warn' : ''}`}>
          <span className="muted small">{bi('在途待验收', 'In Transit / Receiving')}</span>
          <b className="is-received" data-testid="proc-kpi-ordered">{bi(`${summary.orderedCount} 单`, `${summary.orderedCount}`)}</b>
          <span className="muted small">{bi('支持分批到货与自动入库', 'Supports partial receipt & auto-restock')}</span>
        </div>
        <div className="v5-stat-card">
          <span className="muted small">{bi('本月采购总额', 'Monthly Spend')}</span>
          <b className="is-modified mono" data-testid="proc-kpi-month">{monthSpendKpi.main}</b>
          {monthSpendKpi.hint && (
            <span className="muted small mono" data-testid="proc-kpi-month-ccy">{monthSpendKpi.hint}</span>
          )}
          <span className="muted small mono">
            {bi(`累计采购 ${totalSpendKpi.hint || totalSpendKpi.main}`, `Cumulative ${totalSpendKpi.hint || totalSpendKpi.main}`)}
          </span>
        </div>
        <div className="v5-stat-card">
          <span className="muted small">{bi('已完成入库', 'Received & Stocked')}</span>
          <b className="is-created" data-testid="proc-kpi-received">{bi(`${summary.receivedCount} 单`, `${summary.receivedCount}`)}</b>
          <span className="muted small">{bi(`全部请购共 ${summary.totalCount} 单`, `${summary.totalCount} total requisition(s)`)}</span>
        </div>
      </div>

      {/* Toolbar */}
      <div className="v5-admin-toolbar">
        <input
          className="input input-sm"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={bi('搜单号、标题、申请人、部门、物料或供应商…', 'Search code, title, requester, dept, item, vendor…')}
          data-testid="proc-search"
        />
        <select
          className="input input-sm"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as RequisitionStatus | '')}
          data-testid="proc-status-filter"
        >
          <option value="">{bi('全部状态', 'All Statuses')}</option>
          {ALL_STATUSES.map((st) => (
            <option key={st} value={st}>{statusLabel(st)}</option>
          ))}
        </select>
        <select
          className="input input-sm"
          value={urgencyFilter}
          onChange={(e) => setUrgencyFilter(e.target.value as RequisitionUrgency | '')}
          data-testid="proc-urgency-filter"
        >
          <option value="">{bi('全部紧急度', 'All Urgencies')}</option>
          <option value="normal">{bi('普通', 'Normal')}</option>
          <option value="urgent">{bi('加急', 'Urgent')}</option>
        </select>
        <div className="spacer" />
        <button className="btn btn-sm" onClick={() => void handleExportCsv()} data-testid="proc-csv-export">
          <Icon name="file" size={14} /> {bi('导出 CSV', 'Export CSV')}
        </button>
        <button className="btn btn-primary" onClick={openNewReq} data-testid="proc-new-btn">
          <Icon name="plus" size={14} /> {bi('新建请购单', 'New Requisition')}
        </button>
      </div>

      {/* Requisition Cards */}
      {!reqs.length ? (
        <div className="empty-state">
          <Icon name="clipboard" size={32} />
          <h3>{bi('还没有行政请购记录', 'No Requisitions Yet')}</h3>
          <p>
            {bi(
              '从低库存预警发起补货或新建部门请购，录入 2–3 家供应商报价并列比价、审批下单，到货后一键自动补货入库到物料台账。',
              'Create supply requisitions directly or from low-stock items, compare 2–3 vendor quotes side-by-side, approve & order, and auto-restock inventory on delivery.',
            )}
          </p>
          <button className="btn btn-primary" onClick={openNewReq}>
            <Icon name="plus" size={14} /> {bi('发起第一笔请购', 'Create First Requisition')}
          </button>
        </div>
      ) : (
        <div className="v5-phone-list">
          {reqs.map((req) => {
            const chosenQuote =
              (req.chosenQuoteId ? req.quotes.find((qt) => qt.id === req.chosenQuoteId) : undefined) ??
              req.quotes.find((qt) => qt.selected);
            const minTotalCents =
              req.quotes.length >= 2 ? Math.min(...req.quotes.map((qt) => qt.totalCents)) : null;
            const positiveLeads = req.quotes.map((qt) => qt.leadDays).filter((d) => d > 0);
            const minLeadDays =
              req.quotes.length >= 2 && positiveLeads.length > 0 ? Math.min(...positiveLeads) : null;

            const needDays =
              req.neededDate && (req.status === 'draft' || req.status === 'quoting' || req.status === 'approved')
                ? daysDiff(todayStr, req.neededDate)
                : null;
            const delivDays =
              req.expectedDelivery && req.status === 'ordered' ? daysDiff(todayStr, req.expectedDelivery) : null;

            const isLocked = req.status === 'received' || req.status === 'canceled';

            return (
              <div
                key={req.id}
                className={`v5-phone-card ${req.urgency === 'urgent' && !isLocked ? 'is-low' : ''}`}
                data-testid="proc-req-card"
              >
                <div className="v5-phone-head">
                  <div className="v5-phone-title">
                    <span className="pill mono">{req.code}</span>
                    <b>{req.title}</b>
                    <span className={`v5-status-pill ${statusPillClass(req.status)}`}>{statusLabel(req.status)}</span>
                    {req.urgency === 'urgent' && (
                      <span className="v5-status-pill is-warn">{bi('加急', 'Urgent')}</span>
                    )}
                    <span className="pill mono">{fmtMoney(req.totalCents, req.currency)}</span>
                  </div>

                  <div className="row gap wrap">
                    {req.status === 'draft' && (
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => void handleSubmitQuoting(req)}
                        data-testid="proc-to-quoting"
                      >
                        {bi('提交比价', 'Submit for Quotes')}
                      </button>
                    )}
                    {req.status === 'quoting' && (
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => setApproveTarget(req)}
                        data-testid="proc-to-approve"
                      >
                        <Icon name="check" size={13} /> {bi('审批通过', 'Approve')}
                      </button>
                    )}
                    {req.status === 'approved' && (
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => setOrderTarget(req)}
                        data-testid="proc-to-order"
                      >
                        {bi('标记已下单', 'Mark Ordered')}
                      </button>
                    )}
                    {req.status === 'ordered' && (
                      <>
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => setReceiveTarget(req)}
                          data-testid="proc-to-receive"
                        >
                          <Icon name="box" size={13} /> {bi('确认到货并自动入库', 'Receive & Auto-Restock')}
                        </button>
                        <button className="btn btn-sm" onClick={() => setOrderTarget(req)}>
                          {bi('改预计到货', 'Edit ETA')}
                        </button>
                      </>
                    )}
                    {req.status === 'received' && (
                      <span className="v5-status-pill log-restock">{bi('已自动入库', 'Auto-Stocked')}</span>
                    )}
                    {req.status === 'canceled' && (
                      <button
                        className="btn btn-sm"
                        onClick={async () => {
                          const res = await attempt(
                            () => procApi.reqSetStatus(req.id, 'draft'),
                            bi('已恢复为草稿', 'Restored to draft'),
                          );
                          if (res) await refreshAfterMutation();
                        }}
                      >
                        {bi('恢复草稿', 'Reopen')}
                      </button>
                    )}
                    {onOpenForms && (
                      <button
                        className="btn btn-sm"
                        onClick={() => void handleCreateReqForm(req)}
                        data-testid="proc-create-form"
                      >
                        <Icon name="word" size={13} /> {bi('生成请购单', 'Create Form')}
                      </button>
                    )}
                    {!isLocked && (
                      <button className="btn btn-sm" onClick={() => setEditReq(draftFromExisting(req))} data-testid="proc-edit-btn">
                        {bi('编辑', 'Edit')}
                      </button>
                    )}
                    {req.status !== 'received' && req.status !== 'canceled' && (
                      <button className="btn btn-sm" onClick={() => void handleCancelReq(req)}>
                        {bi('取消', 'Cancel')}
                      </button>
                    )}
                    {(req.status === 'draft' || req.status === 'canceled' || req.status === 'received') && (
                      <button className="btn btn-sm" onClick={() => void handleDeleteReq(req)} data-testid="proc-delete-btn">
                        {bi('删除', 'Delete')}
                      </button>
                    )}
                  </div>
                </div>

                {/* Meta Row */}
                <div className="v5-phone-meta">
                  {req.requester && (
                    <span>
                      {bi('申请人：', 'Requester: ')}
                      <b>{req.requester}</b>
                    </span>
                  )}
                  {req.department && (
                    <span>
                      {bi('部门：', 'Dept: ')}
                      <b>{req.department}</b>
                    </span>
                  )}
                  {req.neededDate && (
                    <span>
                      {bi('需用日期：', 'Needed: ')}
                      <b className="mono">{req.neededDate}</b>
                      {needDays !== null && needDays <= 3 && (
                        <span className="v5-status-pill is-warn" style={{ marginLeft: 4 }}>
                          {needDays < 0
                            ? bi(`已逾期 ${-needDays} 天`, `${-needDays}d overdue`)
                            : needDays === 0
                              ? bi('今日需用', 'Due today')
                              : bi(`${needDays} 天内`, `In ${needDays}d`)}
                        </span>
                      )}
                    </span>
                  )}
                  {chosenQuote && (
                    <span>
                      {bi('中标供应商：', 'Selected Vendor: ')}
                      <b>{chosenQuote.vendor}</b>
                    </span>
                  )}
                  {req.approver && (
                    <span>
                      {bi('审批人：', 'Approver: ')}
                      <b>{req.approver}</b>
                    </span>
                  )}
                  {req.orderedDate && (
                    <span>
                      {bi('下单日：', 'Ordered: ')}
                      <b className="mono">{req.orderedDate}</b>
                    </span>
                  )}
                  {req.expectedDelivery && (
                    <span>
                      {bi('预计到货：', 'ETA: ')}
                      <b className="mono">{req.expectedDelivery}</b>
                      {delivDays !== null && delivDays <= 3 && (
                        <span className="v5-status-pill is-warn" style={{ marginLeft: 4 }}>
                          {delivDays < 0
                            ? bi(`超期 ${-delivDays} 天`, `${-delivDays}d late`)
                            : delivDays === 0
                              ? bi('今日到货', 'Due today')
                              : bi(`${delivDays} 天后`, `In ${delivDays}d`)}
                        </span>
                      )}
                    </span>
                  )}
                  {req.receivedDate && (
                    <span>
                      {bi('验收入库：', 'Received: ')}
                      <b className="mono">{req.receivedDate}</b>
                      {req.receiver ? ` (${req.receiver})` : ''}
                    </span>
                  )}
                  {req.fileId && (
                    <button className="link small" onClick={() => onSelectFile(req.fileId!)}>
                      {bi('附件：', 'File: ')}{req.fileName}
                    </button>
                  )}
                </div>
                {req.note && <div className="muted small">{req.note}</div>}

                {/* Requisition Line Items */}
                {req.items.length > 0 && (
                  <div className="v5-social-nested">
                    <div className="v5-social-nested-head">
                      <span className="small muted">
                        {bi(`请购明细（${req.items.length} 项）`, `Line Items (${req.items.length})`)}
                      </span>
                    </div>
                    <table className="table v5-admin-log-table">
                      <thead>
                        <tr>
                          <th>{bi('物品名称', 'Item')}</th>
                          <th>{bi('规格型号', 'Spec')}</th>
                          <th>{bi('分类', 'Category')}</th>
                          <th>{bi('请购数量', 'Qty')}</th>
                          <th>{bi('预估单价', 'Est. Unit')}</th>
                          <th>{bi('入库目标', 'Stock Target')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {req.items.map((it) => (
                          <tr key={it.id}>
                            <td><b>{it.name}</b></td>
                            <td className="small muted">{it.spec || '—'}</td>
                            <td><span className="pill">{it.category}</span></td>
                            <td className="mono">
                              {it.qty} {it.unit}
                              {(req.status === 'received' || it.receivedQty > 0) && (
                                <span className="muted small"> ({bi(`实收 ${it.receivedQty}/${it.qty}`, `rcvd ${it.receivedQty}/${it.qty}`)})</span>
                              )}
                            </td>
                            <td className="mono small">
                              {it.estUnitCents > 0 ? fmtMoney(it.estUnitCents, req.currency) : <span className="muted">—</span>}
                            </td>
                            <td className="small">
                              {it.adminItemId ? (
                                <span className="v5-status-pill st-active">{bi('关联现有物料补货', 'Restock Existing')}</span>
                              ) : (
                                <span className="v5-status-pill mode-reusable">{bi('验收自动建档', 'Auto-Create Item')}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Side-by-side Vendor Quote Comparison */}
                <div className="v5-social-nested">
                  <div className="v5-social-nested-head">
                    <span className="small muted">
                      {bi(`供应商比价表（${req.quotes.length} 家报价）`, `Vendor Quote Comparison (${req.quotes.length} quote(s))`)}
                    </span>
                    {!isLocked && (
                      <button
                        className="btn btn-xs btn-primary"
                        onClick={() => openNewQuote(req)}
                        data-testid="proc-add-quote"
                      >
                        <Icon name="plus" size={12} /> {bi('添加报价', 'Add Quote')}
                      </button>
                    )}
                  </div>
                  {!req.quotes.length ? (
                    <div className="muted small">
                      {bi(
                        '暂无供应商报价，点击右上角「+ 添加报价」录入 2–3 家供应商方案以自动标出最低价和最快交期。',
                        'No vendor quotes yet. Click "+ Add Quote" to compare 2–3 vendors with automatic lowest-price and fastest-lead badges.',
                      )}
                    </div>
                  ) : (
                    <table className="table v5-admin-log-table" data-testid="proc-quote-table">
                      <thead>
                        <tr>
                          <th>{bi('供应商 / 联系人', 'Vendor / Contact')}</th>
                          <th>{bi('报价总额', 'Total Price')}</th>
                          <th>{bi('交期', 'Lead Time')}</th>
                          <th>{bi('税票 / 账期', 'Tax / Terms')}</th>
                          <th>{bi('报价单', 'Attachment')}</th>
                          <th>{bi('备注', 'Note')}</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {req.quotes.map((qt) => {
                          const isLowest = minTotalCents !== null && qt.totalCents === minTotalCents;
                          const isFastest = minLeadDays !== null && qt.leadDays > 0 && qt.leadDays === minLeadDays;
                          const isSelected = qt.selected || req.chosenQuoteId === qt.id;
                          return (
                            <tr
                              key={qt.id}
                              className={isSelected ? 'v5-proc-quote-win' : ''}
                              data-testid="proc-quote-row"
                            >
                              <td>
                                <div className="row gap center wrap">
                                  <b>{qt.vendor}</b>
                                  {isSelected && (
                                    <span className="v5-status-pill st-active" data-testid="proc-quote-selected-badge">
                                      {bi('已选定', 'Selected')}
                                    </span>
                                  )}
                                </div>
                                {qt.contact && <div className="muted small">{qt.contact}</div>}
                              </td>
                              <td className="mono">
                                <div className="row gap center wrap">
                                  <b>{fmtMoney(qt.totalCents, req.currency)}</b>
                                  {isLowest && (
                                    <span className="v5-status-pill st-active" data-testid="proc-badge-lowest">
                                      {bi('最低价', 'Lowest Price')}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="mono small">
                                <div className="row gap center wrap">
                                  <span>{qt.leadDays > 0 ? bi(`${qt.leadDays} 天`, `${qt.leadDays}d`) : '—'}</span>
                                  {isFastest && (
                                    <span className="v5-status-pill mode-reusable" data-testid="proc-badge-fastest">
                                      {bi('最快交期', 'Fastest Lead')}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="small">
                                <span className="pill">{qt.taxIncluded ? bi('含税', 'Tax Incl.') : bi('未税', 'Excl. Tax')}</span>
                                {qt.paymentTerms && <span className="muted" style={{ marginLeft: 6 }}>{qt.paymentTerms}</span>}
                              </td>
                              <td className="small">
                                {qt.fileId ? (
                                  <button className="link small" onClick={() => onSelectFile(qt.fileId!)}>
                                    {qt.fileName}
                                  </button>
                                ) : qt.fileName ? (
                                  <span className="muted">{qt.fileName}</span>
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                              <td className="small muted">{qt.note || '—'}</td>
                              <td>
                                <div className="row gap wrap">
                                  {!isLocked && !isSelected && (
                                    <button
                                      className="btn btn-xs btn-primary"
                                      onClick={() => void handleSelectQuote(req, qt)}
                                      data-testid="proc-select-quote"
                                    >
                                      {bi('选定该报价', 'Select Quote')}
                                    </button>
                                  )}
                                  {!isLocked && (
                                    <button className="btn btn-xs" onClick={() => openEditQuote(req, qt)}>
                                      {bi('编辑', 'Edit')}
                                    </button>
                                  )}
                                  {!isLocked && (
                                    <button className="btn btn-xs" onClick={() => void handleDeleteQuote(qt)}>
                                      {bi('删除', 'Delete')}
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modals */}
      {editReq && (
        <RequisitionModal
          initial={editReq}
          adminItems={adminItems}
          hrEmployees={hrEmployees}
          onClose={() => setEditReq(null)}
          onSaved={refreshAfterMutation}
        />
      )}
      {editQuote && (
        <QuoteModal
          initial={editQuote}
          onClose={() => setEditQuote(null)}
          onSaved={refreshAfterMutation}
        />
      )}
      {approveTarget && (
        <ApproveModal
          req={approveTarget}
          hrEmployees={hrEmployees}
          onClose={() => setApproveTarget(null)}
          onSaved={refreshAfterMutation}
        />
      )}
      {orderTarget && (
        <OrderModal
          req={orderTarget}
          onClose={() => setOrderTarget(null)}
          onSaved={refreshAfterMutation}
        />
      )}
      {receiveTarget && (
        <ReceiveModal
          req={receiveTarget}
          hrEmployees={hrEmployees}
          onClose={() => setReceiveTarget(null)}
          onSaved={refreshAfterMutation}
        />
      )}
    </div>
  );
}

