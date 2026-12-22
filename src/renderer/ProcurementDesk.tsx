import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ADMIN_ITEM_CATEGORIES,
  api,
  today,
  type AdminItem,
  type AdminItemMode,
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
  RequisitionItemInput,
  RequisitionQuote,
  RequisitionQuoteInput,
  RequisitionStatus,
  RequisitionStatusOpts,
  RequisitionUrgency,
} from '../core/procurement';
import { FilePickerField } from './AdminModals';
import { useLocale } from './i18n';
import { attempt, confirmDialog, Icon, Modal, toast } from './ui';

type ProcurementApi = typeof api & {
  reqList: (filter?: RequisitionFilter) => Promise<AdminRequisition[]>;
  reqSave: (input: RequisitionInput) => Promise<AdminRequisition>;
  reqDelete: (id: number) => Promise<void>;
  reqSaveQuote: (input: RequisitionQuoteInput) => Promise<RequisitionQuote>;
  reqDeleteQuote: (id: number) => Promise<void>;
  reqSelectQuote: (reqId: number, quoteId: number) => Promise<AdminRequisition>;
  reqSetStatus: (reqId: number, status: RequisitionStatus, opts?: RequisitionStatusOpts) => Promise<AdminRequisition>;
  reqReceive: (reqId: number, opts: ReceiveRequisitionOpts) => Promise<ReceiveRequisitionResult>;
  reqSummary: () => Promise<ProcurementSummary>;
  reqSaveCsv: (filter?: RequisitionFilter) => Promise<{ file: string; rows: number } | null>;
  reqCreateForm: (id: number) => Promise<ArchiveEntry>;
};

const procApi = api as ProcurementApi;

const ALL_STATUSES: readonly RequisitionStatus[] = ['draft', 'quoting', 'approved', 'ordered', 'received', 'canceled'];
const REUSABLE_CATS = new Set(['工作手机', '拍摄器材', '办公设备', '证件印章']);

const EMPTY_SUMMARY: ProcurementSummary = {
  pendingCount: 0,
  quotingCount: 0,
  approvedCount: 0,
  orderedCount: 0,
  receivedCount: 0,
  monthTotalCents: 0,
  totalCents: 0,
  currency: 'CNY',
  byCurrency: {},
  monthTotalByCurrency: {},
  totalByCurrency: {},
  totalCount: 0,
};

function currencySym(currency: string): string {
  const c = (currency || 'CNY').toUpperCase();
  if (c === 'CNY' || c === 'RMB') return '¥';
  if (c === 'USD') return '$';
  if (c === 'EUR') return '€';
  if (c === 'GBP') return '£';
  return `${c} `;
}

function fmtMoney(cents: number, currency = 'CNY'): string {
  const n = Number.isFinite(cents) ? cents : 0;
  return `${currencySym(currency)}${(n / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtCurrencyKpi(byCur: Record<string, number> | undefined, fallbackCents: number, fallbackCur = 'CNY'): { main: string; hint: string } {
  const entries = Object.entries(byCur ?? {})
    .filter(([, v]) => v > 0)
    .sort(([a], [b]) => (a === 'CNY' ? -1 : b === 'CNY' ? 1 : a.localeCompare(b)));
  if (entries.length === 0) return { main: fmtMoney(fallbackCents, fallbackCur), hint: '' };
  if (entries.length === 1) return { main: fmtMoney(entries[0][1], entries[0][0]), hint: '' };
  return {
    main: fmtMoney(entries[0][1], entries[0][0]),
    hint: entries.map(([c, v]) => fmtMoney(v, c)).join(' + '),
  };
}

function parseYuanToCents(raw: string): number {
  const n = Number.parseFloat(String(raw ?? '').replace(/,/g, '').trim());
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

function parseUnitPriceHintCents(raw: string): number {
  const m = /(\d+(?:\.\d{1,2})?)/.exec(String(raw ?? ''));
  if (!m) return 0;
  return parseYuanToCents(m[1]);
}

function addDaysYmd(base: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base) || !Number.isFinite(days)) return '';
  const ts = Date.parse(`${base}T00:00:00Z`) + Math.max(0, Math.floor(days)) * 86400000;
  if (Number.isNaN(ts)) return '';
  const d = new Date(ts);
  const p = (v: number) => String(v).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

function daysDiff(base: string, target: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base) || !/^\d{4}-\d{2}-\d{2}$/.test(target)) return null;
  const a = Date.parse(`${base}T00:00:00Z`);
  const b = Date.parse(`${target}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}

