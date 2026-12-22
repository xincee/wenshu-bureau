import { randomUUID } from 'node:crypto';
import type { SqlValue } from 'sql.js';
import { addDays, isYmd, ymd } from './calendar';
import { formCatalog, newForm, type Company, type FormDraft } from './company-form';
import type { ReminderSource } from './reminders';
import type { Store } from './store';

/**
 * Module 3: Expense Claims, Travel Advances & Invoice Deduplication
 * (费用报销、差旅备用金与发票查重台账).
 *
 * Additive-only SQLite schema (keeps Store SCHEMA_VERSION = 4).
 */

export const SCHEMA_EXPENSES = `
CREATE TABLE IF NOT EXISTS admin_advances (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL DEFAULT '',
  applicant TEXT NOT NULL DEFAULT '',
  emp_code TEXT DEFAULT '',
  department TEXT DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'travel',
  purpose TEXT DEFAULT '',
  amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'CNY',
  issued_date TEXT DEFAULT '',
  expected_settle_date TEXT DEFAULT '',
  settled_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open',
  form_key TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_admin_advances_status ON admin_advances(status);
CREATE INDEX IF NOT EXISTS ix_admin_advances_applicant ON admin_advances(applicant);

CREATE TABLE IF NOT EXISTS admin_expenses (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL DEFAULT '',
  applicant TEXT NOT NULL DEFAULT '',
  emp_code TEXT DEFAULT '',
  department TEXT DEFAULT '',
  category TEXT NOT NULL DEFAULT 'other',
  title TEXT NOT NULL DEFAULT '',
  total_cents INTEGER NOT NULL DEFAULT 0,
  offset_advance_id INTEGER,
  offset_cents INTEGER NOT NULL DEFAULT 0,
  net_pay_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'CNY',
  status TEXT NOT NULL DEFAULT 'draft',
  claim_date TEXT DEFAULT '',
  paid_date TEXT DEFAULT '',
  approver TEXT DEFAULT '',
  form_key TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_admin_expenses_status ON admin_expenses(status);
CREATE INDEX IF NOT EXISTS ix_admin_expenses_claim_date ON admin_expenses(claim_date);
CREATE INDEX IF NOT EXISTS ix_admin_expenses_advance ON admin_expenses(offset_advance_id);

CREATE TABLE IF NOT EXISTS admin_expense_items (
  id INTEGER PRIMARY KEY,
  expense_id INTEGER NOT NULL,
  item_date TEXT DEFAULT '',
  fee_type TEXT DEFAULT '',
  description TEXT DEFAULT '',
  amount_cents INTEGER NOT NULL DEFAULT 0,
  invoice_id TEXT DEFAULT '',
  invoice_no TEXT DEFAULT '',
  file_id INTEGER,
  file_name TEXT DEFAULT '',
  note TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_admin_expense_items_expense ON admin_expense_items(expense_id);
CREATE INDEX IF NOT EXISTS ix_admin_expense_items_invoice_id ON admin_expense_items(invoice_id);
CREATE INDEX IF NOT EXISTS ix_admin_expense_items_invoice_no ON admin_expense_items(invoice_no);
CREATE INDEX IF NOT EXISTS ix_admin_expense_items_file ON admin_expense_items(file_id);
`;

export type AdvanceKind = 'travel' | 'petty_cash' | 'loan';
export type AdvanceStatus = 'draft' | 'open' | 'partial' | 'settled';
export type ExpenseCategory = 'travel' | 'entertainment' | 'office' | 'logistics' | 'vehicle' | 'exhibition' | 'other';
export type ExpenseStatus = 'draft' | 'submitted' | 'approved' | 'paid' | 'rejected';

export const ADVANCE_KINDS: readonly AdvanceKind[] = ['travel', 'petty_cash', 'loan'];
export const ADVANCE_STATUSES: readonly AdvanceStatus[] = ['draft', 'open', 'partial', 'settled'];
export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = [
  'travel',
  'entertainment',
  'office',
  'logistics',
  'vehicle',
  'exhibition',
  'other',
];
export const EXPENSE_STATUSES: readonly ExpenseStatus[] = ['draft', 'submitted', 'approved', 'paid', 'rejected'];

export const ADVANCE_KIND_LABEL: Record<AdvanceKind, string> = {
  travel: '差旅备用金',
  petty_cash: '日常备用金',
  loan: '个人借款',
};

export const ADVANCE_STATUS_LABEL: Record<AdvanceStatus, string> = {
  draft: '草稿',
  open: '未核销',
  partial: '部分冲账',
  settled: '已结清',
};

export const EXPENSE_CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  travel: '差旅交通',
  entertainment: '业务招待',
  office: '办公行政',
  logistics: '快递物流',
  vehicle: '车辆油路',
  exhibition: '展会市场',
  other: '其他费用',
};

export const EXPENSE_STATUS_LABEL: Record<ExpenseStatus, string> = {
  draft: '草稿',
  submitted: '待审批',
  approved: '已批准',
  paid: '已付款',
  rejected: '已驳回',
};

export interface AdminAdvance {
  id: number;
  code: string;
  applicant: string;
  empCode: string;
  department: string;
  kind: AdvanceKind;
  purpose: string;
  amountCents: number;
  settledCents: number;
  remainingCents: number;
  currency: string;
  issuedDate: string;
  expectedSettleDate: string;
  status: AdvanceStatus;
  formKey: string;
  note: string;
  createdAt: number;
  updatedAt: number;
}

export interface AdvanceInput {
  id?: number;
  code?: string;
  applicant: string;
  empCode?: string;
  department?: string;
  kind?: AdvanceKind;
  purpose?: string;
  amountCents: number;
  currency?: string;
  issuedDate?: string;
  expectedSettleDate?: string;
  settledCents?: number;
  status?: AdvanceStatus;
  formKey?: string;
  note?: string;
}

export interface AdvanceFilter {
  q?: string;
  status?: AdvanceStatus | '';
  kind?: AdvanceKind | '';
  applicant?: string;
  department?: string;
  onlyOpen?: boolean;
}

export interface AdminExpenseItem {
  id: number;
  expenseId: number;
  itemDate: string;
  feeType: string;
  description: string;
  amountCents: number;
  invoiceId: string;
  invoiceNo: string;
  fileId: number | null;
  fileName: string;
  note: string;
}

export interface ExpenseItemInput {
  id?: number;
  itemDate?: string;
  feeType?: string;
  description?: string;
  amountCents: number;
  invoiceId?: string;
  invoiceNo?: string;
  fileId?: number | null;
  note?: string;
}

