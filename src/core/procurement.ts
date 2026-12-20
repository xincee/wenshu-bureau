import { randomUUID } from 'node:crypto';
import type { SqlValue } from 'sql.js';
import { csvCell, restockAdminItem, saveAdminItem, type AdminItem, type AdminItemMode } from './admin';
import { formCatalog, newForm, type Company, type FormDraft } from './company-form';
import { isYmd, ymd, type ReminderSource } from './reminders';
import type { Store } from './store';

/**
 * Module 4: Administrative Requisition, Multi-Vendor Quote Comparison & Auto-Restock.
 * - Tracks department / low-stock supply requisitions from draft -> quoting -> approved -> ordered -> received.
 * - Records 2-3+ vendor quotes side-by-side with winner selection.
 * - Atomically restocks existing `admin_items` rows or creates new `admin_items` rows on goods receipt.
 */

export type RequisitionUrgency = 'normal' | 'urgent';
export type RequisitionStatus = 'draft' | 'quoting' | 'approved' | 'ordered' | 'received' | 'canceled';

export const REQUISITION_STATUS_LABEL: Record<RequisitionStatus, string> = {
  draft: '草稿',
  quoting: '比价中',
  approved: '已审批',
  ordered: '已下单在途',
  received: '已验收入库',
  canceled: '已取消',
};

export const REQUISITION_URGENCY_LABEL: Record<RequisitionUrgency, string> = {
  normal: '普通',
  urgent: '加急',
};

export const SCHEMA_PROCUREMENT = `
CREATE TABLE IF NOT EXISTS admin_requisitions (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL DEFAULT '',
  requester TEXT NOT NULL DEFAULT '',
  department TEXT DEFAULT '',
  title TEXT NOT NULL,
  urgency TEXT NOT NULL DEFAULT 'normal',
  needed_date TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  chosen_quote_id INTEGER,
  total_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'CNY',
  approver TEXT DEFAULT '',
  approved_at INTEGER,
  ordered_date TEXT DEFAULT '',
  expected_delivery TEXT DEFAULT '',
  received_date TEXT DEFAULT '',
  receiver TEXT DEFAULT '',
  form_key TEXT DEFAULT '',
  file_id INTEGER,
  file_name TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_admin_req_status ON admin_requisitions(status);
CREATE INDEX IF NOT EXISTS ix_admin_req_file ON admin_requisitions(file_id);
CREATE TABLE IF NOT EXISTS admin_req_items (
  id INTEGER PRIMARY KEY,
  req_id INTEGER NOT NULL,
  admin_item_id INTEGER,
  name TEXT NOT NULL,
  spec TEXT DEFAULT '',
  category TEXT DEFAULT '办公耗材',
  unit TEXT DEFAULT '件',
  qty INTEGER NOT NULL DEFAULT 1,
  est_unit_cents INTEGER NOT NULL DEFAULT 0,
  received_qty INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_admin_req_items_req ON admin_req_items(req_id);
CREATE INDEX IF NOT EXISTS ix_admin_req_items_item ON admin_req_items(admin_item_id);
CREATE TABLE IF NOT EXISTS admin_req_quotes (
  id INTEGER PRIMARY KEY,
  req_id INTEGER NOT NULL,
  vendor TEXT NOT NULL,
  contact TEXT DEFAULT '',
  total_cents INTEGER NOT NULL DEFAULT 0,
  lead_days INTEGER NOT NULL DEFAULT 0,
  tax_included INTEGER NOT NULL DEFAULT 1,
  payment_terms TEXT DEFAULT '',
  file_id INTEGER,
  file_name TEXT DEFAULT '',
  note TEXT DEFAULT '',
  selected INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_admin_req_quotes_req ON admin_req_quotes(req_id);
CREATE INDEX IF NOT EXISTS ix_admin_req_quotes_file ON admin_req_quotes(file_id);
`;

export interface RequisitionItem {
  id: number;
  reqId: number;
  adminItemId: number | null;
  name: string;
  spec: string;
  category: string;
  unit: string;
  qty: number;
  estUnitCents: number;
  receivedQty: number;
}

export interface RequisitionItemInput {
  id?: number;
  adminItemId?: number | null;
  name: string;
  spec?: string;
  category?: string;
  unit?: string;
  qty: number;
  estUnitCents?: number;
  receivedQty?: number;
}

export interface RequisitionQuote {
  id: number;
  reqId: number;
  vendor: string;
  contact: string;
  totalCents: number;
  leadDays: number;
  taxIncluded: boolean;
  paymentTerms: string;
  fileId: number | null;
  fileName: string;
  note: string;
  selected: boolean;
  createdAt: number;
}

export interface RequisitionQuoteInput {
  id?: number;
  reqId: number;
  vendor: string;
  contact?: string;
  totalCents: number;
  leadDays?: number;
  taxIncluded?: boolean;
  paymentTerms?: string;
  fileId?: number | null;
  note?: string;
}

export interface AdminRequisition {
  id: number;
  code: string;
  requester: string;
  department: string;
  title: string;
  urgency: RequisitionUrgency;
  neededDate: string;
  status: RequisitionStatus;
  chosenQuoteId: number | null;
  totalCents: number;
  currency: string;
  approver: string;
  approvedAt: number | null;
  orderedDate: string;
  expectedDelivery: string;
  receivedDate: string;
  receiver: string;
  formKey: string;
  fileId: number | null;
  fileName: string;
  note: string;
  createdAt: number;
  updatedAt: number;
  items: RequisitionItem[];
  quotes: RequisitionQuote[];
}