function statusPillClass(st: RequisitionStatus): string {
  if (st === 'received') return 'st-active';
  if (st === 'ordered') return 'is-warn';
  if (st === 'approved') return 'st-warming';
  if (st === 'quoting') return 'mode-reusable';
  if (st === 'canceled') return 'st-canceled';
  return '';
}

interface DraftItemRow {
  key: string;
  adminItemId: number | null;
  name: string;
  spec: string;
  category: string;
  unit: string;
  qty: string;
  estUnitYuan: string;
}

interface ReqDraft {
  id?: number;
  code?: string;
  title: string;
  requester: string;
  department: string;
  urgency: RequisitionUrgency;
  neededDate: string;
  currency: string;
  fileId: number | null;
  fileName: string;
  note: string;
  items: DraftItemRow[];
}

interface QuoteDraft {
  id?: number;
  reqId: number;
  reqTitle: string;
  currency: string;
  vendor: string;
  contact: string;
  totalYuan: string;
  leadDays: string;
  taxIncluded: boolean;
  paymentTerms: string;
  fileId: number | null;
  fileName: string;
  note: string;
}

let draftRowSeq = 1;
const nextRowKey = () => `row-${draftRowSeq++}`;

function makeBlankRow(): DraftItemRow {
  return {
    key: nextRowKey(),
    adminItemId: null,
    name: '',
    spec: '',
    category: '办公耗材',
    unit: '件',
    qty: '1',
    estUnitYuan: '',
  };
}

function draftFromPrefill(item: AdminItem, isEn: boolean): ReqDraft {
  const targetQty = item.minStock > 0 ? Math.max(1, item.minStock * 2 - item.availableQty) : 10;
  const estCents = parseUnitPriceHintCents(item.unitPrice);
  return {
    title: isEn ? `Restock: ${item.name}` : `补货请购：${item.name}`,
    requester: item.custodian || '',
    department: '',
    urgency: item.lowStock ? 'urgent' : 'normal',
    neededDate: '',
    currency: 'CNY',
    fileId: null,
    fileName: '',
    note: item.supplier ? (isEn ? `Previous vendor: ${item.supplier}` : `历史供应商：${item.supplier}`) : '',
    items: [
      {
        key: nextRowKey(),
        adminItemId: item.id,
        name: item.name,
        spec: item.spec,
        category: item.category || '办公耗材',
        unit: item.unit || '件',
        qty: String(targetQty),
        estUnitYuan: estCents > 0 ? (estCents / 100).toFixed(2) : '',
      },
    ],
  };
}

function draftFromExisting(req: AdminRequisition): ReqDraft {
  return {
    id: req.id,
    code: req.code,
    title: req.title,
    requester: req.requester,
    department: req.department,
    urgency: req.urgency,
    neededDate: req.neededDate,
    currency: req.currency || 'CNY',
    fileId: req.fileId,
    fileName: req.fileName,
    note: req.note,
    items: req.items.length
      ? req.items.map((it) => ({
          key: nextRowKey(),
          adminItemId: it.adminItemId,
          name: it.name,
          spec: it.spec,
          category: it.category || '办公耗材',
          unit: it.unit || '件',
          qty: String(it.qty),
          estUnitYuan: it.estUnitCents > 0 ? (it.estUnitCents / 100).toFixed(2) : '',
        }))
      : [makeBlankRow()],
  };
}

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

