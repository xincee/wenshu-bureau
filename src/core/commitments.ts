import type { SqlValue } from 'sql.js';
import { daysBetween, isYmd, ymd } from './calendar';
import { normalizeRemindDays } from './fields';
import type { ReminderSource } from './reminders';
import type { Store } from './store';

/**
 * Recurring Commitments, Fleet & Compliance Calendar (周期性行政支出、公司车辆与合规续费台账).
 * - Tracks office/factory leases, company vehicles, SaaS/platform subscriptions,
 *   statutory compliance filings, utilities/courier bills, and insurance policies.
 * - Supports atomic period completion with date rollover (month-end clamping) and
 *   per-item expiry reminders that automatically re-arm under the new due date key.
 */

export type CommitmentCategory = 'lease' | 'vehicle' | 'subscription' | 'compliance' | 'utility' | 'insurance';
export type CommitmentCycle = 'monthly' | 'quarterly' | 'semiannual' | 'yearly' | 'once';
export type CommitmentStatus = 'active' | 'paused' | 'ended';

export const COMMITMENT_CATEGORIES: readonly CommitmentCategory[] = [
  'lease', 'vehicle', 'subscription', 'compliance', 'utility', 'insurance',
];

export const COMMITMENT_CATEGORY_LABEL: Record<CommitmentCategory, string> = {
  lease: '房租物业',
  vehicle: '公司车辆',
  subscription: '软件订阅',
  compliance: '证照年检',
  utility: '水电快递',
  insurance: '保险',
};

export const COMMITMENT_CYCLES: readonly CommitmentCycle[] = [
  'monthly', 'quarterly', 'semiannual', 'yearly', 'once',
];

export const COMMITMENT_CYCLE_LABEL: Record<CommitmentCycle, string> = {
  monthly: '按月',
  quarterly: '按季',
  semiannual: '每半年',
  yearly: '按年',
  once: '一次性',
};

export const COMMITMENT_STATUSES: readonly CommitmentStatus[] = ['active', 'paused', 'ended'];

export const COMMITMENT_STATUS_LABEL: Record<CommitmentStatus, string> = {
  active: '生效中',
  paused: '已暂停',
  ended: '已终止',
};

export const DEFAULT_COMMITMENT_REMIND_DAYS: readonly number[] = [30, 7, 1];

export interface CommitmentMeta {
  /** Vehicle extras */
  plateNo?: string;
  insuranceCo?: string;
  mileageKm?: number;
  /** Lease extras */
  address?: string;
  depositCents?: number;
  /** Compliance extras */
  regNo?: string;
  authority?: string;
}

export interface Commitment {
  id: number;
  category: CommitmentCategory;
  title: string;
  vendor: string;
  accountRef: string;
  owner: string;
  cycle: CommitmentCycle;
  amountCents: number;
  currency: string;
  nextDueDate: string;
  remindDays: number[];
  status: CommitmentStatus;
  meta: CommitmentMeta;
  fileId: number | null;
  fileName: string;
  note: string;
  createdAt: number;
  updatedAt: number;
}

export interface CommitmentInput {
  id?: number;
  category?: CommitmentCategory;
  title: string;
  vendor?: string;
  accountRef?: string;
  owner?: string;
  cycle?: CommitmentCycle;
  amountCents?: number;
  currency?: string;
  nextDueDate?: string;
  remindDays?: number[] | string;
  status?: CommitmentStatus;
  meta?: CommitmentMeta;
  fileId?: number | null;
  note?: string;
}

export interface CommitmentFilter {
  q?: string;
  category?: CommitmentCategory | '';
  status?: CommitmentStatus | '';
  cycle?: CommitmentCycle | '';
  owner?: string;
  dueWithinDays?: number;
  overdueOnly?: boolean;
  today?: string;
}

export interface CommitmentLog {
  id: number;
  commitmentId: number;
  commitmentTitle: string;
  commitmentCategory: CommitmentCategory;
  periodDueDate: string;
  completedDate: string;
  amountCents: number;
  currency: string;
  handler: string;
  fileId: number | null;
  fileName: string;
  note: string;
  createdAt: number;
}

export interface CompleteCommitmentInput {
  commitmentId: number;
  completedDate?: string;
  amountCents?: number;
  handler?: string;
  fileId?: number | null;
  note?: string;
}

export interface CompleteCommitmentResult {
  commitment: Commitment;
  log: CommitmentLog;
  previousDueDate: string;
  nextDueDate: string;
}