export interface RequisitionInput {
  id?: number;
  code?: string;
  requester?: string;
  department?: string;
  title: string;
  urgency?: RequisitionUrgency;
  neededDate?: string;
  status?: RequisitionStatus;
  currency?: string;
  approver?: string;
  orderedDate?: string;
  expectedDelivery?: string;
  formKey?: string;
  fileId?: number | null;
  note?: string;
  items?: RequisitionItemInput[];
}

export interface RequisitionFilter {
  q?: string;
  status?: RequisitionStatus | '';
  urgency?: RequisitionUrgency | '';
  department?: string;
}

export interface RequisitionStatusOpts {
  approver?: string;
  orderedDate?: string;
  expectedDelivery?: string;
  note?: string;
}

export interface ReceiveRequisitionOpts {
  receiver: string;
  receivedDate?: string;
  fileId?: number | null;
  note?: string;
  itemModes?: Record<number, AdminItemMode>;
  /** Optional per-item delta received in THIS receipt batch (keyed by RequisitionItem.id). Defaults to full remaining qty. */
  itemQtys?: Record<number, number>;
  /** When true, marks status='received' even if receivedQty < qty (short-close). */
  closeShort?: boolean;
}

export interface ReceiveRequisitionResult {
  requisition: AdminRequisition;
  restockedItems: AdminItem[];
  createdItems: AdminItem[];
}

export interface ProcurementSummary {
  pendingCount: number;
  quotingCount: number;
  approvedCount: number;
  orderedCount: number;
  receivedCount: number;
  monthTotalCents: number;
  totalCents: number;
  currency: string;
  byCurrency: Record<string, number>;
  monthTotalByCurrency: Record<string, number>;
  totalByCurrency: Record<string, number>;
  totalCount: number;
}

type Row = Record<string, SqlValue>;

const clean = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);

const VALID_STATUSES: readonly RequisitionStatus[] = ['draft', 'quoting', 'approved', 'ordered', 'received', 'canceled'];
const REUSABLE_CATEGORIES = new Set(['工作手机', '拍摄器材', '办公设备', '证件印章']);

function normalizeStatus(v: unknown, fallback: RequisitionStatus = 'draft'): RequisitionStatus {
  return typeof v === 'string' && (VALID_STATUSES as readonly string[]).includes(v) ? (v as RequisitionStatus) : fallback;
}

function normalizeUrgency(v: unknown): RequisitionUrgency {
  return v === 'urgent' ? 'urgent' : 'normal';
}

function normalizeCurrency(v: unknown): string {
  const s = clean(v, 10).toUpperCase();
  return s || 'CNY';
}

function normalizeDateField(raw: unknown, label: string): string {
  const s = clean(raw, 20);
  if (!s) return '';
  if (!isYmd(s)) throw new Error(`${label}格式不正确（应为 YYYY-MM-DD，例如 2026-12-31）`);
  return s;
}

function currencySymbol(currency: string): string {
  const c = currency.toUpperCase();
  if (c === 'CNY' || c === 'RMB') return '¥';
  if (c === 'USD') return '$';
  if (c === 'EUR') return '€';
  if (c === 'GBP') return '£';
  return `${c} `;
}

function inferItemMode(category: string): AdminItemMode {
  return REUSABLE_CATEGORIES.has(category) ? 'reusable' : 'consumable';
}

function resolveFileName(store: Store, fileId: number | null | undefined, fallback = ''): { fileId: number | null; fileName: string } {
  if (!fileId) return { fileId: null, fileName: '' };
  const row = store.get<Row>('SELECT name FROM files WHERE id = ?', [fileId]);
  if (!row) return { fileId: null, fileName: fallback };
  return { fileId: Number(fileId), fileName: String(row.name ?? '') };
}

function hasProcurementTables(store: Store): boolean {
  return Boolean(store.get<Row>("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'admin_requisitions'"));
}