function RequisitionModal({
  initial,
  adminItems,
  hrEmployees,
  onClose,
  onSaved,
}: {
  initial: ReqDraft;
  adminItems: AdminItem[];
  hrEmployees: HrEmployee[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [draft, setDraft] = useState<ReqDraft>(initial);
  const [pickSupplyId, setPickSupplyId] = useState('');

  const estTotalCents = useMemo(
    () =>
      draft.items.reduce((sum, r) => {
        const qty = Math.max(0, Math.floor(Number(r.qty) || 0));
        const unitCents = parseYuanToCents(r.estUnitYuan);
        return sum + qty * unitCents;
      }, 0),
    [draft.items],
  );

  const updateRow = (key: string, patch: Partial<DraftItemRow>) => {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.map((r) => (r.key === key ? { ...r, ...patch } : r)),
    }));
  };

  const removeRow = (key: string) => {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.length > 1 ? prev.items.filter((r) => r.key !== key) : prev.items,
    }));
  };

  const addExistingSupply = () => {
    const id = Number(pickSupplyId);
    if (!id) return;
    const found = adminItems.find((x) => x.id === id);
    if (!found) return;
    const est = parseUnitPriceHintCents(found.unitPrice);
    const defaultQty = found.minStock > 0 ? Math.max(1, found.minStock * 2 - found.availableQty) : 10;
    const nextRow: DraftItemRow = {
      key: nextRowKey(),
      adminItemId: found.id,
      name: found.name,
      spec: found.spec,
      category: found.category || '办公耗材',
      unit: found.unit || '件',
      qty: String(defaultQty),
      estUnitYuan: est > 0 ? (est / 100).toFixed(2) : '',
    };
    setDraft((prev) => {
      const onlyBlank = prev.items.length === 1 && !prev.items[0].name.trim();
      return {
        ...prev,
        title: prev.title.trim() ? prev.title : bi(`补货请购：${found.name}`, `Restock: ${found.name}`),
        items: onlyBlank ? [nextRow] : [...prev.items, nextRow],
      };
    });
    setPickSupplyId('');
  };

  const save = async () => {
    const validRows = draft.items.filter((r) => r.name.trim());
    if (!validRows.length) {
      toast(bi('请至少填写一项请购物料明细', 'Add at least one line item'), 'error');
      return;
    }
    const items: RequisitionItemInput[] = validRows.map((r) => ({
      adminItemId: r.adminItemId,
      name: r.name.trim(),
      spec: r.spec.trim(),
      category: r.category || '办公耗材',
      unit: r.unit.trim() || '件',
      qty: Math.max(1, Math.floor(Number(r.qty) || 1)),
      estUnitCents: parseYuanToCents(r.estUnitYuan),
    }));
    const res = await attempt(
      () =>
        procApi.reqSave({
          id: draft.id,
          code: draft.code,
          title: draft.title,
          requester: draft.requester,
          department: draft.department,
          urgency: draft.urgency,
          neededDate: draft.neededDate,
          currency: draft.currency,
          fileId: draft.fileId,
          note: draft.note,
          items,
        }),
      bi('已保存请购单', 'Requisition saved'),
    );
    if (res) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={
        <>
          <Icon name="clipboard" />{' '}
          {draft.id ? bi(`编辑请购单 ${draft.code ?? ''}`, `Edit Requisition ${draft.code ?? ''}`) : bi('新建行政请购单', 'New Requisition')}
        </>
      }
      onClose={onClose}
      width={760}
      footer={
        <>
          <span className="muted small" style={{ marginRight: 'auto' }}>
            {bi('明细预估总额：', 'Estimated Total: ')}
            <b className="mono">{fmtMoney(estTotalCents, draft.currency)}</b>
          </span>
          <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" onClick={() => void save()} data-testid="proc-req-save">
            {bi('保存请购单', 'Save Requisition')}
          </button>
        </>
      }
    >
      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('请购标题 *', 'Title *')}</span>
          <input
            className="input"
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            placeholder={bi('如 Q4 办公耗材补货 / 广交会宣传折页印刷', 'e.g. Q4 Office Supplies Restock')}
            autoFocus
            data-testid="proc-title-input"
          />
        </label>
        <label className="form-row" style={{ width: 130 }}>
          <span>{bi('紧急程度', 'Urgency')}</span>
          <select
            className="input"
            value={draft.urgency}
            onChange={(e) => setDraft({ ...draft, urgency: e.target.value as RequisitionUrgency })}
          >
            <option value="normal">{bi('普通', 'Normal')}</option>
            <option value="urgent">{bi('加急', 'Urgent')}</option>
          </select>
        </label>
        <label className="form-row" style={{ width: 110 }}>
          <span>{bi('币种', 'Currency')}</span>
          <select
            className="input"
            value={draft.currency}
            onChange={(e) => setDraft({ ...draft, currency: e.target.value })}
          >
            <option value="CNY">CNY (¥)</option>
            <option value="USD">USD ($)</option>
            <option value="EUR">EUR (€)</option>
          </select>
        </label>
      </div>

      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('申请人', 'Requester')}</span>
          <input
            className="input"
            list="proc-hr-employees"
            value={draft.requester}
            onChange={(e) => {
              const val = e.target.value;
              const match = hrEmployees.find((emp) => emp.name === val.trim());
              setDraft({
                ...draft,
                requester: val,
                department: match?.department || draft.department,
              });
            }}
            placeholder={bi('姓名（支持花名册联想）', 'Name (HR autocomplete)')}
            data-testid="proc-requester-input"
          />
          <datalist id="proc-hr-employees">
            {hrEmployees.map((emp) => (
              <option key={emp.id} value={emp.name}>
                {[emp.empCode, emp.department].filter(Boolean).join(' · ')}
              </option>
            ))}
          </datalist>
        </label>
        <label className="form-row grow">
          <span>{bi('申请部门', 'Department')}</span>
          <input
            className="input"
            value={draft.department}
            onChange={(e) => setDraft({ ...draft, department: e.target.value })}
            placeholder={bi('如 行政部 / 市场部', 'e.g. Admin / Marketing')}
            data-testid="proc-dept-input"
          />
        </label>
        <label className="form-row grow">
          <span>{bi('最晚需用日期（同步提醒）', 'Needed By (Reminder)')}</span>
          <input
            className="input"
            type="date"
            value={draft.neededDate}
            onChange={(e) => setDraft({ ...draft, neededDate: e.target.value })}
            data-testid="proc-needed-input"
          />
        </label>
      </div>

      {/* Line items editor */}
      <div className="v5-social-nested" style={{ marginTop: 8, marginBottom: 8 }}>
        <div className="v5-social-nested-head wrap gap">
          <b className="small">{bi('请购物料明细', 'Requisition Line Items')}</b>
          <div className="row gap center wrap">
            <select
              className="input input-sm"
              value={pickSupplyId}
              onChange={(e) => setPickSupplyId(e.target.value)}
              style={{ maxWidth: 220 }}
            >
              <option value="">{bi('从现有物料台账导入…', 'Import from Supplies…')}</option>
              {adminItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} ({it.availableQty}/{it.totalQty}{it.unit}{it.lowStock ? ' · 预警' : ''})
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-xs" disabled={!pickSupplyId} onClick={addExistingSupply}>
              {bi('加入明细', 'Import')}
            </button>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              onClick={() => setDraft((prev) => ({ ...prev, items: [...prev.items, makeBlankRow()] }))}
            >
              <Icon name="plus" size={11} /> {bi('新增一行', 'Add Row')}
            </button>
          </div>
        </div>

        <div className="v5-proc-items-list">
          {draft.items.map((row) => (
            <div key={row.key} className="v5-proc-item-row row gap center wrap" style={{ marginBottom: 6 }}>
              <input
                className="input input-sm grow"
                style={{ minWidth: 140 }}
                value={row.name}
                onChange={(e) => updateRow(row.key, { name: e.target.value })}
                placeholder={bi('物品名称 *', 'Item name *')}
              />
              <input
                className="input input-sm"
                style={{ width: 110 }}
                value={row.spec}
                onChange={(e) => updateRow(row.key, { spec: e.target.value })}
                placeholder={bi('规格', 'Spec')}
              />
              <select
                className="input input-sm"
                style={{ width: 105 }}
                value={row.category}
                onChange={(e) => updateRow(row.key, { category: e.target.value })}
              >
                {ADMIN_ITEM_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <input
                className="input input-sm mono"
                style={{ width: 64 }}
                type="number"
                min={1}
                value={row.qty}
                onChange={(e) => updateRow(row.key, { qty: e.target.value })}
                placeholder={bi('数量', 'Qty')}
              />
              <input
                className="input input-sm"
                style={{ width: 54 }}
                value={row.unit}
                onChange={(e) => updateRow(row.key, { unit: e.target.value })}
                placeholder={bi('单位', 'Unit')}
              />
              <input
                className="input input-sm mono"
                style={{ width: 88 }}
                type="number"
                min={0}
                step="0.01"
                value={row.estUnitYuan}
                onChange={(e) => updateRow(row.key, { estUnitYuan: e.target.value })}
                placeholder={bi('估价/元', 'Est. Price')}
              />
              {row.adminItemId ? (
                <span className="pill" title={bi('验收时自动补货到此物料', 'Will restock linked item')}>
                  {bi('补货', 'Linked')}
                </span>
              ) : (
                <span className="pill" title={bi('验收时自动新建物料台账', 'Will create new item')}>
                  {bi('新建', 'New')}
                </span>
              )}
              <button
                type="button"
                className="btn btn-xs"
                disabled={draft.items.length <= 1}
                onClick={() => removeRow(row.key)}
                title={bi('删除此行', 'Remove row')}
              >
                <Icon name="x" size={11} />
              </button>
            </div>
          ))}
        </div>
      </div>

      <FilePickerField
        label={bi('关联请购附件（可选，如需求说明 / 签字请购单）', 'Attachment (Optional)')}
        fileId={draft.fileId}
        fileName={draft.fileName}
        onPick={(f) => setDraft({ ...draft, fileId: f.id, fileName: f.name })}
        placeholder={bi('搜索 Vektor 内关联文件…', 'Search indexed files…')}
      />
      <label className="form-row">
        <span>{bi('备注', 'Notes')}</span>
        <input
          className="input"
          value={draft.note}
          onChange={(e) => setDraft({ ...draft, note: e.target.value })}
          placeholder={bi('用途说明、品牌偏好、交货要求…', 'Purpose, preferred brand, delivery notes…')}
        />
      </label>
    </Modal>
  );
}

function QuoteModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: QuoteDraft;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [q, setQ] = useState<QuoteDraft>(initial);

  const save = async () => {
    const totalCents = parseYuanToCents(q.totalYuan);
    const res = await attempt(
      () =>
        procApi.reqSaveQuote({
          id: q.id,
          reqId: q.reqId,
          vendor: q.vendor,
          contact: q.contact,
          totalCents,
          leadDays: Math.max(0, Math.floor(Number(q.leadDays) || 0)),
          taxIncluded: q.taxIncluded,
          paymentTerms: q.paymentTerms,
          fileId: q.fileId,
          note: q.note,
        }),
      bi('已保存供应商报价', 'Vendor quote saved'),
    );
    if (res) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={
        <>
          <Icon name="layers" /> {q.id ? bi('编辑供应商报价', 'Edit Vendor Quote') : bi('添加供应商报价', 'Add Vendor Quote')} · {q.reqTitle}
        </>
      }
      onClose={onClose}
      width={560}
      footer={
        <>
          <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" onClick={() => void save()} data-testid="proc-quote-save">
            {bi('保存报价', 'Save Quote')}
          </button>
        </>
      }
    >
      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('供应商名称 *', 'Vendor Name *')}</span>
          <input
            className="input"
            value={q.vendor}
            onChange={(e) => setQ({ ...q, vendor: e.target.value })}
            placeholder={bi('如 京东企业购 / 得力直供 / 顺达印务', 'e.g. Acme Supply Co.')}
            autoFocus
            data-testid="proc-quote-vendor"
          />
        </label>
        <label className="form-row grow">
          <span>{bi('联系人 / 电话', 'Contact')}</span>
          <input
            className="input"
            value={q.contact}
            onChange={(e) => setQ({ ...q, contact: e.target.value })}
            placeholder={bi('如 王经理 138...', 'Contact name / phone')}
          />
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow">
          <span>{bi(`报价总额 (${q.currency}) *`, `Total Price (${q.currency}) *`)}</span>
          <input
            className="input mono"
            type="number"
            min={0}
            step="0.01"
            value={q.totalYuan}
            onChange={(e) => setQ({ ...q, totalYuan: e.target.value })}
            placeholder="0.00"
            data-testid="proc-quote-total"
          />
        </label>
        <label className="form-row" style={{ width: 140 }}>
          <span>{bi('预计交期（天）', 'Lead Time (Days)')}</span>
          <input
            className="input mono"
            type="number"
            min={0}
            value={q.leadDays}
            onChange={(e) => setQ({ ...q, leadDays: e.target.value })}
            data-testid="proc-quote-lead"
          />
        </label>
        <label className="form-row" style={{ width: 120, justifyContent: 'flex-end' }}>
          <span className="checkbox small" style={{ marginTop: 18 }}>
            <input
              type="checkbox"
              checked={q.taxIncluded}
              onChange={(e) => setQ({ ...q, taxIncluded: e.target.checked })}
            />
            {bi('报价含税', 'Tax Included')}
          </span>
        </label>
      </div>
      <label className="form-row">
        <span>{bi('付款条件 / 账期', 'Payment Terms')}</span>
        <input
          className="input"
          value={q.paymentTerms}
          onChange={(e) => setQ({ ...q, paymentTerms: e.target.value })}
          placeholder={bi('如 普票对公月结 / 预付30%尾款货到付清', 'e.g. Net 30 / 30% deposit')}
        />
      </label>
      <FilePickerField
        label={bi('关联供应商报价单 PDF / 图片（可选）', 'Quote Attachment (Optional)')}
        fileId={q.fileId}
        fileName={q.fileName}
        onPick={(f) => setQ({ ...q, fileId: f.id, fileName: f.name })}
        placeholder={bi('搜索 Vektor 内报价单文件…', 'Search quote files…')}
      />
      <label className="form-row">
        <span>{bi('备注', 'Note')}</span>
        <input
          className="input"
          value={q.note}
          onChange={(e) => setQ({ ...q, note: e.target.value })}
          placeholder={bi('质保条款、运费说明、赠品或折扣条件…', 'Shipping, warranty, discount terms…')}
        />
      </label>
    </Modal>
  );
}