export interface AdminExpense {
  id: number;
  code: string;
  applicant: string;
  empCode: string;
  department: string;
  category: ExpenseCategory;
  title: string;
  totalCents: number;
  offsetAdvanceId: number | null;
  offsetAdvanceCode: string;
  offsetCents: number;
  netPayCents: number;
  currency: string;
  status: ExpenseStatus;
  claimDate: string;
  paidDate: string;
  approver: string;
  formKey: string;
  note: string;
  createdAt: number;
  updatedAt: number;
  items: AdminExpenseItem[];
}

export interface ExpenseInput {
  id?: number;
  code?: string;
  applicant: string;
  empCode?: string;
  department?: string;
  category?: ExpenseCategory;
  title: string;
  offsetAdvanceId?: number | null;
  offsetCents?: number;
  currency?: string;
  status?: ExpenseStatus;
  claimDate?: string;
  paidDate?: string;
  approver?: string;
  formKey?: string;
  note?: string;
  items: ExpenseItemInput[];
}

export interface ExpenseFilter {
  q?: string;
  status?: ExpenseStatus | '';
  category?: ExpenseCategory | '';
  department?: string;
  applicant?: string;
  month?: string;
  offsetAdvanceId?: number;
}

export interface ExpenseStatusOpts {
  approver?: string;
  paidDate?: string;
  note?: string;
}

export interface ExpenseCategoryBreakdown {
  category: ExpenseCategory;
  count: number;
  totalCents: number;
}

export interface ExpenseDepartmentBreakdown {
  department: string;
  count: number;
  totalCents: number;
}

export interface ExpenseSummary {
  month: string;
  monthTotalCents: number;
  monthPaidCents: number;
  monthNetPayCents: number;
  yearPaidCents: number;
  pendingApprovalCount: number;
  approvedUnpaidCount: number;
  openAdvanceCount: number;
  openAdvanceBalanceCents: number;
  byCurrency: Record<string, number>;
  monthTotalByCurrency: Record<string, number>;
  monthPaidByCurrency: Record<string, number>;
  monthNetPayByCurrency: Record<string, number>;
  yearPaidByCurrency: Record<string, number>;
  openAdvanceBalanceByCurrency: Record<string, number>;
  categoryByCurrency?: Record<string, Record<string, number>>;
  departmentByCurrency?: Record<string, Record<string, number>>;
  byCategory: ExpenseCategoryBreakdown[];
  byDepartment: ExpenseDepartmentBreakdown[];
}

type Row = Record<string, SqlValue>;

const clean = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);

function tableExists(store: Store, name: string): boolean {
  return Boolean(store.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [name]));
}

export function ensureExpensesSchema(store: Store): void {
  store.db.exec(SCHEMA_EXPENSES);
  const cols = store.all<{ name: string }>('PRAGMA table_info(admin_expense_items)');
  if (!cols.some((c) => c.name === 'file_name')) {
    store.db.exec("ALTER TABLE admin_expense_items ADD COLUMN file_name TEXT DEFAULT ''");
  }
}

export function unlinkExpenseFiles(store: Store, fileIds: number[]): void {
  if (!fileIds.length || !tableExists(store, 'admin_expense_items')) return;
  for (const id of fileIds) {
    const num = Number(id);
    if (!Number.isFinite(num) || num <= 0) continue;
    store.db.run(
      'UPDATE admin_expense_items SET file_name = COALESCE((SELECT name FROM files WHERE id = ?), file_name), file_id = NULL WHERE file_id = ?',
      [num, num],
    );
  }
}

export function normalizeInvoiceNo(raw: unknown): string {
  return String(raw ?? '').trim().replace(/\s+/g, '').toUpperCase().slice(0, 80);
}

function normalizeCurrency(raw: unknown): string {
  const s = clean(raw, 12).toUpperCase();
  return s || 'CNY';
}

export function currencySymbol(cur: string): string {
  switch (normalizeCurrency(cur)) {
    case 'CNY':
    case 'RMB':
    case 'JPY':
      return '¥';
    case 'USD':
      return '$';
    case 'EUR':
      return '€';
    case 'HKD':
      return 'HK$';
    case 'GBP':
      return '£';
    default:
      return `${normalizeCurrency(cur)} `;
  }
}

function formatMoney(cents: number, cur = 'CNY'): string {
  return `${currencySymbol(cur)}${formatYuan(cents)}`;
}

function normalizeDate(raw: unknown, label: string): string {
  const s = clean(raw, 20);
  if (!s) return '';
  if (!isYmd(s)) throw new Error(`${label}格式不正确（应为 YYYY-MM-DD，例如 2026-12-31）`);
  return s;
}

function normalizeCents(raw: unknown, label: string, allowZero = false): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) throw new Error(`${label}必须是有效数字`);
  if (allowZero ? n < 0 : n <= 0) {
    throw new Error(allowZero ? `${label}不能为负数` : `${label}必须大于 0`);
  }
  return n;
}

function normalizeAdvanceKind(raw: unknown): AdvanceKind {
  return raw === 'petty_cash' || raw === 'loan' ? raw : 'travel';
}

function normalizeAdvanceStatus(raw: unknown): AdvanceStatus {
  if (raw === 'draft' || raw === 'partial' || raw === 'settled') return raw;
  return 'open';
}

function normalizeExpenseCategory(raw: unknown): ExpenseCategory {
  if (typeof raw === 'string' && (EXPENSE_CATEGORIES as readonly string[]).includes(raw)) {
    return raw as ExpenseCategory;
  }
  return 'other';
}

function normalizeExpenseStatus(raw: unknown): ExpenseStatus {
  if (typeof raw === 'string' && (EXPENSE_STATUSES as readonly string[]).includes(raw)) {
    return raw as ExpenseStatus;
  }
  return 'draft';
}

function resolveFileName(store: Store, fileId: number | null | undefined, fallback = ''): { fileId: number | null; fileName: string } {
  if (!fileId) return { fileId: null, fileName: '' };
  const row = store.get<Row>('SELECT name FROM files WHERE id = ?', [fileId]);
  if (!row) return { fileId: null, fileName: fallback };
  return { fileId: Number(fileId), fileName: String(row.name ?? '') };
}

function computeAdvanceStatus(amountCents: number, settledCents: number, requestedStatus?: AdvanceStatus): AdvanceStatus {
  if (settledCents <= 0) {
    return requestedStatus === 'draft' ? 'draft' : 'open';
  }
  if (settledCents >= amountCents) return 'settled';
  return 'partial';
}