export interface CommitmentsSummary {
  monthlyFixedBurnCents: number;
  monthlyBurnByCurrency: Record<string, number>;
  due30Count: number;
  due30Cents: number;
  due30ByCurrency: Record<string, number>;
  overdueCount: number;
  overdueCents: number;
  overdueByCurrency: Record<string, number>;
  activeCount: number;
  pausedCount: number;
  endedCount: number;
  totalCount: number;
}

export const SCHEMA_COMMITMENTS = `
CREATE TABLE IF NOT EXISTS admin_commitments (
  id INTEGER PRIMARY KEY,
  category TEXT NOT NULL DEFAULT 'subscription',
  title TEXT NOT NULL,
  vendor TEXT DEFAULT '',
  account_ref TEXT DEFAULT '',
  owner TEXT DEFAULT '',
  cycle TEXT NOT NULL DEFAULT 'monthly',
  amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'CNY',
  next_due_date TEXT DEFAULT '',
  remind_days TEXT DEFAULT '[30,7,1]',
  status TEXT NOT NULL DEFAULT 'active',
  meta_json TEXT DEFAULT '{}',
  file_id INTEGER,
  file_name TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_commitment_logs (
  id INTEGER PRIMARY KEY,
  commitment_id INTEGER NOT NULL,
  period_due_date TEXT DEFAULT '',
  completed_date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'CNY',
  handler TEXT DEFAULT '',
  file_id INTEGER,
  file_name TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_commitments_status_due ON admin_commitments(status, next_due_date);
CREATE INDEX IF NOT EXISTS ix_commitments_category ON admin_commitments(category);
CREATE INDEX IF NOT EXISTS ix_commitment_logs_cid ON admin_commitment_logs(commitment_id, completed_date);
`;

export function ensureCommitmentsSchema(store: Store): void {
  store.db.exec(SCHEMA_COMMITMENTS);
}

type Row = Record<string, SqlValue>;

const clean = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);

function tableExists(store: Store, name: string): boolean {
  const row = store.get<Row>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [name]);
  return Boolean(row?.name);
}

function normalizeCategory(v: unknown, strict = false): CommitmentCategory {
  const s = String(v ?? '').trim();
  if (!s) return 'subscription';
  if ((COMMITMENT_CATEGORIES as readonly string[]).includes(s)) return s as CommitmentCategory;
  if (strict) throw new Error(`不支持的台账类别：${s}`);
  return 'subscription';
}

function normalizeCycle(v: unknown, strict = false): CommitmentCycle {
  const s = String(v ?? '').trim();
  if (!s) return 'monthly';
  if ((COMMITMENT_CYCLES as readonly string[]).includes(s)) return s as CommitmentCycle;
  if (strict) throw new Error(`不支持的周期类型：${s}`);
  return 'monthly';
}

function normalizeStatus(v: unknown, strict = false): CommitmentStatus {
  const s = String(v ?? '').trim();
  if (!s) return 'active';
  if ((COMMITMENT_STATUSES as readonly string[]).includes(s)) return s as CommitmentStatus;
  if (strict) throw new Error(`不支持的台账状态：${s}`);
  return 'active';
}