function ApproveModal({
  req,
  hrEmployees,
  onClose,
  onSaved,
}: {
  req: AdminRequisition;
  hrEmployees: HrEmployee[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [approver, setApprover] = useState(req.approver || '');
  const chosen = (req.chosenQuoteId ? req.quotes.find((q) => q.id === req.chosenQuoteId) : undefined) ?? req.quotes.find((q) => q.selected);

  const confirm = async () => {
    if (!approver.trim()) {
      toast(bi('请填写审批人姓名', 'Please enter approver name'), 'error');
      return;
    }
    const res = await attempt(
      () => procApi.reqSetStatus(req.id, 'approved', { approver: approver.trim() }),
      bi(`已审批通过：${req.code}`, `Approved: ${req.code}`),
    );
    if (res) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={<><Icon name="check" /> {bi('审批通过请购单', 'Approve Requisition')} · {req.code}</>}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" onClick={() => void confirm()} data-testid="proc-approve-confirm">
            {bi('确认审批通过', 'Approve')}
          </button>
        </>
      }
    >
      {!chosen && req.quotes.length > 0 && (
        <div className="notice warn" style={{ marginBottom: 10 }}>
          {bi('提示：当前尚未选定中标报价，你仍可先审批，或在比价表中点击「选定该报价」。', 'Note: No quote selected yet. You can still approve now or pick a winning quote first.')}
        </div>
      )}
      {chosen && (
        <div className="notice" style={{ marginBottom: 10 }}>
          {bi(`选定供应商：${chosen.vendor} · 金额 ${fmtMoney(chosen.totalCents, req.currency)}`, `Selected Vendor: ${chosen.vendor} · Total ${fmtMoney(chosen.totalCents, req.currency)}`)}
        </div>
      )}
      <label className="form-row">
        <span>{bi('审批人 *', 'Approver *')}</span>
        <input
          className="input"
          list="proc-approve-hr-employees"
          value={approver}
          onChange={(e) => setApprover(e.target.value)}
          placeholder={bi('输入批准人姓名', 'Approver name')}
          autoFocus
          data-testid="proc-approver-input"
        />
        <datalist id="proc-approve-hr-employees">
          {hrEmployees.map((emp) => (
            <option key={emp.id} value={emp.name}>
              {[emp.empCode, emp.department].filter(Boolean).join(' · ')}
            </option>
          ))}
        </datalist>
      </label>
    </Modal>
  );
}

function OrderModal({
  req,
  onClose,
  onSaved,
}: {
  req: AdminRequisition;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const chosen = (req.chosenQuoteId ? req.quotes.find((q) => q.id === req.chosenQuoteId) : undefined) ?? req.quotes.find((q) => q.selected);
  const initialOrdered = req.orderedDate || today();
  const defaultEta = req.expectedDelivery || (chosen && chosen.leadDays > 0 ? addDaysYmd(initialOrdered, chosen.leadDays) : '');

  const [orderedDate, setOrderedDate] = useState(initialOrdered);
  const [expectedDelivery, setExpectedDelivery] = useState(defaultEta);

  const confirm = async () => {
    const res = await attempt(
      () => procApi.reqSetStatus(req.id, 'ordered', { orderedDate, expectedDelivery }),
      bi(`已标记下单：${req.code}`, `Marked ordered: ${req.code}`),
    );
    if (res) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={<><Icon name="clock" /> {bi('标记已下单 & 预计到货', 'Mark Ordered & Delivery ETA')} · {req.code}</>}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" onClick={() => void confirm()} data-testid="proc-order-confirm">
            {bi('确认已下单', 'Confirm Ordered')}
          </button>
        </>
      }
    >
      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('下单日期', 'Order Date')}</span>
          <input
            className="input"
            type="date"
            value={orderedDate}
            onChange={(e) => setOrderedDate(e.target.value)}
            data-testid="proc-ordered-date"
          />
        </label>
        <label className="form-row grow">
          <span>{bi('预计到货日期（自动推送提醒）', 'Expected Delivery (Reminder)')}</span>
          <input
            className="input"
            type="date"
            value={expectedDelivery}
            onChange={(e) => setExpectedDelivery(e.target.value)}
            data-testid="proc-eta-date"
          />
        </label>
      </div>
      {chosen && (
        <div className="muted small" style={{ marginTop: 6 }}>
          {bi(
            `当前中标：${chosen.vendor}（交期 ${chosen.leadDays || '未填'} 天，金额 ${fmtMoney(chosen.totalCents, req.currency)}）`,
            `Vendor: ${chosen.vendor} (${chosen.leadDays || '—'}d lead, ${fmtMoney(chosen.totalCents, req.currency)})`,
          )}
        </div>
      )}
    </Modal>
  );
}