function ensureColumn(store: Store, table: string, col: string, decl: string) {
  const cols = store.all<{ name: string }>(`PRAGMA table_info(${table})`);
  if (!cols.some((c) => c.name === col)) {
    store.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${decl}`);
  }
}

export function ensureProcurementSchema(store: Store): void {
  store.db.exec(SCHEMA_PROCUREMENT);
  ensureColumn(store, 'admin_requisitions', 'file_name', "TEXT DEFAULT ''");
  ensureColumn(store, 'admin_req_quotes', 'file_name', "TEXT DEFAULT ''");
}

export function unlinkProcurementFiles(store: Store, fileIds: number[]): void {
  if (!fileIds.length || !hasProcurementTables(store)) return;
  for (const id of fileIds) {
    store.db.run(
      'UPDATE admin_requisitions SET file_name = COALESCE((SELECT name FROM files WHERE id = ?), file_name), file_id = NULL WHERE file_id = ?',
      [id, id],
    );
    store.db.run(
      'UPDATE admin_req_quotes SET file_name = COALESCE((SELECT name FROM files WHERE id = ?), file_name), file_id = NULL WHERE file_id = ?',
      [id, id],
    );
  }
}

function generateNextCode(store: Store, now: number): string {
  const ym = ymd(now).slice(0, 7).replace('-', '');
  const prefix = `REQ-${ym}-`;
  const rows = store.all<Row>('SELECT code FROM admin_requisitions WHERE code LIKE ?', [`${prefix}%`]);
  let maxSeq = 0;
  for (const r of rows) {
    const tail = String(r.code ?? '').slice(prefix.length);
    const n = Number.parseInt(tail, 10);
    if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

function mapItemRow(r: Row): RequisitionItem {
  return {
    id: Number(r.id),
    reqId: Number(r.req_id),
    adminItemId: r.admin_item_id === null || r.admin_item_id === undefined ? null : Number(r.admin_item_id),
    name: String(r.name ?? ''),
    spec: String(r.spec ?? ''),
    category: String(r.category || '办公耗材'),
    unit: String(r.unit || '件'),
    qty: Math.max(0, Number(r.qty ?? 0)),
    estUnitCents: Math.max(0, Number(r.est_unit_cents ?? 0)),
    receivedQty: Math.max(0, Number(r.received_qty ?? 0)),
  };
}

function mapQuoteRow(r: Row): RequisitionQuote {
  return {
    id: Number(r.id),
    reqId: Number(r.req_id),
    vendor: String(r.vendor ?? ''),
    contact: String(r.contact ?? ''),
    totalCents: Math.max(0, Number(r.total_cents ?? 0)),
    leadDays: Math.max(0, Number(r.lead_days ?? 0)),
    taxIncluded: Number(r.tax_included ?? 1) !== 0,
    paymentTerms: String(r.payment_terms ?? ''),
    fileId: r.file_id === null || r.file_id === undefined ? null : Number(r.file_id),
    fileName: String(r.live_fname ?? r.file_name ?? ''),
    note: String(r.note ?? ''),
    selected: Number(r.selected ?? 0) !== 0,
    createdAt: Number(r.created_at ?? 0),
  };
}

function hydrateRequisitions(store: Store, reqRows: Row[]): AdminRequisition[] {
  if (!reqRows.length) return [];
  const itemsByReq = new Map<number, RequisitionItem[]>();
  for (const r of store.all<Row>('SELECT * FROM admin_req_items ORDER BY id ASC')) {
    const it = mapItemRow(r);
    const arr = itemsByReq.get(it.reqId) ?? [];
    arr.push(it);
    itemsByReq.set(it.reqId, arr);
  }
  const quotesByReq = new Map<number, RequisitionQuote[]>();
  for (const r of store.all<Row>(
    'SELECT q.*, f.name AS live_fname FROM admin_req_quotes q LEFT JOIN files f ON f.id = q.file_id ORDER BY q.selected DESC, q.total_cents ASC, q.id ASC',
  )) {
    const qt = mapQuoteRow(r);
    const arr = quotesByReq.get(qt.reqId) ?? [];
    arr.push(qt);
    quotesByReq.set(qt.reqId, arr);
  }
  return reqRows.map((r) => {
    const id = Number(r.id);
    return {
      id,
      code: String(r.code ?? ''),
      requester: String(r.requester ?? ''),
      department: String(r.department ?? ''),
      title: String(r.title ?? ''),
      urgency: normalizeUrgency(r.urgency),
      neededDate: String(r.needed_date ?? ''),
      status: normalizeStatus(r.status),
      chosenQuoteId: r.chosen_quote_id === null || r.chosen_quote_id === undefined ? null : Number(r.chosen_quote_id),
      totalCents: Math.max(0, Number(r.total_cents ?? 0)),
      currency: normalizeCurrency(r.currency),
      approver: String(r.approver ?? ''),
      approvedAt: r.approved_at === null || r.approved_at === undefined ? null : Number(r.approved_at),
      orderedDate: String(r.ordered_date ?? ''),
      expectedDelivery: String(r.expected_delivery ?? ''),
      receivedDate: String(r.received_date ?? ''),
      receiver: String(r.receiver ?? ''),
      formKey: String(r.form_key ?? ''),
      fileId: r.file_id === null || r.file_id === undefined ? null : Number(r.file_id),
      fileName: String(r.live_fname ?? r.file_name ?? ''),
      note: String(r.note ?? ''),
      createdAt: Number(r.created_at ?? 0),
      updatedAt: Number(r.updated_at ?? 0),
      items: itemsByReq.get(id) ?? [],
      quotes: quotesByReq.get(id) ?? [],
    };
  });
}

// ------------------------------------------------------------------ CRUD

export function listRequisitions(store: Store, filter: RequisitionFilter = {}): AdminRequisition[] {
  ensureProcurementSchema(store);
  const rows = store.all<Row>(
    'SELECT r.*, f.name AS live_fname FROM admin_requisitions r LEFT JOIN files f ON f.id = r.file_id ORDER BY r.updated_at DESC, r.id DESC',
  );
  let list = hydrateRequisitions(store, rows);

  if (filter.status) list = list.filter((r) => r.status === filter.status);
  if (filter.urgency) list = list.filter((r) => r.urgency === filter.urgency);
  if (filter.department?.trim()) {
    const dept = filter.department.trim().toLowerCase();
    list = list.filter((r) => r.department.toLowerCase().includes(dept));
  }
  const q = clean(filter.q).toLowerCase();
  if (q) {
    list = list.filter((r) =>
      [
        r.code,
        r.title,
        r.requester,
        r.department,
        r.approver,
        r.receiver,
        r.note,
        r.fileName,
        ...r.items.map((it) => `${it.name} ${it.spec} ${it.category}`),
        ...r.quotes.map((qt) => `${qt.vendor} ${qt.contact} ${qt.paymentTerms} ${qt.note}`),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }
  return list;
}

export function getRequisition(store: Store, id: number): AdminRequisition | null {
  ensureProcurementSchema(store);
  const row = store.get<Row>(
    'SELECT r.*, f.name AS live_fname FROM admin_requisitions r LEFT JOIN files f ON f.id = r.file_id WHERE r.id = ?',
    [id],
  );
  if (!row) return null;
  return hydrateRequisitions(store, [row])[0] ?? null;
}

function sanitizeItems(items: RequisitionItemInput[]): {
  adminItemId: number | null;
  name: string;
  spec: string;
  category: string;
  unit: string;
  qty: number;
  estUnitCents: number;
  receivedQty: number;
}[] {
  const out: {
    adminItemId: number | null;
    name: string;
    spec: string;
    category: string;
    unit: string;
    qty: number;
    estUnitCents: number;
    receivedQty: number;
  }[] = [];
  for (const raw of items) {
    const name = clean(raw.name, 120);
    if (!name) throw new Error('请购明细的物品名称不能为空');
    const qty = Math.floor(Number(raw.qty));
    if (!Number.isFinite(qty) || qty <= 0) throw new Error(`「${name}」的请购数量必须大于 0`);
    const estUnitCents = Math.max(0, Math.round(Number(raw.estUnitCents ?? 0)));
    const receivedQty = Math.max(0, Math.floor(Number(raw.receivedQty ?? 0)));
    out.push({
      adminItemId: raw.adminItemId ? Number(raw.adminItemId) : null,
      name,
      spec: clean(raw.spec, 120),
      category: clean(raw.category, 40) || '办公耗材',
      unit: clean(raw.unit, 20) || '件',
      qty,
      estUnitCents: Number.isFinite(estUnitCents) ? estUnitCents : 0,
      receivedQty: Number.isFinite(receivedQty) ? receivedQty : 0,
    });
  }
  return out;
}

export function saveRequisition(store: Store, input: RequisitionInput): AdminRequisition {
  ensureProcurementSchema(store);
  const title = clean(input.title, 160);
  if (!title) throw new Error('请购标题不能为空');
  const requester = clean(input.requester, 60);
  const department = clean(input.department, 60);
  const urgency = normalizeUrgency(input.urgency);
  const neededDate = normalizeDateField(input.neededDate, '需用日期');
  const orderedDate = input.orderedDate !== undefined ? normalizeDateField(input.orderedDate, '下单日期') : undefined;
  const expectedDelivery = input.expectedDelivery !== undefined ? normalizeDateField(input.expectedDelivery, '预计到货日期') : undefined;
  const currency = normalizeCurrency(input.currency);
  const approver = input.approver !== undefined ? clean(input.approver, 60) : undefined;
  const formKey = input.formKey !== undefined ? clean(input.formKey, 120) : undefined;
  const note = clean(input.note, 600);
  const itemsClean = input.items !== undefined ? sanitizeItems(input.items) : undefined;
  const estTotalCents = itemsClean ? itemsClean.reduce((sum, it) => sum + it.qty * it.estUnitCents, 0) : 0;
  const now = Date.now();

  let targetId = input.id ? Number(input.id) : 0;

  store.transaction(() => {
    if (targetId) {
      const existing = store.get<Row>('SELECT * FROM admin_requisitions WHERE id = ?', [targetId]);
      if (!existing) throw new Error('找不到这条请购记录');
      const code = clean(input.code, 40) || String(existing.code || '');
      const status = input.status !== undefined ? normalizeStatus(input.status, normalizeStatus(existing.status)) : normalizeStatus(existing.status);
      const { fileId, fileName } = resolveFileName(
        store,
        input.fileId === undefined ? (existing.file_id as number | null) : input.fileId,
        String(existing.file_name ?? ''),
      );
      const hasChosenQuote = existing.chosen_quote_id !== null && existing.chosen_quote_id !== undefined;
      const nextTotalCents = hasChosenQuote
        ? Math.max(0, Number(existing.total_cents ?? 0))
        : itemsClean !== undefined
          ? estTotalCents
          : Math.max(0, Number(existing.total_cents ?? 0));
      store.db.run(
        `UPDATE admin_requisitions
         SET code=?, requester=?, department=?, title=?, urgency=?, needed_date=?, status=?, total_cents=?, currency=?,
             approver=?, ordered_date=?, expected_delivery=?, form_key=?, file_id=?, file_name=?, note=?, updated_at=?
         WHERE id=?`,
        [
          code,
          requester,
          department,
          title,
          urgency,
          neededDate,
          status,
          nextTotalCents,
          currency,
          approver ?? String(existing.approver ?? ''),
          orderedDate ?? String(existing.ordered_date ?? ''),
          expectedDelivery ?? String(existing.expected_delivery ?? ''),
          formKey ?? String(existing.form_key ?? ''),
          fileId,
          fileName,
          note,
          now,
          targetId,
        ],
      );
      if (itemsClean !== undefined) {
        store.db.run('DELETE FROM admin_req_items WHERE req_id = ?', [targetId]);
        for (const it of itemsClean) {
          store.db.run(
            `INSERT INTO admin_req_items (req_id, admin_item_id, name, spec, category, unit, qty, est_unit_cents, received_qty)
             VALUES (?,?,?,?,?,?,?,?,?)`,
            [targetId, it.adminItemId, it.name, it.spec, it.category, it.unit, it.qty, it.estUnitCents, it.receivedQty],
          );
        }
      }
    } else {
      const code = clean(input.code, 40) || generateNextCode(store, now);
      const status = normalizeStatus(input.status, 'draft');
      const { fileId, fileName } = resolveFileName(store, input.fileId);
      store.db.run(
        `INSERT INTO admin_requisitions
         (code, requester, department, title, urgency, needed_date, status, chosen_quote_id, total_cents, currency,
          approver, approved_at, ordered_date, expected_delivery, received_date, receiver, form_key, file_id, file_name, note, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,NULL,?,?,?,NULL,?,?,'','',?,?,?,?,?,?)`,
        [
          code,
          requester,
          department,
          title,
          urgency,
          neededDate,
          status,
          estTotalCents,
          currency,
          approver ?? '',
          orderedDate ?? '',
          expectedDelivery ?? '',
          formKey ?? '',
          fileId,
          fileName,
          note,
          now,
          now,
        ],
      );
      targetId = store.lastId();
      for (const it of itemsClean ?? []) {
        store.db.run(
          `INSERT INTO admin_req_items (req_id, admin_item_id, name, spec, category, unit, qty, est_unit_cents, received_qty)
           VALUES (?,?,?,?,?,?,?,?,?)`,
          [targetId, it.adminItemId, it.name, it.spec, it.category, it.unit, it.qty, it.estUnitCents, it.receivedQty],
        );
      }
    }
  });
  store.touch();
  return getRequisition(store, targetId)!;
}

export function deleteRequisition(store: Store, id: number): void {
  ensureProcurementSchema(store);
  store.transaction(() => {
    store.db.run('DELETE FROM admin_req_items WHERE req_id = ?', [id]);
    store.db.run('DELETE FROM admin_req_quotes WHERE req_id = ?', [id]);
    store.db.run('DELETE FROM admin_requisitions WHERE id = ?', [id]);
  });
  store.touch();
}

// ------------------------------------------------------------------ Quotes

export function saveRequisitionQuote(store: Store, input: RequisitionQuoteInput): RequisitionQuote {
  ensureProcurementSchema(store);
  const reqId = Number(input.reqId);
  const req = store.get<Row>('SELECT id, chosen_quote_id FROM admin_requisitions WHERE id = ?', [reqId]);
  if (!req) throw new Error('对应的请购单不存在');
  const vendor = clean(input.vendor, 120);
  if (!vendor) throw new Error('供应商名称不能为空');
  const totalCents = Math.round(Number(input.totalCents));
  if (!Number.isFinite(totalCents) || totalCents < 0) throw new Error('报价金额必须为非负数字');
  const leadDays = Math.max(0, Math.floor(Number(input.leadDays ?? 0)));
  const contact = clean(input.contact, 120);
  const taxIncluded = input.taxIncluded === undefined ? 1 : input.taxIncluded ? 1 : 0;
  const paymentTerms = clean(input.paymentTerms, 120);
  const note = clean(input.note, 400);
  const now = Date.now();

  let quoteId = input.id ? Number(input.id) : 0;
  store.transaction(() => {
    if (quoteId) {
      const existing = store.get<Row>('SELECT * FROM admin_req_quotes WHERE id = ? AND req_id = ?', [quoteId, reqId]);
      if (!existing) throw new Error('找不到这条报价记录');
      const { fileId, fileName } = resolveFileName(
        store,
        input.fileId === undefined ? (existing.file_id as number | null) : input.fileId,
        String(existing.file_name ?? ''),
      );
      store.db.run(
        `UPDATE admin_req_quotes
         SET vendor=?, contact=?, total_cents=?, lead_days=?, tax_included=?, payment_terms=?, file_id=?, file_name=?, note=?
         WHERE id=?`,
        [vendor, contact, totalCents, leadDays, taxIncluded, paymentTerms, fileId, fileName, note, quoteId],
      );
      if (Number(existing.selected ?? 0) !== 0 || Number(req.chosen_quote_id ?? 0) === quoteId) {
        store.db.run('UPDATE admin_requisitions SET total_cents = ?, updated_at = ? WHERE id = ?', [totalCents, now, reqId]);
      } else {
        store.db.run('UPDATE admin_requisitions SET updated_at = ? WHERE id = ?', [now, reqId]);
      }
    } else {
      const { fileId, fileName } = resolveFileName(store, input.fileId);
      store.db.run(
        `INSERT INTO admin_req_quotes (req_id, vendor, contact, total_cents, lead_days, tax_included, payment_terms, file_id, file_name, note, selected, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,0,?)`,
        [reqId, vendor, contact, totalCents, leadDays, taxIncluded, paymentTerms, fileId, fileName, note, now],
      );
      quoteId = store.lastId();
      store.db.run('UPDATE admin_requisitions SET updated_at = ? WHERE id = ?', [now, reqId]);
    }
  });
  store.touch();
  const saved = store.get<Row>(
    'SELECT q.*, f.name AS live_fname FROM admin_req_quotes q LEFT JOIN files f ON f.id = q.file_id WHERE q.id = ?',
    [quoteId],
  )!;
  return mapQuoteRow(saved);
}

export function deleteRequisitionQuote(store: Store, id: number): void {
  ensureProcurementSchema(store);
  const existing = store.get<Row>('SELECT id, req_id, selected FROM admin_req_quotes WHERE id = ?', [id]);
  if (!existing) return;
  const reqId = Number(existing.req_id);
  const now = Date.now();
  store.transaction(() => {
    store.db.run('DELETE FROM admin_req_quotes WHERE id = ?', [id]);
    const req = store.get<Row>('SELECT chosen_quote_id FROM admin_requisitions WHERE id = ?', [reqId]);
    if (req && (Number(req.chosen_quote_id ?? 0) === id || Number(existing.selected ?? 0) !== 0)) {
      const est = Number(
        store.get<Row>('SELECT COALESCE(SUM(qty * est_unit_cents), 0) AS s FROM admin_req_items WHERE req_id = ?', [reqId])?.s ?? 0,
      );
      store.db.run('UPDATE admin_requisitions SET chosen_quote_id = NULL, total_cents = ?, updated_at = ? WHERE id = ?', [est, now, reqId]);
    } else {
      store.db.run('UPDATE admin_requisitions SET updated_at = ? WHERE id = ?', [now, reqId]);
    }
  });
  store.touch();
}

export function selectRequisitionQuote(store: Store, reqId: number, quoteId: number): AdminRequisition {
  ensureProcurementSchema(store);
  const req = store.get<Row>('SELECT id, status FROM admin_requisitions WHERE id = ?', [reqId]);
  if (!req) throw new Error('请购单不存在');
  const quote = store.get<Row>('SELECT id, total_cents FROM admin_req_quotes WHERE id = ? AND req_id = ?', [quoteId, reqId]);
  if (!quote) throw new Error('该报价不属于此请购单或已被删除');
  const now = Date.now();
  store.transaction(() => {
    store.db.run('UPDATE admin_req_quotes SET selected = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE req_id = ?', [quoteId, reqId]);
    store.db.run('UPDATE admin_requisitions SET chosen_quote_id = ?, total_cents = ?, updated_at = ? WHERE id = ?', [
      quoteId,
      Math.max(0, Number(quote.total_cents ?? 0)),
      now,
      reqId,
    ]);
  });
  store.touch();
  return getRequisition(store, reqId)!;
}

// ------------------------------------------------------------------ Status & Receiving

export function setRequisitionStatus(
  store: Store,
  reqId: number,
  status: RequisitionStatus,
  opts: RequisitionStatusOpts = {},
): AdminRequisition {
  ensureProcurementSchema(store);
  if (!(VALID_STATUSES as readonly string[]).includes(status)) {
    throw new Error(`无效的请购状态：${String(status)}`);
  }
  const existing = store.get<Row>('SELECT * FROM admin_requisitions WHERE id = ?', [reqId]);
  if (!existing) throw new Error('请购单不存在');
  const now = Date.now();
  const nextApprover = opts.approver !== undefined ? clean(opts.approver, 60) : String(existing.approver ?? '');
  const nextApprovedAt = status === 'approved' ? (existing.approved_at ? Number(existing.approved_at) : now) : (existing.approved_at as number | null);
  const nextOrderedDate =
    opts.orderedDate !== undefined
      ? normalizeDateField(opts.orderedDate, '下单日期')
      : status === 'ordered' && !String(existing.ordered_date ?? '').trim()
        ? ymd(now)
        : String(existing.ordered_date ?? '');
  const nextExpectedDelivery =
    opts.expectedDelivery !== undefined
      ? normalizeDateField(opts.expectedDelivery, '预计到货日期')
      : String(existing.expected_delivery ?? '');
  const nextNote = opts.note !== undefined ? clean(opts.note, 600) : String(existing.note ?? '');

  store.run(
    `UPDATE admin_requisitions
     SET status = ?, approver = ?, approved_at = ?, ordered_date = ?, expected_delivery = ?, note = ?, updated_at = ?
     WHERE id = ?`,
    [status, nextApprover, nextApprovedAt, nextOrderedDate, nextExpectedDelivery, nextNote, now, reqId],
  );
  return getRequisition(store, reqId)!;
}

function formatUnitPrice(cents: number, currency: string, unit: string): string {
  if (!cents || cents <= 0) return '';
  return `${currencySymbol(currency)}${(cents / 100).toFixed(2)}/${unit || '件'}`;
}

export function receiveRequisition(store: Store, reqId: number, opts: ReceiveRequisitionOpts): ReceiveRequisitionResult {
  ensureProcurementSchema(store);
  const req = getRequisition(store, reqId);
  if (!req) throw new Error('请购单不存在');
  if (req.status === 'received') throw new Error('该请购单已完成验收入库，不能重复入库');
  if (req.status === 'canceled') throw new Error('已取消的请购单无法验收入库');

  const receiver = clean(opts.receiver, 60);
  if (!receiver) throw new Error('请填写验收人姓名');
  const now = Date.now();
  const receivedDate = opts.receivedDate ? normalizeDateField(opts.receivedDate, '验收日期') : ymd(now);
  const receiveNote = clean(opts.note, 300);

  const chosenQuote =
    (req.chosenQuoteId ? req.quotes.find((q) => q.id === req.chosenQuoteId) : undefined) ??
    req.quotes.find((q) => q.selected);
  const vendor = chosenQuote?.vendor ?? '';

  const effectiveFileId = opts.fileId !== undefined ? opts.fileId : req.fileId;
  const resolvedFile =
    opts.fileId !== undefined
      ? resolveFileName(store, opts.fileId)
      : { fileId: req.fileId, fileName: req.fileName };

  // Create a thin transaction-reentrant proxy so admin.ts helpers run atomically inside our single SQLite transaction.
  const txStore: Store = Object.create(store);
  txStore.transaction = <T>(fn: () => T): T => fn();
  txStore.touch = () => {};

  const restockedItems: AdminItem[] = [];
  const createdItems: AdminItem[] = [];
  const hasPartialMap = opts.itemQtys !== undefined;

  // Validate itemQtys up front before mutating
  const deltas = new Map<number, number>();
  let totalDelta = 0;
  for (const it of req.items) {
    const remaining = Math.max(0, it.qty - it.receivedQty);
    let delta: number;
    if (hasPartialMap && Object.prototype.hasOwnProperty.call(opts.itemQtys!, it.id)) {
      const raw = Number(opts.itemQtys![it.id]);
      if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw < 0) {
        throw new Error(`「${it.name}」的本次验收数量必须为非负整数`);
      }
      if (raw > remaining) {
        throw new Error(`「${it.name}」本次验收数量（${raw}）超过待收余额（${remaining}）`);
      }
      delta = raw;
    } else {
      delta = remaining;
    }
    deltas.set(it.id, delta);
    totalDelta += delta;
  }

  if (req.items.length > 0 && totalDelta === 0 && !opts.closeShort) {
    throw new Error('本次验收数量不能全为 0（如需短收结案请确认短收关闭）');
  }

  store.transaction(() => {
    let allFullyReceived = true;
    for (const it of req.items) {
      const delta = deltas.get(it.id) ?? 0;
      const nextReceivedQty = it.receivedQty + delta;
      if (nextReceivedQty < it.qty) allFullyReceived = false;
      if (delta <= 0) continue;

      let unitCents = it.estUnitCents;
      if (unitCents <= 0 && req.items.length === 1 && chosenQuote && chosenQuote.totalCents > 0 && it.qty > 0) {
        unitCents = Math.round(chosenQuote.totalCents / it.qty);
      }
      const unitPrice = formatUnitPrice(unitCents, req.currency, it.unit);
      const itemNote = [`请购验收 ${req.code}`, req.title, receiveNote].filter(Boolean).join(' · ');

      const existingAdminItem = it.adminItemId
        ? store.get<Row>('SELECT id FROM admin_items WHERE id = ?', [it.adminItemId])
        : undefined;

      if (existingAdminItem && it.adminItemId) {
        const updated = restockAdminItem(txStore, it.adminItemId, delta, receiver, itemNote, {
          fileId: effectiveFileId,
          supplier: vendor || undefined,
          unitPrice: unitPrice || undefined,
        });
        restockedItems.push(updated);
        store.db.run('UPDATE admin_req_items SET received_qty = ? WHERE id = ?', [nextReceivedQty, it.id]);
      } else {
        const mode = opts.itemModes?.[it.id] ?? inferItemMode(it.category);
        const created = saveAdminItem(txStore, {
          name: it.name,
          category: it.category || '办公耗材',
          mode,
          spec: it.spec,
          unit: it.unit || '件',
          totalQty: delta,
          availableQty: delta,
          minStock: 0,
          custodian: req.requester || receiver,
          status: 'normal',
          fileId: effectiveFileId,
          supplier: vendor,
          unitPrice,
          note: itemNote,
        });
        createdItems.push(created);
        store.db.run('UPDATE admin_req_items SET admin_item_id = ?, received_qty = ? WHERE id = ?', [created.id, nextReceivedQty, it.id]);
      }
    }

    const nextStatus: RequisitionStatus = allFullyReceived || opts.closeShort ? 'received' : 'ordered';
    const tag = nextStatus === 'received'
      ? (opts.closeShort && !allFullyReceived ? '短收结案' : '验收')
      : '部分到货';
    const mergedNote = receiveNote
      ? req.note
        ? `${req.note} | ${tag}：${receiveNote}`.slice(0, 600)
        : receiveNote
      : req.note;

    store.db.run(
      `UPDATE admin_requisitions
       SET status = ?, received_date = ?, receiver = ?, file_id = ?, file_name = ?, note = ?, updated_at = ?
       WHERE id = ?`,
      [nextStatus, receivedDate, receiver, resolvedFile.fileId, resolvedFile.fileName, mergedNote, now, reqId],
    );
  });
  store.touch();

  return {
    requisition: getRequisition(store, reqId)!,
    restockedItems,
    createdItems,
  };
}

export function buildProcurementFormDraft(store: Store, id: number, company: Company = { name: '', logo: '' }): FormDraft {
  ensureProcurementSchema(store);
  const req = getRequisition(store, id);
  if (!req) throw new Error('请购单不存在');

  const spec = formCatalog.find((s) => s.title === '采购请购单') ?? formCatalog[0];
  const form = newForm(spec, company, randomUUID());
  const chosenQuote =
    (req.chosenQuoteId ? req.quotes.find((q) => q.id === req.chosenQuoteId) : undefined) ??
    req.quotes.find((q) => q.selected);

  const purpose = [req.code, req.title, req.note].filter(Boolean).join(' · ');
  const fieldValues: Record<string, string> = {
    '申请人': req.requester,
    '部门': req.department,
    '申请日期': req.createdAt ? ymd(req.createdAt) : ymd(),
    '需求日期': req.neededDate,
    '用途': purpose,
    '供应商': chosenQuote?.vendor ?? '',
  };
  form.values = spec.fields.map((label) => fieldValues[label] ?? '');

  if (req.items.length) {
    form.rows = req.items.map((it) => {
      const specText = [it.spec, it.unit ? `(${it.unit})` : ''].filter(Boolean).join(' ');
      const unitStr = it.estUnitCents > 0 ? (it.estUnitCents / 100).toFixed(2) : '';
      const amtStr = it.estUnitCents > 0 ? ((it.qty * it.estUnitCents) / 100).toFixed(2) : '';
      return [it.name, specText, String(it.qty), unitStr, amtStr];
    });
  } else {
    const totalStr = req.totalCents > 0 ? (req.totalCents / 100).toFixed(2) : '';
    form.rows = [[req.title, '', '1', totalStr, totalStr]];
  }
  return form;
}

export function setRequisitionFormKey(store: Store, id: number, formKey: string): void {
  ensureProcurementSchema(store);
  store.run('UPDATE admin_requisitions SET form_key = ?, updated_at = ? WHERE id = ?', [clean(formKey, 120), Date.now(), id]);
}

// ------------------------------------------------------------------ Reminders, Summary & CSV

export function collectProcurementReminders(store: Store, _today = ymd()): ReminderSource[] {
  if (!hasProcurementTables(store)) return [];
  const out: ReminderSource[] = [];

  // 1. Ordered requisitions with expected delivery date
  for (const r of store.all<Row>(
    `SELECT r.id, r.code, r.title, r.department, r.requester, r.expected_delivery, r.file_id,
            COALESCE(f.name, r.file_name, '') AS fname,
            COALESCE(q.vendor, '') AS vendor
     FROM admin_requisitions r
     LEFT JOIN files f ON f.id = r.file_id
     LEFT JOIN admin_req_quotes q ON q.id = r.chosen_quote_id
     WHERE r.status = 'ordered' AND r.expected_delivery <> ''`,
  )) {
    const due = String(r.expected_delivery ?? '');
    if (!isYmd(due)) continue;
    const code = String(r.code ?? '').trim();
    const title = String(r.title ?? '').trim();
    const dept = String(r.department ?? '').trim();
    const requester = String(r.requester ?? '').trim();
    const vendor = String(r.vendor ?? '').trim();
    out.push({
      key: `admin-req-delivery:${r.id}:${due}`,
      fileId: r.file_id === null || r.file_id === undefined ? null : Number(r.file_id),
      fileName: String(r.fname ?? ''),
      fieldId: null,
      fieldName: '采购到货',
      reminderId: null,
      title: `采购待到货：${code ? `${code} · ` : ''}${title}`,
      dueDate: due,
      remindDays: [3, 1, 0],
      note: [vendor ? `供应商 ${vendor}` : '', dept, requester ? `申请人 ${requester}` : ''].filter(Boolean).join(' · '),
    });
  }

  // 2. Pre-order requisitions with needed date
  for (const r of store.all<Row>(
    `SELECT r.id, r.code, r.title, r.status, r.urgency, r.department, r.requester, r.needed_date, r.file_id,
            COALESCE(f.name, r.file_name, '') AS fname
     FROM admin_requisitions r
     LEFT JOIN files f ON f.id = r.file_id
     WHERE r.status IN ('draft', 'quoting', 'approved') AND r.needed_date <> ''`,
  )) {
    const due = String(r.needed_date ?? '');
    if (!isYmd(due)) continue;
    const code = String(r.code ?? '').trim();
    const title = String(r.title ?? '').trim();
    const status = normalizeStatus(r.status);
    const urgent = r.urgency === 'urgent';
    const dept = String(r.department ?? '').trim();
    const requester = String(r.requester ?? '').trim();
    out.push({
      key: `admin-req-need:${r.id}:${due}`,
      fileId: r.file_id === null || r.file_id === undefined ? null : Number(r.file_id),
      fileName: String(r.fname ?? ''),
      fieldId: null,
      fieldName: '请购需求日',
      reminderId: null,
      title: `请购需用日：${code ? `${code} · ` : ''}${title}${urgent ? '（加急）' : ''}`,
      dueDate: due,
      remindDays: [3, 1],
      note: [REQUISITION_STATUS_LABEL[status], dept, requester ? `申请人 ${requester}` : ''].filter(Boolean).join(' · '),
    });
  }

  return out;
}

export function procurementSummary(store: Store, today = ymd()): ProcurementSummary {
  ensureProcurementSchema(store);
  const rows = store.all<Row>(
    'SELECT status, total_cents, currency, ordered_date, received_date, approved_at, created_at FROM admin_requisitions',
  );
  const monthPrefix = today.slice(0, 7);
  let quotingCount = 0;
  let approvedCount = 0;
  let orderedCount = 0;
  let receivedCount = 0;
  let monthTotalCents = 0;
  let totalCents = 0;
  const monthTotalByCurrency: Record<string, number> = {};
  const totalByCurrency: Record<string, number> = {};
  const addCur = (bag: Record<string, number>, cur: string, val: number) => {
    if (val <= 0) return;
    bag[cur] = (bag[cur] ?? 0) + val;
  };

  for (const r of rows) {
    const status = normalizeStatus(r.status);
    const cents = Math.max(0, Number(r.total_cents ?? 0));
    const cur = normalizeCurrency(r.currency);
    if (status === 'draft' || status === 'quoting') quotingCount++;
    else if (status === 'approved') approvedCount++;
    else if (status === 'ordered') orderedCount++;
    else if (status === 'received') receivedCount++;

    if (status === 'ordered' || status === 'received') {
      totalCents += cents;
      addCur(totalByCurrency, cur, cents);
    }
    if (status === 'approved' || status === 'ordered' || status === 'received') {
      const refDate =
        (status === 'received' && String(r.received_date ?? '').trim()) ||
        String(r.ordered_date ?? '').trim() ||
        (r.approved_at ? ymd(Number(r.approved_at)) : '') ||
        (r.created_at ? ymd(Number(r.created_at)) : '');
      if (refDate.startsWith(monthPrefix)) {
        monthTotalCents += cents;
        addCur(monthTotalByCurrency, cur, cents);
      }
    }
  }

  return {
    pendingCount: quotingCount + approvedCount,
    quotingCount,
    approvedCount,
    orderedCount,
    receivedCount,
    monthTotalCents,
    totalCents,
    currency: 'CNY',
    byCurrency: { ...monthTotalByCurrency },
    monthTotalByCurrency,
    totalByCurrency,
    totalCount: rows.length,
  };
}

export function exportRequisitionsCsv(store: Store, filter: RequisitionFilter = {}): string {
  const list = listRequisitions(store, filter);
  const headers = [
    '请购单号',
    '标题',
    '状态',
    '紧急度',
    '申请人',
    '部门',
    '需用日期',
    '明细分项',
    '报价数',
    '选定供应商',
    '采购金额',
    '币种',
    '审批人',
    '下单日期',
    '预计到货',
    '验收日期',
    '验收人',
    '备注',
  ];
  const rows = list.map((r) => {
    const chosen = (r.chosenQuoteId ? r.quotes.find((q) => q.id === r.chosenQuoteId) : undefined) ?? r.quotes.find((q) => q.selected);
    const itemText = r.items
      .map((it) => `${it.name}${it.spec ? `(${it.spec})` : ''}×${it.qty}${it.unit}`)
      .join('; ');
    return [
      r.code,
      r.title,
      REQUISITION_STATUS_LABEL[r.status] ?? r.status,
      REQUISITION_URGENCY_LABEL[r.urgency] ?? r.urgency,
      r.requester,
      r.department,
      r.neededDate,
      itemText,
      r.quotes.length,
      chosen?.vendor ?? '',
      (r.totalCents / 100).toFixed(2),
      r.currency,
      r.approver,
      r.orderedDate,
      r.expectedDelivery,
      r.receivedDate,
      r.receiver,
      r.note,
    ];
  });
  const lines = [headers.map(csvCell).join(','), ...rows.map((row) => row.map(csvCell).join(','))];
  return `\uFEFF${lines.join('\n')}`;
}