function normalizeAmountCents(v: unknown, label = '金额'): number {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${label}必须为非负数字`);
  return Math.round(n);
}

function normalizeCurrency(v: unknown): string {
  const s = clean(v, 10).toUpperCase();
  return s || 'CNY';
}

function normalizeDateField(raw: unknown, label: string): string {
  const s = clean(raw, 20);
  if (!s) return '';
  if (!isYmd(s)) throw new Error(`${label}格式不正确（应为 YYYY-MM-DD）`);
  return s;
}

function parseRemindDays(raw: unknown): number[] {
  try {
    const parsed = typeof raw === 'string' && raw.trim().startsWith('[') ? JSON.parse(raw) : raw;
    const days = normalizeRemindDays(parsed);
    return days.length ? days : [...DEFAULT_COMMITMENT_REMIND_DAYS];
  } catch {
    return [...DEFAULT_COMMITMENT_REMIND_DAYS];
  }
}

function sanitizeMeta(raw: unknown): CommitmentMeta {
  if (!raw || typeof raw !== 'object') return {};
  const src = raw as Record<string, unknown>;
  const out: CommitmentMeta = {};
  const plateNo = clean(src.plateNo, 40);
  if (plateNo) out.plateNo = plateNo;
  const insuranceCo = clean(src.insuranceCo, 80);
  if (insuranceCo) out.insuranceCo = insuranceCo;
  if (src.mileageKm !== undefined && src.mileageKm !== null && src.mileageKm !== '') {
    const m = Number(src.mileageKm);
    if (Number.isFinite(m) && m >= 0) out.mileageKm = Math.round(m);
  }
  const address = clean(src.address, 200);
  if (address) out.address = address;
  if (src.depositCents !== undefined && src.depositCents !== null && src.depositCents !== '') {
    const d = Number(src.depositCents);
    if (Number.isFinite(d) && d >= 0) out.depositCents = Math.round(d);
  }
  const regNo = clean(src.regNo, 80);
  if (regNo) out.regNo = regNo;
  const authority = clean(src.authority, 120);
  if (authority) out.authority = authority;
  return out;
}

function parseMetaJson(raw: unknown): CommitmentMeta {
  if (!raw) return {};
  try {
    return sanitizeMeta(JSON.parse(String(raw)));
  } catch {
    return {};
  }
}

function resolveFileName(store: Store, fileId: number | null | undefined, fallback = ''): { fileId: number | null; fileName: string } {
  if (!fileId) return { fileId: null, fileName: '' };
  const row = store.get<Row>('SELECT name FROM files WHERE id = ?', [fileId]);
  if (!row) return { fileId: null, fileName: fallback };
  return { fileId: Number(fileId), fileName: String(row.name ?? '') };
}

function formatCents(cents: number, currency: string): string {
  const val = (cents / 100).toFixed(2);
  if (currency === 'CNY') return `¥${val}`;
  return `${currency} ${val}`;
}

export function formatCommitmentMetaSummary(meta: CommitmentMeta): string {
  const parts: string[] = [];
  if (meta.plateNo) parts.push(`车牌 ${meta.plateNo}`);
  if (meta.insuranceCo) parts.push(`承保 ${meta.insuranceCo}`);
  if (typeof meta.mileageKm === 'number') parts.push(`里程 ${meta.mileageKm}km`);
  if (meta.address) parts.push(`地址 ${meta.address}`);
  if (typeof meta.depositCents === 'number') parts.push(`押金 ¥${(meta.depositCents / 100).toFixed(2)}`);
  if (meta.regNo) parts.push(`证号 ${meta.regNo}`);
  if (meta.authority) parts.push(`机关 ${meta.authority}`);
  return parts.join(' / ');
}

/** Add `months` calendar months to a YYYY-MM-DD date, clamping to the target month's last day (e.g. Jan 31 -> Feb 28). */
export function addMonthsClamped(date: string, months: number): string {
  if (!isYmd(date)) throw new Error('日期格式不正确（应为 YYYY-MM-DD）');
  const [y, m, d] = date.split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const targetDay = Math.min(d, lastDay);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${String(targetYear).padStart(4, '0')}-${p(targetMonthIndex + 1)}-${p(targetDay)}`;
}

/** Compute the next period due date for a commitment cycle. */
export function advanceCommitmentDate(baseDate: string, cycle: CommitmentCycle): string {
  switch (cycle) {
    case 'monthly':
      return addMonthsClamped(baseDate, 1);
    case 'quarterly':
      return addMonthsClamped(baseDate, 3);
    case 'semiannual':
      return addMonthsClamped(baseDate, 6);
    case 'yearly':
      return addMonthsClamped(baseDate, 12);
    case 'once':
      return baseDate;
  }
}

function monthlyDivisor(cycle: CommitmentCycle): number {
  switch (cycle) {
    case 'monthly':
      return 1;
    case 'quarterly':
      return 3;
    case 'semiannual':
      return 6;
    case 'yearly':
      return 12;
    case 'once':
      return 0;
  }
}

function mapCommitmentRow(r: Row): Commitment {
  return {
    id: Number(r.id),
    category: normalizeCategory(r.category),
    title: String(r.title ?? ''),
    vendor: String(r.vendor ?? ''),
    accountRef: String(r.account_ref ?? ''),
    owner: String(r.owner ?? ''),
    cycle: normalizeCycle(r.cycle),
    amountCents: Number(r.amount_cents ?? 0),
    currency: normalizeCurrency(r.currency),
    nextDueDate: String(r.next_due_date ?? ''),
    remindDays: parseRemindDays(r.remind_days),
    status: normalizeStatus(r.status),
    meta: parseMetaJson(r.meta_json),
    fileId: r.file_id === null || r.file_id === undefined ? null : Number(r.file_id),
    fileName: String(r.live_fname ?? r.file_name ?? ''),
    note: String(r.note ?? ''),
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  };
}