function nextSequenceCode(store: Store, table: 'admin_advances' | 'admin_expenses', prefix: 'ADV' | 'EXP', dateStr: string): string {
  const ym = (isYmd(dateStr) ? dateStr : ymd()).slice(0, 7).replace('-', '');
  const base = `${prefix}-${ym}-`;
  const rows = store.all<{ code: string }>(`SELECT code FROM ${table} WHERE code LIKE ?`, [`${base}%`]);
  let maxSeq = 0;
  for (const r of rows) {
    const suffix = String(r.code ?? '').slice(base.length);
    if (/^\d+$/.test(suffix)) {
      const n = Number(suffix);
      if (n > maxSeq) maxSeq = n;
    }
  }
  return `${base}${String(maxSeq + 1).padStart(3, '0')}`;
}

function formatYuan(cents: number): string {
  return (cents / 100).toFixed(2);
}

function mapAdvance(r: Row): AdminAdvance {
  const amountCents = Math.max(0, Math.round(Number(r.amount_cents ?? 0)));
  const settledCents = Math.max(0, Math.round(Number(r.settled_cents ?? 0)));
  return {
    id: Number(r.id),
    code: String(r.code ?? ''),
    applicant: String(r.applicant ?? ''),
    empCode: String(r.emp_code ?? ''),
    department: String(r.department ?? ''),
    kind: normalizeAdvanceKind(r.kind),
    purpose: String(r.purpose ?? ''),
    amountCents,
    settledCents,
    remainingCents: Math.max(0, amountCents - settledCents),
    currency: String(r.currency ?? 'CNY') || 'CNY',
    issuedDate: String(r.issued_date ?? ''),
    expectedSettleDate: String(r.expected_settle_date ?? ''),
    status: normalizeAdvanceStatus(r.status),
    formKey: String(r.form_key ?? ''),
    note: String(r.note ?? ''),
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  };
}

function mapExpenseItem(r: Row): AdminExpenseItem {
  return {
    id: Number(r.id),
    expenseId: Number(r.expense_id),
    itemDate: String(r.item_date ?? ''),
    feeType: String(r.fee_type ?? ''),
    description: String(r.description ?? ''),
    amountCents: Math.max(0, Math.round(Number(r.amount_cents ?? 0))),
    invoiceId: String(r.invoice_id ?? ''),
    invoiceNo: String(r.invoice_no ?? ''),
    fileId: r.file_id === null || r.file_id === undefined ? null : Number(r.file_id),
    fileName: String(r.live_fname ?? r.file_name ?? ''),
    note: String(r.note ?? ''),
  };
}

function mapExpense(r: Row, items: AdminExpenseItem[]): AdminExpense {
  return {
    id: Number(r.id),
    code: String(r.code ?? ''),
    applicant: String(r.applicant ?? ''),
    empCode: String(r.emp_code ?? ''),
    department: String(r.department ?? ''),
    category: normalizeExpenseCategory(r.category),
    title: String(r.title ?? ''),
    totalCents: Math.max(0, Math.round(Number(r.total_cents ?? 0))),
    offsetAdvanceId: r.offset_advance_id === null || r.offset_advance_id === undefined ? null : Number(r.offset_advance_id),
    offsetAdvanceCode: String(r.advance_code ?? ''),
    offsetCents: Math.max(0, Math.round(Number(r.offset_cents ?? 0))),
    netPayCents: Math.round(Number(r.net_pay_cents ?? 0)),
    currency: String(r.currency ?? 'CNY') || 'CNY',
    status: normalizeExpenseStatus(r.status),
    claimDate: String(r.claim_date ?? ''),
    paidDate: String(r.paid_date ?? ''),
    approver: String(r.approver ?? ''),
    formKey: String(r.form_key ?? ''),
    note: String(r.note ?? ''),
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
    items,
  };
}

function adjustAdvanceOffsetInTx(store: Store, advanceId: number, deltaCents: number, now: number): void {
  if (!advanceId || deltaCents === 0) return;
  const adv = store.get<Row>('SELECT * FROM admin_advances WHERE id = ?', [advanceId]);
  if (!adv) {
    if (deltaCents > 0) throw new Error('关联的备用金记录不存在');
    return;
  }
  const amountCents = Math.max(0, Math.round(Number(adv.amount_cents ?? 0)));
  const currentSettled = Math.max(0, Math.round(Number(adv.settled_cents ?? 0)));
  if (deltaCents > 0) {
    const currentStatus = normalizeAdvanceStatus(adv.status);
    if (currentStatus === 'draft') throw new Error('草稿状态的备用金不能用于冲账，请先发放为未核销状态');
    const remaining = Math.max(0, amountCents - currentSettled);
    if (deltaCents > remaining) {
      throw new Error(`冲账金额（¥${formatYuan(deltaCents)}）超过备用金剩余可冲余额（¥${formatYuan(remaining)}）`);
    }
  }
  const nextSettled = Math.max(0, Math.min(amountCents, currentSettled + deltaCents));
  const nextStatus = computeAdvanceStatus(amountCents, nextSettled);
  store.db.run(
    'UPDATE admin_advances SET settled_cents = ?, status = ?, updated_at = ? WHERE id = ?',
    [nextSettled, nextStatus, now, advanceId],
  );
}

function checkDuplicateInvoices(
  store: Store,
  items: { invoiceId: string; invoiceNo: string }[],
  excludeExpenseId?: number,
): void {
  const seenIds = new Set<string>();
  const seenNos = new Set<string>();
  for (const it of items) {
    const invId = clean(it.invoiceId, 120);
    const invNo = normalizeInvoiceNo(it.invoiceNo);
    if (invId) {
      if (seenIds.has(invId)) {
        throw new Error(`同一报销单内包含重复发票记录（ID: ${invId}），禁止重复报销`);
      }
      seenIds.add(invId);
    }
    if (invNo) {
      if (seenNos.has(invNo)) {
        throw new Error(`同一报销单内包含重复发票号（${invNo}），禁止重复报销`);
      }
      seenNos.add(invNo);
    }
  }
  if (!seenIds.size && !seenNos.size) return;

  const existing = store.all<{ expense_id: number; code: string; title: string; invoice_id: string; invoice_no: string }>(
    `SELECT i.expense_id, e.code, e.title, i.invoice_id, i.invoice_no
     FROM admin_expense_items i
     JOIN admin_expenses e ON e.id = i.expense_id
     WHERE e.status <> 'rejected'${excludeExpenseId ? ' AND e.id <> ?' : ''}`,
    excludeExpenseId ? [excludeExpenseId] : [],
  );

  for (const row of existing) {
    const existId = clean(row.invoice_id, 120);
    const existNo = normalizeInvoiceNo(row.invoice_no);
    if (existId && seenIds.has(existId)) {
      throw new Error(`发票（ID: ${existId}）已被报销单 ${row.code}${row.title ? `「${row.title}」` : ''} 使用，禁止重复报销`);
    }
    if (existNo && seenNos.has(existNo)) {
      throw new Error(`发票号 ${existNo} 已被报销单 ${row.code}${row.title ? `「${row.title}」` : ''} 使用，禁止重复报销`);
    }
  }
}