function ReceiveModal({
  req,
  hrEmployees,
  onClose,
  onSaved,
}: {
  req: AdminRequisition;
  hrEmployees: HrEmployee[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [receiver, setReceiver] = useState(req.requester || '');
  const [receivedDate, setReceivedDate] = useState(today());
  const [fileId, setFileId] = useState<number | null>(req.fileId);
  const [fileName, setFileName] = useState(req.fileName);
  const [note, setNote] = useState('');
  const [closeShort, setCloseShort] = useState(false);
  const [itemQtys, setItemQtys] = useState<Record<number, string>>(() => {
    const map: Record<number, string> = {};
    for (const it of req.items) {
      map[it.id] = String(Math.max(0, it.qty - it.receivedQty));
    }
    return map;
  });
  const [itemModes, setItemModes] = useState<Record<number, AdminItemMode>>(() => {
    const map: Record<number, AdminItemMode> = {};
    for (const it of req.items) {
      if (!it.adminItemId) {
        map[it.id] = REUSABLE_CATS.has(it.category) ? 'reusable' : 'consumable';
      }
    }
    return map;
  });

  const chosen = (req.chosenQuoteId ? req.quotes.find((q) => q.id === req.chosenQuoteId) : undefined) ?? req.quotes.find((q) => q.selected);

  const hasShortRemainder = useMemo(() => {
    return req.items.some((it) => {
      const rem = Math.max(0, it.qty - it.receivedQty);
      const cur = Math.max(0, Math.floor(Number(itemQtys[it.id] ?? rem) || 0));
      return cur < rem;
    });
  }, [req.items, itemQtys]);

  const submit = async () => {
    const numericQtys: Record<number, number> = {};
    for (const it of req.items) {
      const rem = Math.max(0, it.qty - it.receivedQty);
      const raw = itemQtys[it.id] ?? String(rem);
      const parsed = Math.floor(Number(raw));
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > rem) {
        toast(
          bi(`「${it.name}」本次验收数量应在 0~${rem} 之间`, `Quantity for "${it.name}" must be between 0 and ${rem}`),
          'error',
        );
        return;
      }
      numericQtys[it.id] = parsed;
    }
    const res = await attempt(
      () =>
        procApi.reqReceive(req.id, {
          receiver: receiver.trim(),
          receivedDate,
          fileId,
          note: note.trim(),
          itemModes,
          itemQtys: numericQtys,
          closeShort: hasShortRemainder ? closeShort : false,
        }),
    );
    if (res) {
      const isDone = res.requisition.status === 'received';
      toast(
        isDone
          ? bi(
              `验收完成：补货 ${res.restockedItems.length} 项，新建入库 ${res.createdItems.length} 项`,
              `Received: restocked ${res.restockedItems.length}, created ${res.createdItems.length} supply item(s)`,
            )
          : bi(
              `部分到货已入库（补货 ${res.restockedItems.length}，新建 ${res.createdItems.length}），剩余待继续验收`,
              `Partial receipt stocked (${res.restockedItems.length} restocked, ${res.createdItems.length} created); remaining stays in transit`,
            ),
        'ok',
      );
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={<><Icon name="box" /> {bi('确认到货并自动入库', 'Confirm Receipt & Auto-Restock')} · {req.code}</>}
      onClose={onClose}
      width={660}
      footer={
        <>
          <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button className="btn btn-primary" onClick={() => void submit()} data-testid="proc-receive-confirm">
            <Icon name="check" size={14} /> {bi('确认验收入库', 'Confirm & Stock In')}
          </button>
        </>
      }
    >
      <div className="notice" style={{ marginBottom: 10 }}>
        {bi(
          `验收确认后将按本次实收数量原子写入「物料登记与领用」台账${chosen ? `，并同步写入供应商「${chosen.vendor}」` : ''}。支持分批收货。`,
          `Confirming receipt atomically stocks the entered quantities into Supplies${chosen ? ` with vendor "${chosen.vendor}"` : ''}. Supports partial batches.`,
        )}
      </div>

      <div className="row gap">
        <label className="form-row grow">
          <span>{bi('验收人 *', 'Receiver *')}</span>
          <input
            className="input"
            list="proc-receive-hr-employees"
            value={receiver}
            onChange={(e) => setReceiver(e.target.value)}
            placeholder={bi('填写收货验收人', 'Name of receiver')}
            autoFocus
            data-testid="proc-receiver-input"
          />
          <datalist id="proc-receive-hr-employees">
            {hrEmployees.map((emp) => (
              <option key={emp.id} value={emp.name}>
                {[emp.empCode, emp.department].filter(Boolean).join(' · ')}
              </option>
            ))}
          </datalist>
        </label>
        <label className="form-row grow">
          <span>{bi('到货验收日期', 'Received Date')}</span>
          <input
            className="input"
            type="date"
            value={receivedDate}
            onChange={(e) => setReceivedDate(e.target.value)}
            data-testid="proc-received-date"
          />
        </label>
      </div>

      {req.items.length > 0 && (
        <div className="v5-social-nested" style={{ marginTop: 8, marginBottom: 8 }}>
          <div className="v5-social-nested-head">
            <span className="small muted">{bi('本次到货实收明细（可修改为部分收货数量）', 'Items to Receive (Editable for Partial Delivery)')}</span>
          </div>
          {req.items.map((it) => {
            const rem = Math.max(0, it.qty - it.receivedQty);
            return (
              <div key={it.id} className="row between center gap wrap" style={{ padding: '4px 0' }}>
                <div className="row gap center wrap">
                  <b>{it.name}</b>
                  {it.spec && <span className="muted small">{it.spec}</span>}
                  <span className="muted small mono">
                    {bi(`已收 ${it.receivedQty}/${it.qty} ${it.unit}`, `rcvd ${it.receivedQty}/${it.qty} ${it.unit}`)}
                  </span>
                </div>
                <div className="row gap center wrap">
                  <label className="row gap center small">
                    <span className="muted">{bi('本次实收', 'Receive')}</span>
                    <input
                      className="input input-sm mono"
                      style={{ width: 72 }}
                      type="number"
                      min={0}
                      max={rem}
                      disabled={rem === 0}
                      value={itemQtys[it.id] ?? String(rem)}
                      onChange={(e) => setItemQtys({ ...itemQtys, [it.id]: e.target.value })}
                      data-testid={`proc-receive-qty-${it.id}`}
                    />
                    <span className="muted">/ {rem} {it.unit}</span>
                  </label>
                  {it.adminItemId ? (
                    <span className="v5-status-pill st-active">{bi('补货至现有台账', 'Restock Existing')}</span>
                  ) : (
                    <div className="row gap center">
                      <span className="v5-status-pill mode-reusable">{bi('新建台账', 'Create New')}</span>
                      <select
                        className="input input-sm"
                        value={itemModes[it.id] ?? 'consumable'}
                        onChange={(e) => setItemModes({ ...itemModes, [it.id]: e.target.value as AdminItemMode })}
                      >
                        <option value="consumable">{bi('消耗品', 'Consumable')}</option>
                        <option value="reusable">{bi('可借还资产', 'Reusable')}</option>
                      </select>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {hasShortRemainder && (
            <label className="checkbox small" style={{ marginTop: 8 }}>
              <input
                type="checkbox"
                checked={closeShort}
                onChange={(e) => setCloseShort(e.target.checked)}
                data-testid="proc-receive-close-short"
              />
              {bi('短收结案（剩余未到货不再补收，直接将请购单标为「已验收入库」）', 'Short-close (mark requisition as fully received without waiting for remainder)')}
            </label>
          )}
        </div>
      )}

      <FilePickerField
        label={bi('关联签收单 / 送货单 / 发票（可选）', 'Delivery Receipt / Invoice (Optional)')}
        fileId={fileId}
        fileName={fileName}
        onPick={(f) => {
          setFileId(f.id);
          setFileName(f.name);
        }}
        placeholder={bi('搜索 Vektor 内送货单/发票…', 'Search receipt or invoice…')}
      />
      <label className="form-row">
        <span>{bi('验收备注', 'Inspection Note')}</span>
        <input
          className="input"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={bi('如 包装完好，数量核对无误', 'e.g. Packaging intact, quantity verified')}
          data-testid="proc-receive-note"
        />
      </label>
    </Modal>
  );
}