function mapLogRow(r: Row): CommitmentLog {
  return {
    id: Number(r.id),
    commitmentId: Number(r.commitment_id),
    commitmentTitle: String(r.commitment_title ?? ''),
    commitmentCategory: normalizeCategory(r.commitment_category),
    periodDueDate: String(r.period_due_date ?? ''),
    completedDate: String(r.completed_date ?? ''),
    amountCents: Number(r.amount_cents ?? 0),
    currency: normalizeCurrency(r.currency),
    handler: String(r.handler ?? ''),
    fileId: r.file_id === null || r.file_id === undefined ? null : Number(r.file_id),
    fileName: String(r.live_fname ?? r.file_name ?? ''),
    note: String(r.note ?? ''),
    createdAt: Number(r.created_at ?? 0),
  };
}

export function unlinkCommitmentFiles(store: Store, fileIds: number[]): void {
  if (!fileIds.length) return;
  const hasCommitments = tableExists(store, 'admin_commitments');
  const hasLogs = tableExists(store, 'admin_commitment_logs');
  if (!hasCommitments && !hasLogs) return;
  for (const id of fileIds) {
    if (hasCommitments) {
      store.db.run(
        'UPDATE admin_commitments SET file_name = COALESCE((SELECT name FROM files WHERE id = ?), file_name), file_id = NULL WHERE file_id = ?',
        [id, id],
      );
    }
    if (hasLogs) {
      store.db.run(
        'UPDATE admin_commitment_logs SET file_name = COALESCE((SELECT name FROM files WHERE id = ?), file_name), file_id = NULL WHERE file_id = ?',
        [id, id],
      );
    }
  }
  store.touch();
}

export function collectCommitmentReminders(store: Store, _today = ymd()): ReminderSource[] {
  if (!tableExists(store, 'admin_commitments')) return [];
  const out: ReminderSource[] = [];
  const rows = store.all<Row>(
    `SELECT c.*, f.name AS live_fname
     FROM admin_commitments c
     LEFT JOIN files f ON f.id = c.file_id
     WHERE c.status = 'active' AND c.next_due_date <> ''`,
  );
  for (const r of rows) {
    const due = String(r.next_due_date ?? '').trim();
    if (!isYmd(due)) continue;
    const id = Number(r.id);
    const category = normalizeCategory(r.category);
    const cycle = normalizeCycle(r.cycle);
    const title = String(r.title ?? '').trim();
    const vendor = String(r.vendor ?? '').trim();
    const owner = String(r.owner ?? '').trim();
    const amountCents = Number(r.amount_cents ?? 0);
    const currency = normalizeCurrency(r.currency);
    const remindDays = parseRemindDays(r.remind_days);
    const meta = parseMetaJson(r.meta_json);
    const metaSummary = formatCommitmentMetaSummary(meta);
    const rowNote = String(r.note ?? '').trim();

    const noteParts = [
      COMMITMENT_CYCLE_LABEL[cycle],
      amountCents > 0 ? formatCents(amountCents, currency) : '',
      owner ? `负责人 ${owner}` : '',
      metaSummary,
      rowNote,
    ].filter(Boolean);

    out.push({
      key: `admin-commit:${id}:${due}`,
      fileId: r.file_id === null || r.file_id === undefined ? null : Number(r.file_id),
      fileName: String(r.live_fname ?? r.file_name ?? ''),
      fieldId: null,
      fieldName: '周期台账',
      reminderId: null,
      title: `${COMMITMENT_CATEGORY_LABEL[category]}到期：${title}${vendor ? `（${vendor}）` : ''}`,
      dueDate: due,
      remindDays,
      note: noteParts.join(' · '),
    });
  }
  return out;
}