// ------------------------------------------------------------------ Advances

export function listAdvances(store: Store, filter: AdvanceFilter = {}): AdminAdvance[] {
  ensureExpensesSchema(store);
  let list = store
    .all<Row>('SELECT * FROM admin_advances ORDER BY updated_at DESC, id DESC')
    .map(mapAdvance);

  if (filter.status) list = list.filter((a) => a.status === filter.status);
  if (filter.onlyOpen) list = list.filter((a) => a.status === 'open' || a.status === 'partial');
  if (filter.kind) list = list.filter((a) => a.kind === filter.kind);
  if (filter.applicant?.trim()) {
    const target = filter.applicant.trim().toLowerCase();
    list = list.filter((a) => a.applicant.toLowerCase().includes(target));
  }
  if (filter.department?.trim()) {
    const dept = filter.department.trim().toLowerCase();
    list = list.filter((a) => a.department.toLowerCase().includes(dept));
  }
  const q = clean(filter.q).toLowerCase();
  if (q) {
    list = list.filter((a) =>
      [a.code, a.applicant, a.empCode, a.department, a.purpose, a.note, ADVANCE_KIND_LABEL[a.kind]]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }
  return list;
}

export function saveAdvance(store: Store, input: AdvanceInput): AdminAdvance {
  ensureExpensesSchema(store);
  const applicant = clean(input.applicant, 80);
  if (!applicant) throw new Error('借款/申请人不能为空');
  const amountCents = normalizeCents(input.amountCents, '借款金额', false);
  const empCode = clean(input.empCode, 40);
  const department = clean(input.department, 80);
  const kind = normalizeAdvanceKind(input.kind);
  const purpose = clean(input.purpose, 200);
  const currency = normalizeCurrency(input.currency);
  const issuedDate = normalizeDate(input.issuedDate, '发放日期') || ymd();
  const expectedSettleDate = normalizeDate(input.expectedSettleDate, '预计核销日');
  const formKey = clean(input.formKey, 120);
  const note = clean(input.note, 500);
  const now = Date.now();

  if (input.id) {
    const existing = store.get<Row>('SELECT * FROM admin_advances WHERE id = ?', [input.id]);
    if (!existing) throw new Error('备用金记录不存在');
    const currentSettled = Math.max(0, Math.round(Number(existing.settled_cents ?? 0)));
    const settledCents = input.settledCents === undefined ? currentSettled : normalizeCents(input.settledCents, '已冲账金额', true);
    if (amountCents < settledCents) {
      throw new Error(`借款金额（¥${formatYuan(amountCents)}）不能小于已冲账金额（¥${formatYuan(settledCents)}）`);
    }
    const code = clean(input.code, 40) || String(existing.code ?? '') || nextSequenceCode(store, 'admin_advances', 'ADV', issuedDate);
    const status = computeAdvanceStatus(amountCents, settledCents, input.status ?? normalizeAdvanceStatus(existing.status));
    store.run(
      `UPDATE admin_advances
       SET code=?, applicant=?, emp_code=?, department=?, kind=?, purpose=?, amount_cents=?, currency=?,
           issued_date=?, expected_settle_date=?, settled_cents=?, status=?, form_key=?, note=?, updated_at=?
       WHERE id=?`,
      [code, applicant, empCode, department, kind, purpose, amountCents, currency, issuedDate, expectedSettleDate, settledCents, status, formKey, note, now, input.id],
    );
    return mapAdvance(store.get<Row>('SELECT * FROM admin_advances WHERE id = ?', [input.id])!);
  }

  const settledCents = input.settledCents === undefined ? 0 : normalizeCents(input.settledCents, '已冲账金额', true);
  if (settledCents > amountCents) {
    throw new Error('已冲账金额不能超过借款总额');
  }
  const code = clean(input.code, 40) || nextSequenceCode(store, 'admin_advances', 'ADV', issuedDate);
  const status = computeAdvanceStatus(amountCents, settledCents, input.status ?? 'open');
  store.run(
    `INSERT INTO admin_advances (code, applicant, emp_code, department, kind, purpose, amount_cents, currency, issued_date, expected_settle_date, settled_cents, status, form_key, note, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [code, applicant, empCode, department, kind, purpose, amountCents, currency, issuedDate, expectedSettleDate, settledCents, status, formKey, note, now, now],
  );
  const id = store.lastId();
  return mapAdvance(store.get<Row>('SELECT * FROM admin_advances WHERE id = ?', [id])!);
}

export function settleAdvanceDirect(store: Store, id: number, amountCents: number, note?: string): AdminAdvance {
  ensureExpensesSchema(store);
  const existing = store.get<Row>('SELECT * FROM admin_advances WHERE id = ?', [id]);
  if (!existing) throw new Error('备用金记录不存在');
  const currentStatus = normalizeAdvanceStatus(existing.status);
  if (currentStatus === 'draft') throw new Error('草稿状态的备用金尚未发放，无法直接结清');

  const totalCents = Math.max(0, Math.round(Number(existing.amount_cents ?? 0)));
  const currentSettled = Math.max(0, Math.round(Number(existing.settled_cents ?? 0)));
  const remaining = Math.max(0, totalCents - currentSettled);
  if (remaining <= 0) throw new Error('该备用金已全部结清');

  const payCents = normalizeCents(amountCents, '退回/结清金额', false);
  const currency = normalizeCurrency(existing.currency);
  const sym = currency === 'CNY' || currency === 'RMB' ? '¥' : `${currency} `;
  if (payCents > remaining) {
    throw new Error(`结清金额（${sym}${formatYuan(payCents)}）超过未冲余额（${sym}${formatYuan(remaining)}）`);
  }

  const nextSettled = currentSettled + payCents;
  const nextStatus = computeAdvanceStatus(totalCents, nextSettled);
  const existingNote = String(existing.note ?? '').trim();
  const cleanNote = clean(note, 200);
  const entryNote = cleanNote ? `[现金结清 ${ymd()}] ${cleanNote}` : '';
  const mergedNote = entryNote
    ? (existingNote ? `${existingNote} | ${entryNote}` : entryNote).slice(0, 500)
    : existingNote;
  const now = Date.now();

  store.run(
    'UPDATE admin_advances SET settled_cents = ?, status = ?, note = ?, updated_at = ? WHERE id = ?',
    [nextSettled, nextStatus, mergedNote, now, id],
  );
  return mapAdvance(store.get<Row>('SELECT * FROM admin_advances WHERE id = ?', [id])!);
}

export function deleteAdvance(store: Store, id: number): void {
  ensureExpensesSchema(store);
  const activeRef = store.get<{ code: string; status: string }>(
    "SELECT code, status FROM admin_expenses WHERE offset_advance_id = ? AND status IN ('submitted', 'approved', 'paid') LIMIT 1",
    [id],
  );
  if (activeRef) {
    const label = activeRef.status === 'paid' ? '已付款报销单' : activeRef.status === 'approved' ? '已批准报销单' : '待审批报销单';
    throw new Error(`该备用金已被${label} ${activeRef.code} 冲账引用，无法删除`);
  }
  store.transaction(() => {
    store.db.run(
      'UPDATE admin_expenses SET offset_advance_id = NULL, offset_cents = 0, net_pay_cents = total_cents, updated_at = ? WHERE offset_advance_id = ?',
      [Date.now(), id],
    );
    store.db.run('DELETE FROM admin_advances WHERE id = ?', [id]);
  });
  store.touch();
}

// ------------------------------------------------------------------ Expenses

export function getExpense(store: Store, id: number): AdminExpense | null {
  ensureExpensesSchema(store);
  const row = store.get<Row>(
    `SELECT e.*, a.code AS advance_code
     FROM admin_expenses e
     LEFT JOIN admin_advances a ON a.id = e.offset_advance_id
     WHERE e.id = ?`,
    [id],
  );
  if (!row) return null;
  const items = store
    .all<Row>(
      `SELECT i.*, f.name AS live_fname
       FROM admin_expense_items i
       LEFT JOIN files f ON f.id = i.file_id
       WHERE i.expense_id = ?
       ORDER BY i.id ASC`,
      [id],
    )
    .map(mapExpenseItem);
  return mapExpense(row, items);
}

export function listExpenses(store: Store, filter: ExpenseFilter = {}): AdminExpense[] {
  ensureExpensesSchema(store);
  const itemRows = store.all<Row>(
    `SELECT i.*, f.name AS live_fname
     FROM admin_expense_items i
     LEFT JOIN files f ON f.id = i.file_id
     ORDER BY i.id ASC`,
  );
  const byExpense = new Map<number, AdminExpenseItem[]>();
  for (const r of itemRows) {
    const it = mapExpenseItem(r);
    const arr = byExpense.get(it.expenseId) ?? [];
    arr.push(it);
    byExpense.set(it.expenseId, arr);
  }

  let list = store
    .all<Row>(
      `SELECT e.*, a.code AS advance_code
       FROM admin_expenses e
       LEFT JOIN admin_advances a ON a.id = e.offset_advance_id
       ORDER BY e.claim_date DESC, e.updated_at DESC, e.id DESC`,
    )
    .map((r) => mapExpense(r, byExpense.get(Number(r.id)) ?? []));

  if (filter.status) list = list.filter((e) => e.status === filter.status);
  if (filter.category) list = list.filter((e) => e.category === filter.category);
  if (filter.department?.trim()) {
    const dept = filter.department.trim().toLowerCase();
    list = list.filter((e) => e.department.toLowerCase().includes(dept));
  }
  if (filter.applicant?.trim()) {
    const app = filter.applicant.trim().toLowerCase();
    list = list.filter((e) => e.applicant.toLowerCase().includes(app));
  }
  if (filter.month?.trim()) {
    const m = filter.month.trim();
    list = list.filter((e) => e.claimDate.startsWith(m));
  }
  if (filter.offsetAdvanceId) {
    list = list.filter((e) => e.offsetAdvanceId === filter.offsetAdvanceId);
  }
  const q = clean(filter.q).toLowerCase();
  if (q) {
    list = list.filter((e) =>
      [
        e.code,
        e.applicant,
        e.empCode,
        e.department,
        e.title,
        e.approver,
        e.offsetAdvanceCode,
        e.note,
        EXPENSE_CATEGORY_LABEL[e.category],
        ...e.items.map((it) => `${it.feeType} ${it.description} ${it.invoiceNo} ${it.fileName} ${it.note}`),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }
  return list;
}

export function saveExpense(store: Store, input: ExpenseInput): AdminExpense {
  ensureExpensesSchema(store);
  const applicant = clean(input.applicant, 80);
  if (!applicant) throw new Error('报销申请人不能为空');
  const title = clean(input.title, 200);
  if (!title) throw new Error('报销事由标题不能为空');

  const rawItems = Array.isArray(input.items) ? input.items : [];
  if (!rawItems.length) throw new Error('报销单至少需要一条费用明细');

  const normalizedItems = rawItems.map((it, idx) => {
    const amountCents = normalizeCents(it.amountCents, `第 ${idx + 1} 行金额`, false);
    const itemDate = normalizeDate(it.itemDate, `第 ${idx + 1} 行发生日期`);
    const feeType = clean(it.feeType, 60);
    const description = clean(it.description, 240);
    const invoiceId = clean(it.invoiceId, 120);
    const invoiceNo = normalizeInvoiceNo(it.invoiceNo);
    const { fileId, fileName } = resolveFileName(store, it.fileId);
    const note = clean(it.note, 300);
    return { itemDate, feeType, description, amountCents, invoiceId, invoiceNo, fileId, fileName, note };
  });

  const existing = input.id ? store.get<Row>('SELECT * FROM admin_expenses WHERE id = ?', [input.id]) : null;
  if (input.id && !existing) throw new Error('报销单不存在');

  const status: ExpenseStatus = input.status !== undefined
    ? normalizeExpenseStatus(input.status)
    : existing
      ? normalizeExpenseStatus(existing.status)
      : 'draft';

  if (status !== 'rejected') {
    checkDuplicateInvoices(store, normalizedItems, input.id);
  }

  const currency = normalizeCurrency(input.currency);
  const totalCents = normalizedItems.reduce((sum, it) => sum + it.amountCents, 0);
  const offsetAdvanceId = input.offsetAdvanceId ? Number(input.offsetAdvanceId) : null;
  let offsetCents = offsetAdvanceId ? normalizeCents(input.offsetCents ?? 0, '冲账金额', true) : 0;
  if (!offsetAdvanceId && input.offsetCents && Number(input.offsetCents) > 0) {
    throw new Error('填写冲账金额前请先选择要冲销的备用金');
  }
  if (offsetCents > totalCents) {
    throw new Error(`冲账金额（${formatMoney(offsetCents, currency)}）不能超过报销总额（${formatMoney(totalCents, currency)}）`);
  }

  const oldStatus: ExpenseStatus | null = existing ? normalizeExpenseStatus(existing.status) : null;
  const oldAdvanceId = existing?.offset_advance_id ? Number(existing.offset_advance_id) : null;
  const oldOffsetCents = existing ? Math.max(0, Math.round(Number(existing.offset_cents ?? 0))) : 0;

  if (offsetAdvanceId) {
    const adv = store.get<Row>('SELECT * FROM admin_advances WHERE id = ?', [offsetAdvanceId]);
    if (!adv) throw new Error('所选冲账备用金不存在');
    const advStatus = normalizeAdvanceStatus(adv.status);
    if (advStatus === 'draft') throw new Error('草稿状态的备用金不能用于冲账');
    const advCurrency = normalizeCurrency(adv.currency);
    if (advCurrency !== currency) {
      throw new Error(`不能用 ${advCurrency} 备用金（${String(adv.code ?? '')}）冲销 ${currency} 报销单，请保证币种一致`);
    }
    const advAmount = Math.max(0, Math.round(Number(adv.amount_cents ?? 0)));
    const advSettled = Math.max(0, Math.round(Number(adv.settled_cents ?? 0)));
    // If editing an already-paid expense bound to this same advance, credit back its old offset when checking ceiling.
    const effectiveSettled = oldStatus === 'paid' && oldAdvanceId === offsetAdvanceId
      ? Math.max(0, advSettled - oldOffsetCents)
      : advSettled;
    const maxOffset = Math.max(0, advAmount - effectiveSettled);
    if (offsetCents > maxOffset) {
      throw new Error(`冲账金额（${formatMoney(offsetCents, currency)}）超过该备用金剩余可冲余额（${formatMoney(maxOffset, currency)}）`);
    }
  } else {
    offsetCents = 0;
  }

  const netPayCents = totalCents - offsetCents;
  const empCode = clean(input.empCode, 40);
  const department = clean(input.department, 80);
  const category = normalizeExpenseCategory(input.category);
  const claimDate = normalizeDate(input.claimDate, '申请日期') || (existing ? String(existing.claim_date ?? '') : ymd()) || ymd();
  const paidDate = status === 'paid'
    ? (normalizeDate(input.paidDate, '付款日期') || (existing ? String(existing.paid_date ?? '') : '') || ymd())
    : normalizeDate(input.paidDate, '付款日期');
  const approver = clean(input.approver, 80);
  const formKey = clean(input.formKey, 120);
  const note = clean(input.note, 500);
  const code = clean(input.code, 40) || (existing ? String(existing.code ?? '') : '') || nextSequenceCode(store, 'admin_expenses', 'EXP', claimDate);
  const now = Date.now();

  let savedId = input.id ?? 0;

  store.transaction(() => {
    // Reverse previous paid advance offset before applying any new paid offset.
    if (oldStatus === 'paid' && oldAdvanceId && oldOffsetCents > 0) {
      adjustAdvanceOffsetInTx(store, oldAdvanceId, -oldOffsetCents, now);
    }

    if (existing) {
      store.db.run(
        `UPDATE admin_expenses
         SET code=?, applicant=?, emp_code=?, department=?, category=?, title=?, total_cents=?,
             offset_advance_id=?, offset_cents=?, net_pay_cents=?, currency=?, status=?,
             claim_date=?, paid_date=?, approver=?, form_key=?, note=?, updated_at=?
         WHERE id=?`,
        [
          code, applicant, empCode, department, category, title, totalCents,
          offsetAdvanceId, offsetCents, netPayCents, currency, status,
          claimDate, paidDate, approver, formKey, note, now, input.id!,
        ],
      );
      store.db.run('DELETE FROM admin_expense_items WHERE expense_id = ?', [input.id!]);
      savedId = input.id!;
    } else {
      store.db.run(
        `INSERT INTO admin_expenses (
           code, applicant, emp_code, department, category, title, total_cents,
           offset_advance_id, offset_cents, net_pay_cents, currency, status,
           claim_date, paid_date, approver, form_key, note, created_at, updated_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          code, applicant, empCode, department, category, title, totalCents,
          offsetAdvanceId, offsetCents, netPayCents, currency, status,
          claimDate, paidDate, approver, formKey, note, now, now,
        ],
      );
      savedId = store.lastId();
    }

    for (const it of normalizedItems) {
      store.db.run(
        `INSERT INTO admin_expense_items (expense_id, item_date, fee_type, description, amount_cents, invoice_id, invoice_no, file_id, file_name, note)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [savedId, it.itemDate, it.feeType, it.description, it.amountCents, it.invoiceId, it.invoiceNo, it.fileId, it.fileName, it.note],
      );
    }

    if (status === 'paid' && offsetAdvanceId && offsetCents > 0) {
      adjustAdvanceOffsetInTx(store, offsetAdvanceId, offsetCents, now);
    }
  });

  store.touch();
  return getExpense(store, savedId)!;
}

export function setExpenseStatus(
  store: Store,
  id: number,
  status: ExpenseStatus,
  opts: ExpenseStatusOpts = {},
): AdminExpense {
  ensureExpensesSchema(store);
  if (!(EXPENSE_STATUSES as readonly string[]).includes(status)) {
    throw new Error(`无效的报销单状态：${String(status)}`);
  }
  const existing = store.get<Row>('SELECT * FROM admin_expenses WHERE id = ?', [id]);
  if (!existing) throw new Error('报销单不存在');

  const oldStatus = normalizeExpenseStatus(existing.status);
  const offsetAdvanceId = existing.offset_advance_id ? Number(existing.offset_advance_id) : null;
  const offsetCents = Math.max(0, Math.round(Number(existing.offset_cents ?? 0)));

  if (oldStatus === 'rejected' && status !== 'rejected') {
    const items = store.all<{ invoice_id: string; invoice_no: string }>(
      'SELECT invoice_id, invoice_no FROM admin_expense_items WHERE expense_id = ?',
      [id],
    );
    checkDuplicateInvoices(
      store,
      items.map((it) => ({ invoiceId: String(it.invoice_id ?? ''), invoiceNo: String(it.invoice_no ?? '') })),
      id,
    );
  }

  const approver = opts.approver !== undefined ? clean(opts.approver, 80) : String(existing.approver ?? '');
  const note = opts.note !== undefined ? clean(opts.note, 500) : String(existing.note ?? '');
  let paidDate = String(existing.paid_date ?? '');
  if (status === 'paid') {
    paidDate = opts.paidDate !== undefined
      ? (normalizeDate(opts.paidDate, '付款日期') || ymd())
      : (paidDate || ymd());
  } else if (oldStatus === 'paid') {
    paidDate = opts.paidDate !== undefined ? normalizeDate(opts.paidDate, '付款日期') : '';
  }

  const now = Date.now();
  store.transaction(() => {
    if (oldStatus !== 'paid' && status === 'paid' && offsetAdvanceId && offsetCents > 0) {
      adjustAdvanceOffsetInTx(store, offsetAdvanceId, offsetCents, now);
    } else if (oldStatus === 'paid' && status !== 'paid' && offsetAdvanceId && offsetCents > 0) {
      adjustAdvanceOffsetInTx(store, offsetAdvanceId, -offsetCents, now);
    }
    store.db.run(
      'UPDATE admin_expenses SET status = ?, approver = ?, paid_date = ?, note = ?, updated_at = ? WHERE id = ?',
      [status, approver, paidDate, note, now, id],
    );
  });

  store.touch();
  return getExpense(store, id)!;
}

export function deleteExpense(store: Store, id: number): void {
  ensureExpensesSchema(store);
  const existing = store.get<Row>('SELECT * FROM admin_expenses WHERE id = ?', [id]);
  if (!existing) return;
  const oldStatus = normalizeExpenseStatus(existing.status);
  const offsetAdvanceId = existing.offset_advance_id ? Number(existing.offset_advance_id) : null;
  const offsetCents = Math.max(0, Math.round(Number(existing.offset_cents ?? 0)));
  const now = Date.now();

  store.transaction(() => {
    if (oldStatus === 'paid' && offsetAdvanceId && offsetCents > 0) {
      adjustAdvanceOffsetInTx(store, offsetAdvanceId, -offsetCents, now);
    }
    store.db.run('DELETE FROM admin_expense_items WHERE expense_id = ?', [id]);
    store.db.run('DELETE FROM admin_expenses WHERE id = ?', [id]);
  });
  store.touch();
}

export function buildExpenseFormDraft(store: Store, id: number, company: Company = { name: '', logo: '' }): FormDraft {
  ensureExpensesSchema(store);
  const exp = getExpense(store, id);
  if (!exp) throw new Error('报销单不存在');

  const targetTitle = exp.category === 'travel' ? '差旅费报销单' : '费用报销单';
  const spec = formCatalog.find((s) => s.title === targetTitle) ?? formCatalog[formCatalog.length - 1];
  const form = newForm(spec, company, randomUUID());

  const dates = exp.items.map((it) => it.itemDate).filter((d) => isYmd(d)).sort();
  const period = dates.length >= 2 && dates[0] !== dates[dates.length - 1]
    ? `${dates[0]} ~ ${dates[dates.length - 1]}`
    : (dates[0] ?? exp.claimDate ?? '');
  const receiptCount = exp.items.filter((it) => it.invoiceNo || it.invoiceId || it.fileId).length || exp.items.length;
  const reason = [exp.code, exp.title, exp.note].filter(Boolean).join(' · ');

  const fieldValues: Record<string, string> = {
    '申请人': exp.applicant,
    '部门': exp.department,
    '申请日期': exp.claimDate || ymd(),
    '出差地点': '',
    '出差期间': period,
    '出差事由': reason,
    '报销事由': reason,
    '票据张数': String(receiptCount),
    '所属项目': EXPENSE_CATEGORY_LABEL[exp.category] ?? '',
  };
  form.values = spec.fields.map((label) => fieldValues[label] ?? '');

  if (exp.items.length) {
    form.rows = exp.items.map((it) => {
      const desc = [it.description, it.invoiceNo ? `发票:${it.invoiceNo}` : '', it.note].filter(Boolean).join(' / ');
      return [
        it.feeType || EXPENSE_CATEGORY_LABEL[exp.category] || '费用',
        it.itemDate || exp.claimDate || '',
        desc,
        formatYuan(it.amountCents),
      ];
    });
  }
  return form;
}

export function setExpenseFormKey(store: Store, id: number, formKey: string): void {
  ensureExpensesSchema(store);
  store.run('UPDATE admin_expenses SET form_key = ?, updated_at = ? WHERE id = ?', [clean(formKey, 120), Date.now(), id]);
}

// ------------------------------------------------------------------ Summary, Reminders & CSV

export function expenseSummary(store: Store, month?: string): ExpenseSummary {
  ensureExpensesSchema(store);
  const targetMonth = month && /^\d{4}-\d{2}$/.test(month.trim()) ? month.trim() : ymd().slice(0, 7);
  const targetYear = targetMonth.slice(0, 4);

  const expenses = store.all<Row>('SELECT * FROM admin_expenses');
  let monthTotalCents = 0;
  let monthPaidCents = 0;
  let monthNetPayCents = 0;
  let yearPaidCents = 0;
  let pendingApprovalCount = 0;
  let approvedUnpaidCount = 0;

  const monthTotalByCurrency: Record<string, number> = {};
  const monthPaidByCurrency: Record<string, number> = {};
  const monthNetPayByCurrency: Record<string, number> = {};
  const yearPaidByCurrency: Record<string, number> = {};
  const openAdvanceBalanceByCurrency: Record<string, number> = {};
  const addCur = (bag: Record<string, number>, cur: string, val: number) => {
    if (val <= 0) return;
    bag[cur] = (bag[cur] ?? 0) + val;
  };

  const catMap = new Map<ExpenseCategory, { count: number; totalCents: number; byCurrency: Record<string, number> }>();
  const deptMap = new Map<string, { count: number; totalCents: number; byCurrency: Record<string, number> }>();

  for (const r of expenses) {
    const status = normalizeExpenseStatus(r.status);
    const total = Math.max(0, Math.round(Number(r.total_cents ?? 0)));
    const netPay = Math.round(Number(r.net_pay_cents ?? 0));
    const currency = normalizeCurrency(r.currency);
    const claimDate = String(r.claim_date ?? '');
    const paidDate = String(r.paid_date ?? '');
    const effectivePaidDate = paidDate || claimDate;

    if (status === 'submitted') pendingApprovalCount++;
    if (status === 'approved') approvedUnpaidCount++;

    if (status === 'paid') {
      if (effectivePaidDate.startsWith(targetYear)) {
        yearPaidCents += total;
        addCur(yearPaidByCurrency, currency, total);
      }
      if (effectivePaidDate.startsWith(targetMonth)) {
        monthPaidCents += total;
        addCur(monthPaidByCurrency, currency, total);
      }
    }

    if (status !== 'rejected' && claimDate.startsWith(targetMonth)) {
      monthTotalCents += total;
      monthNetPayCents += netPay;
      addCur(monthTotalByCurrency, currency, total);
      addCur(monthNetPayByCurrency, currency, Math.max(0, netPay));

      const cat = normalizeExpenseCategory(r.category);
      const cEntry = catMap.get(cat) ?? { count: 0, totalCents: 0, byCurrency: {} };
      cEntry.count++;
      cEntry.totalCents += total;
      addCur(cEntry.byCurrency, currency, total);
      catMap.set(cat, cEntry);

      const dept = clean(r.department, 80) || '未填部门';
      const dEntry = deptMap.get(dept) ?? { count: 0, totalCents: 0, byCurrency: {} };
      dEntry.count++;
      dEntry.totalCents += total;
      addCur(dEntry.byCurrency, currency, total);
      deptMap.set(dept, dEntry);
    }
  }

  let openAdvanceCount = 0;
  let openAdvanceBalanceCents = 0;
  for (const a of store.all<Row>("SELECT amount_cents, settled_cents, currency FROM admin_advances WHERE status IN ('open', 'partial')")) {
    const remain = Math.max(0, Math.round(Number(a.amount_cents ?? 0)) - Math.round(Number(a.settled_cents ?? 0)));
    const currency = normalizeCurrency(a.currency);
    openAdvanceCount++;
    openAdvanceBalanceCents += remain;
    addCur(openAdvanceBalanceByCurrency, currency, remain);
  }

  const byCategory: ExpenseCategoryBreakdown[] = [...catMap.entries()]
    .map(([category, v]) => ({ category, count: v.count, totalCents: v.totalCents }))
    .sort((a, b) => b.totalCents - a.totalCents || a.category.localeCompare(b.category));

  const byDepartment: ExpenseDepartmentBreakdown[] = [...deptMap.entries()]
    .map(([department, v]) => ({ department, count: v.count, totalCents: v.totalCents }))
    .sort((a, b) => b.totalCents - a.totalCents || a.department.localeCompare(b.department, 'zh'));

  const categoryByCurrency: Record<string, Record<string, number>> = {};
  for (const [k, v] of catMap.entries()) categoryByCurrency[k] = v.byCurrency;
  const departmentByCurrency: Record<string, Record<string, number>> = {};
  for (const [k, v] of deptMap.entries()) departmentByCurrency[k] = v.byCurrency;

  return {
    month: targetMonth,
    monthTotalCents,
    monthPaidCents,
    monthNetPayCents,
    yearPaidCents,
    pendingApprovalCount,
    approvedUnpaidCount,
    openAdvanceCount,
    openAdvanceBalanceCents,
    byCurrency: { ...monthTotalByCurrency },
    monthTotalByCurrency,
    monthPaidByCurrency,
    monthNetPayByCurrency,
    yearPaidByCurrency,
    openAdvanceBalanceByCurrency,
    categoryByCurrency,
    departmentByCurrency,
    byCategory,
    byDepartment,
  };
}

export function collectExpenseReminders(store: Store, _today = ymd()): ReminderSource[] {
  const out: ReminderSource[] = [];

  if (tableExists(store, 'admin_advances')) {
    for (const r of store.all<Row>(
      "SELECT id, code, applicant, department, purpose, amount_cents, settled_cents, currency, expected_settle_date FROM admin_advances WHERE status IN ('open', 'partial') AND expected_settle_date <> ''",
    )) {
      const due = String(r.expected_settle_date ?? '');
      if (!isYmd(due)) continue;
      const remaining = Math.max(0, Math.round(Number(r.amount_cents ?? 0)) - Math.round(Number(r.settled_cents ?? 0)));
      const currency = normalizeCurrency(r.currency);
      const code = String(r.code ?? '');
      const applicant = String(r.applicant ?? '');
      const note = [String(r.department ?? '').trim(), String(r.purpose ?? '').trim()].filter(Boolean).join(' · ');
      out.push({
        key: `admin-advance:${Number(r.id)}:${due}`,
        fileId: null,
        fileName: '',
        fieldId: null,
        fieldName: '备用金核销',
        reminderId: null,
        title: `备用金待核销：${applicant} · ${code}（未冲 ${formatMoney(remaining, currency)}）`,
        dueDate: due,
        remindDays: [7, 1, 0],
        note,
      });
    }
  }

  if (tableExists(store, 'admin_expenses')) {
    for (const r of store.all<Row>(
      "SELECT id, code, applicant, department, title, total_cents, currency, claim_date FROM admin_expenses WHERE status = 'submitted' AND claim_date <> ''",
    )) {
      const claimDate = String(r.claim_date ?? '');
      if (!isYmd(claimDate)) continue;
      const due = addDays(claimDate, 5);
      const code = String(r.code ?? '');
      const applicant = String(r.applicant ?? '');
      const title = String(r.title ?? '');
      const total = Math.max(0, Math.round(Number(r.total_cents ?? 0)));
      const currency = normalizeCurrency(r.currency);
      const note = [code, String(r.department ?? '').trim(), `申请日 ${claimDate}`].filter(Boolean).join(' · ');
      out.push({
        key: `admin-expense-pending:${Number(r.id)}:${due}`,
        fileId: null,
        fileName: '',
        fieldId: null,
        fieldName: '报销待审批',
        reminderId: null,
        title: `报销待审批：${applicant} · ${title || code}（${formatMoney(total, currency)}）`,
        dueDate: due,
        remindDays: [0],
        note,
      });
    }
  }

  return out;
}

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportExpensesCsv(store: Store, filter: ExpenseFilter = {}): string {
  const list = listExpenses(store, filter);
  const headers = [
    '单号',
    '申请日期',
    '申请人',
    '工号',
    '部门',
    '类别',
    '事由标题',
    '币种',
    '报销总额',
    '冲账备用金',
    '冲账金额',
    '净付金额',
    '状态',
    '审批人',
    '付款日期',
    '明细条数',
    '关联发票号',
    '备注',
  ];
  const lines = [headers.map(csvCell).join(',')];
  for (const e of list) {
    const invoiceNos = e.items.map((it) => it.invoiceNo).filter(Boolean).join(' / ');
    const row = [
      e.code,
      e.claimDate,
      e.applicant,
      e.empCode,
      e.department,
      EXPENSE_CATEGORY_LABEL[e.category] ?? e.category,
      e.title,
      e.currency,
      formatYuan(e.totalCents),
      e.offsetAdvanceCode,
      formatYuan(e.offsetCents),
      formatYuan(e.netPayCents),
      EXPENSE_STATUS_LABEL[e.status] ?? e.status,
      e.approver,
      e.paidDate,
      e.items.length,
      invoiceNos,
      e.note,
    ];
    lines.push(row.map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\n')}`;
}