export function listCommitments(store: Store, filter: CommitmentFilter = {}): Commitment[] {
  ensureCommitmentsSchema(store);
  let rows = store
    .all<Row>(
      `SELECT c.*, f.name AS live_fname
       FROM admin_commitments c
       LEFT JOIN files f ON f.id = c.file_id`,
    )
    .map(mapCommitmentRow);

  if (filter.category) {
    rows = rows.filter((c) => c.category === filter.category);
  }
  if (filter.status) {
    rows = rows.filter((c) => c.status === filter.status);
  }
  if (filter.cycle) {
    rows = rows.filter((c) => c.cycle === filter.cycle);
  }
  if (filter.owner?.trim()) {
    const ow = filter.owner.trim().toLowerCase();
    rows = rows.filter((c) => c.owner.toLowerCase().includes(ow));
  }
  const refToday = isYmd(filter.today) ? filter.today : ymd();
  if (filter.overdueOnly) {
    rows = rows.filter((c) => c.status === 'active' && isYmd(c.nextDueDate) && daysBetween(refToday, c.nextDueDate) < 0);
  }
  if (typeof filter.dueWithinDays === 'number' && Number.isFinite(filter.dueWithinDays)) {
    const limit = Math.max(0, Math.floor(filter.dueWithinDays));
    rows = rows.filter((c) => {
      if (c.status !== 'active' || !isYmd(c.nextDueDate)) return false;
      const d = daysBetween(refToday, c.nextDueDate);
      return d >= 0 && d <= limit;
    });
  }
  const q = clean(filter.q).toLowerCase();
  if (q) {
    rows = rows.filter((c) =>
      [
        c.title,
        c.vendor,
        c.accountRef,
        c.owner,
        c.note,
        c.fileName,
        COMMITMENT_CATEGORY_LABEL[c.category],
        COMMITMENT_CYCLE_LABEL[c.cycle],
        c.meta.plateNo ?? '',
        c.meta.insuranceCo ?? '',
        c.meta.address ?? '',
        c.meta.regNo ?? '',
        c.meta.authority ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }

  const statusRank: Record<CommitmentStatus, number> = { active: 0, paused: 1, ended: 2 };
  return rows.sort((a, b) => {
    const sr = statusRank[a.status] - statusRank[b.status];
    if (sr !== 0) return sr;
    const aHas = isYmd(a.nextDueDate);
    const bHas = isYmd(b.nextDueDate);
    if (aHas && bHas && a.nextDueDate !== b.nextDueDate) {
      return a.nextDueDate.localeCompare(b.nextDueDate);
    }
    if (aHas !== bHas) return aHas ? -1 : 1;
    return b.updatedAt - a.updatedAt || b.id - a.id;
  });
}

export function saveCommitment(store: Store, input: CommitmentInput): Commitment {
  ensureCommitmentsSchema(store);
  const title = clean(input.title, 160);
  if (!title) throw new Error('事项名称不能为空');

  const category = normalizeCategory(input.category, true);
  const vendor = clean(input.vendor, 120);
  const accountRef = clean(input.accountRef, 120);
  const owner = clean(input.owner, 80);
  const cycle = normalizeCycle(input.cycle, true);
  const amountCents = normalizeAmountCents(input.amountCents, '每期金额');
  const currency = normalizeCurrency(input.currency);
  const nextDueDate = normalizeDateField(input.nextDueDate, '下次到期日期');
  const status = normalizeStatus(input.status, true);
  const note = clean(input.note, 500);
  const meta = sanitizeMeta(input.meta);

  let remindDays: number[];
  if (input.remindDays === undefined) {
    remindDays = [...DEFAULT_COMMITMENT_REMIND_DAYS];
  } else {
    const normalized = normalizeRemindDays(input.remindDays);
    remindDays = normalized.length ? normalized : [...DEFAULT_COMMITMENT_REMIND_DAYS];
  }

  const now = Date.now();
  const remindJson = JSON.stringify(remindDays);
  const metaJson = JSON.stringify(meta);

  if (input.id) {
    const existing = store.get<Row>('SELECT * FROM admin_commitments WHERE id = ?', [input.id]);
    if (!existing) throw new Error('周期台账记录不存在');
    const resolved = resolveFileName(
      store,
      input.fileId === undefined ? (existing.file_id as number | null) : input.fileId,
      String(existing.file_name ?? ''),
    );
    store.run(
      `UPDATE admin_commitments
       SET category=?, title=?, vendor=?, account_ref=?, owner=?, cycle=?, amount_cents=?, currency=?,
           next_due_date=?, remind_days=?, status=?, meta_json=?, file_id=?, file_name=?, note=?, updated_at=?
       WHERE id=?`,
      [
        category, title, vendor, accountRef, owner, cycle, amountCents, currency,
        nextDueDate, remindJson, status, metaJson, resolved.fileId, resolved.fileName, note, now, input.id,
      ],
    );
    const updated = store.get<Row>(
      'SELECT c.*, f.name AS live_fname FROM admin_commitments c LEFT JOIN files f ON f.id = c.file_id WHERE c.id = ?',
      [input.id],
    );
    if (!updated) throw new Error('读取保存后的台账记录失败');
    return mapCommitmentRow(updated);
  }

  const resolved = resolveFileName(store, input.fileId);
  store.run(
    `INSERT INTO admin_commitments (
      category, title, vendor, account_ref, owner, cycle, amount_cents, currency,
      next_due_date, remind_days, status, meta_json, file_id, file_name, note, created_at, updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      category, title, vendor, accountRef, owner, cycle, amountCents, currency,
      nextDueDate, remindJson, status, metaJson, resolved.fileId, resolved.fileName, note, now, now,
    ],
  );
  const id = store.lastId();
  const created = store.get<Row>(
    'SELECT c.*, f.name AS live_fname FROM admin_commitments c LEFT JOIN files f ON f.id = c.file_id WHERE c.id = ?',
    [id],
  );
  if (!created) throw new Error('读取新建台账记录失败');
  return mapCommitmentRow(created);
}

export function deleteCommitment(store: Store, id: number): void {
  ensureCommitmentsSchema(store);
  store.transaction(() => {
    store.db.run('DELETE FROM admin_commitment_logs WHERE commitment_id = ?', [id]);
    store.db.run('DELETE FROM admin_commitments WHERE id = ?', [id]);
  });
  store.touch();
}

export function listCommitmentLogs(store: Store, commitmentId?: number): CommitmentLog[] {
  ensureCommitmentsSchema(store);
  const hasFilter = typeof commitmentId === 'number' && Number.isFinite(commitmentId) && commitmentId > 0;
  const sql = `SELECT l.*,
      COALESCE(c.title, '') AS commitment_title,
      COALESCE(c.category, 'subscription') AS commitment_category,
      f.name AS live_fname
    FROM admin_commitment_logs l
    LEFT JOIN admin_commitments c ON c.id = l.commitment_id
    LEFT JOIN files f ON f.id = l.file_id
    ${hasFilter ? 'WHERE l.commitment_id = ?' : ''}
    ORDER BY l.completed_date DESC, l.id DESC`;
  const rows = store.all<Row>(sql, hasFilter ? [commitmentId] : []);
  return rows.map(mapLogRow);
}

export function completeCommitmentPeriod(store: Store, input: CompleteCommitmentInput): CompleteCommitmentResult {
  ensureCommitmentsSchema(store);
  const existingRow = store.get<Row>(
    'SELECT c.*, f.name AS live_fname FROM admin_commitments c LEFT JOIN files f ON f.id = c.file_id WHERE c.id = ?',
    [input.commitmentId],
  );
  if (!existingRow) throw new Error('周期台账记录不存在');
  const existing = mapCommitmentRow(existingRow);

  const completedDate = input.completedDate?.trim()
    ? normalizeDateField(input.completedDate, '实际完成日期')
    : ymd();
  const amountCents = input.amountCents !== undefined
    ? normalizeAmountCents(input.amountCents, '实付金额')
    : existing.amountCents;
  const handler = input.handler !== undefined ? clean(input.handler, 80) : existing.owner;
  const note = clean(input.note, 500);
  const resolved = resolveFileName(store, input.fileId);

  const previousDueDate = existing.nextDueDate;
  const baseDate = isYmd(previousDueDate) ? previousDueDate : completedDate;
  const nextDueDate = existing.cycle === 'once' ? previousDueDate : advanceCommitmentDate(baseDate, existing.cycle);
  const nextStatus: CommitmentStatus = existing.cycle === 'once' ? 'ended' : existing.status;
  const now = Date.now();

  let logId = 0;
  store.transaction(() => {
    store.db.run(
      `INSERT INTO admin_commitment_logs (
        commitment_id, period_due_date, completed_date, amount_cents, currency,
        handler, file_id, file_name, note, created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [
        existing.id,
        previousDueDate,
        completedDate,
        amountCents,
        existing.currency,
        handler,
        resolved.fileId,
        resolved.fileName,
        note,
        now,
      ],
    );
    logId = store.lastId();
    store.db.run(
      'UPDATE admin_commitments SET next_due_date = ?, status = ?, updated_at = ? WHERE id = ?',
      [nextDueDate, nextStatus, now, existing.id],
    );
  });
  store.touch();

  const updatedRow = store.get<Row>(
    'SELECT c.*, f.name AS live_fname FROM admin_commitments c LEFT JOIN files f ON f.id = c.file_id WHERE c.id = ?',
    [existing.id],
  );
  const logRow = store.get<Row>(
    `SELECT l.*,
      COALESCE(c.title, '') AS commitment_title,
      COALESCE(c.category, 'subscription') AS commitment_category,
      f.name AS live_fname
     FROM admin_commitment_logs l
     LEFT JOIN admin_commitments c ON c.id = l.commitment_id
     LEFT JOIN files f ON f.id = l.file_id
     WHERE l.id = ?`,
    [logId],
  );
  if (!updatedRow || !logRow) throw new Error('读取顺延后的台账记录失败');

  return {
    commitment: mapCommitmentRow(updatedRow),
    log: mapLogRow(logRow),
    previousDueDate,
    nextDueDate,
  };
}

export function commitmentsSummary(store: Store, today = ymd()): CommitmentsSummary {
  ensureCommitmentsSchema(store);
  const refToday = isYmd(today) ? today : ymd();
  const all = listCommitments(store);

  let monthlyBurnExact = 0;
  const byCurrencyExact = new Map<string, number>();
  let due30Count = 0;
  let due30Cents = 0;
  const due30ByCurrency: Record<string, number> = {};
  let overdueCount = 0;
  let overdueCents = 0;
  const overdueByCurrency: Record<string, number> = {};
  let activeCount = 0;
  let pausedCount = 0;
  let endedCount = 0;

  for (const c of all) {
    if (c.status === 'active') activeCount += 1;
    else if (c.status === 'paused') pausedCount += 1;
    else if (c.status === 'ended') endedCount += 1;

    if (c.status !== 'active') continue;

    const div = monthlyDivisor(c.cycle);
    if (div > 0 && c.amountCents > 0) {
      const m = c.amountCents / div;
      monthlyBurnExact += m;
      byCurrencyExact.set(c.currency, (byCurrencyExact.get(c.currency) ?? 0) + m);
    }

    if (isYmd(c.nextDueDate)) {
      const left = daysBetween(refToday, c.nextDueDate);
      if (left < 0) {
        overdueCount += 1;
        overdueCents += c.amountCents;
        if (c.amountCents > 0) {
          overdueByCurrency[c.currency] = (overdueByCurrency[c.currency] ?? 0) + c.amountCents;
        }
      } else if (left <= 30) {
        due30Count += 1;
        due30Cents += c.amountCents;
        if (c.amountCents > 0) {
          due30ByCurrency[c.currency] = (due30ByCurrency[c.currency] ?? 0) + c.amountCents;
        }
      }
    }
  }

  const monthlyBurnByCurrency: Record<string, number> = {};
  for (const [cur, val] of byCurrencyExact.entries()) {
    monthlyBurnByCurrency[cur] = Math.round(val);
  }

  return {
    monthlyFixedBurnCents: Math.round(monthlyBurnExact),
    monthlyBurnByCurrency,
    due30Count,
    due30Cents,
    due30ByCurrency,
    overdueCount,
    overdueCents,
    overdueByCurrency,
    activeCount,
    pausedCount,
    endedCount,
    totalCount: all.length,
  };
}

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportCommitmentsCsv(store: Store, filter: CommitmentFilter = {}): string {
  const list = listCommitments(store, filter);
  const headers = [
    '类别', '事项名称', '供应商/收款方', '账号/合同号', '负责人', '周期',
    '金额', '币种', '下次到期日', '提醒天数', '状态', '扩展信息', '关联文件', '备注',
  ];
  const lines = [headers.map(csvCell).join(',')];
  for (const c of list) {
    const row = [
      COMMITMENT_CATEGORY_LABEL[c.category],
      c.title,
      c.vendor,
      c.accountRef,
      c.owner,
      COMMITMENT_CYCLE_LABEL[c.cycle],
      (c.amountCents / 100).toFixed(2),
      c.currency,
      c.nextDueDate,
      c.remindDays.join('/'),
      COMMITMENT_STATUS_LABEL[c.status],
      formatCommitmentMetaSummary(c.meta),
      c.fileName,
      c.note,
    ];
    lines.push(row.map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\n')}`;
}
