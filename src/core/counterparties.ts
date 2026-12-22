import type { SqlValue } from 'sql.js';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import {
  listAdminLogs,
  listCounterpartyDossiers,
  type AdminLog,
  type CounterpartyDossier,
} from './admin';
import { daysBetween, isYmd, ymd } from './calendar';
import { invoiceList } from './invoices';
import type { Store } from './store';
import { customerLog, tradeList } from './trade';
import { money } from './trade-types';

/**
 * Counterparty Master Hub (CRM / SRM) & Multi-Ledger Statement of Account (SOA).
 * - Persistent master records with alias folding, tax/bank billing info, contacts, payment terms & risk tags.
 * - Unifies ad-hoc parties across admin samples/seals, trade orders (AR/AP), invoices, quotes & follow-ups.
 * - Generates period-filtered AR/AP aging Statements of Account in Markdown and Word (.docx).
 */

export type CounterpartyKind = 'customer' | 'supplier' | 'influencer' | 'both';
export type CounterpartyRisk = 'normal' | 'vip' | 'watch' | 'blocked';

export interface CounterpartyContact {
  name: string;
  role?: string;
  phone?: string;
  email?: string;
  wechat?: string;
}

export interface CounterpartyMaster {
  id: number;
  name: string;
  kind: CounterpartyKind;
  aliases: string[];
  taxId: string;
  invoiceTitle: string;
  bankName: string;
  bankAccount: string;
  address: string;
  contacts: CounterpartyContact[];
  paymentTerms: string;
  creditLimitCents: number;
  currency: string;
  riskTag: CounterpartyRisk;
  note: string;
  createdAt: number;
  updatedAt: number;
}

export interface CounterpartyInput {
  id?: number;
  name: string;
  kind?: CounterpartyKind;
  aliases?: string[];
  taxId?: string;
  invoiceTitle?: string;
  bankName?: string;
  bankAccount?: string;
  address?: string;
  contacts?: CounterpartyContact[];
  paymentTerms?: string;
  creditLimitCents?: number;
  currency?: string;
  riskTag?: CounterpartyRisk;
  note?: string;
}

export interface CounterpartyCurrencyLedger {
  currency: string;
  salesTotalCents: number;
  salesPaidCents: number;
  receivableCents: number;
  purchaseTotalCents: number;
  purchasePaidCents: number;
  payableCents: number;
  overdueReceivableCents: number;
  overduePayableCents: number;
  orderCount: number;
}

export interface CounterpartyHubItem {
  key: string;
  name: string;
  master: CounterpartyMaster | null;
  kind: CounterpartyKind;
  riskTag: CounterpartyRisk;
  aliases: string[];
  sampleLogs: AdminLog[];
  sealLogs: AdminLog[];
  files: CounterpartyDossier['files'];
  publishRecords: CounterpartyDossier['publishRecords'];
  activeSampleCount: number;
  lastActivityAt: number;
  tradeOrders: number;
  salesOrderCount: number;
  purchaseOrderCount: number;
  invoices: number;
  commitments: number;
  quotes: number;
  followUpCount: number;
  lastFollowUpDate: string;
  lastFollowUpStage: string;
  convertedToOrder: boolean;
  ledgers: CounterpartyCurrencyLedger[];
}

export interface CounterpartyFilter {
  q?: string;
  kind?: CounterpartyKind | 'all';
  riskTag?: CounterpartyRisk | 'all';
}

export interface SoaCurrencySummary {
  currency: string;
  salesTotalCents: number;
  salesPaidCents: number;
  receivableCents: number;
  purchaseTotalCents: number;
  purchasePaidCents: number;
  payableCents: number;
  aging: {
    currentCents: number;
    d1_30Cents: number;
    d31_60Cents: number;
    d61_90Cents: number;
    d90PlusCents: number;
  };
}

export interface SoaOrderLine {
  id: string;
  kind: '销售' | '采购';
  number: string;
  date: string;
  due: string;
  currency: string;
  totalCents: number;
  paidCents: number;
  balanceCents: number;
  overdueDays: number;
  delivery: string;
  products: string;
}

export interface SoaTransferLine {
  id: string;
  orderNumber: string;
  kind: '销售' | '采购';
  date: string;
  currency: string;
  cents: number;
  reference: string;
  note: string;
}

export interface SoaInvoiceLine {
  id: string;
  direction: '收票' | '开票';
  number: string;
  date: string;
  amount: string;
}

export interface SoaSampleLine {
  id: number;
  date: string;
  itemName: string;
  qty: number;
  unit: string;
  trackingNo: string;
  sampleStatus: string;
}

export interface CounterpartySoaData {
  partyName: string;
  masterId: number | null;
  aliases: string[];
  asOf: string;
  fromDate: string;
  toDate: string;
  privacyMasked: boolean;
  master: CounterpartyMaster | null;
  summaries: SoaCurrencySummary[];
  orders: SoaOrderLine[];
  transfers: SoaTransferLine[];
  invoices: SoaInvoiceLine[];
  samples: SoaSampleLine[];
}

const SCHEMA_COUNTERPARTIES = `
CREATE TABLE IF NOT EXISTS counterparties (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'customer',
  aliases_json TEXT NOT NULL DEFAULT '[]',
  tax_id TEXT DEFAULT '',
  invoice_title TEXT DEFAULT '',
  bank_name TEXT DEFAULT '',
  bank_account TEXT DEFAULT '',
  address TEXT DEFAULT '',
  contacts_json TEXT NOT NULL DEFAULT '[]',
  payment_terms TEXT DEFAULT '',
  credit_limit_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'CNY',
  risk_tag TEXT DEFAULT 'normal',
  note TEXT DEFAULT '',
  created_at INTEGER,
  updated_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS ix_counterparties_name_nocase ON counterparties(lower(name));
`;

type Row = Record<string, SqlValue>;

const clean = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);

const VALID_KINDS: readonly CounterpartyKind[] = ['customer', 'supplier', 'influencer', 'both'];
const VALID_RISKS: readonly CounterpartyRisk[] = ['normal', 'vip', 'watch', 'blocked'];

function normalizeKind(v: unknown, fallback: CounterpartyKind = 'customer'): CounterpartyKind {
  return typeof v === 'string' && (VALID_KINDS as readonly string[]).includes(v) ? (v as CounterpartyKind) : fallback;
}

function normalizeRisk(v: unknown, fallback: CounterpartyRisk = 'normal'): CounterpartyRisk {
  return typeof v === 'string' && (VALID_RISKS as readonly string[]).includes(v) ? (v as CounterpartyRisk) : fallback;
}

function sanitizeAliases(raw: unknown, canonicalName: string): string[] {
  if (!Array.isArray(raw)) return [];
  const mainLower = canonicalName.trim().toLowerCase();
  const seen = new Set<string>([mainLower]);
  const out: string[] = [];
  for (const item of raw) {
    const s = clean(item, 120);
    if (!s) continue;
    const lk = s.toLowerCase();
    if (seen.has(lk)) continue;
    seen.add(lk);
    out.push(s);
  }
  return out;
}

function sanitizeContacts(raw: unknown): CounterpartyContact[] {
  if (!Array.isArray(raw)) return [];
  const out: CounterpartyContact[] = [];
  for (const c of raw) {
    if (!c || typeof c !== 'object') continue;
    const rec = c as Record<string, unknown>;
    const name = clean(rec.name, 80);
    const role = clean(rec.role, 60) || undefined;
    const phone = clean(rec.phone, 40) || undefined;
    const email = clean(rec.email, 120) || undefined;
    const wechat = clean(rec.wechat, 60) || undefined;
    if (!name && !phone && !email && !wechat) continue;
    out.push({ name: name || '联系人', role, phone, email, wechat });
  }
  return out;
}

function safeParseArray<T>(raw: unknown): T[] {
  try {
    const parsed = JSON.parse(String(raw ?? '[]'));
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function mapMaster(r: Row): CounterpartyMaster {
  const name = String(r.name ?? '');
  return {
    id: Number(r.id),
    name,
    kind: normalizeKind(r.kind),
    aliases: sanitizeAliases(safeParseArray<string>(r.aliases_json), name),
    taxId: String(r.tax_id ?? ''),
    invoiceTitle: String(r.invoice_title ?? ''),
    bankName: String(r.bank_name ?? ''),
    bankAccount: String(r.bank_account ?? ''),
    address: String(r.address ?? ''),
    contacts: sanitizeContacts(safeParseArray<CounterpartyContact>(r.contacts_json)),
    paymentTerms: String(r.payment_terms ?? ''),
    creditLimitCents: Math.max(0, Number(r.credit_limit_cents ?? 0)),
    currency: String(r.currency || 'CNY').toUpperCase(),
    riskTag: normalizeRisk(r.risk_tag),
    note: String(r.note ?? ''),
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  };
}

export function ensureCounterpartySchema(store: Store): void {
  store.db.exec(SCHEMA_COUNTERPARTIES);
}

export function getCounterparty(store: Store, id: number): CounterpartyMaster | null {
  ensureCounterpartySchema(store);
  const row = store.get<Row>('SELECT * FROM counterparties WHERE id = ?', [id]);
  return row ? mapMaster(row) : null;
}

export function saveCounterparty(store: Store, input: CounterpartyInput): CounterpartyMaster {
  ensureCounterpartySchema(store);
  const name = clean(input.name, 120);
  if (!name) throw new Error('往来单位名称不能为空');
  const id = input.id ? Number(input.id) : 0;
  const dup = store.get<Row>('SELECT id FROM counterparties WHERE lower(name) = lower(?) AND id <> ?', [name, id]);
  if (dup) throw new Error(`已存在同名往来单位主档「${name}」`);

  const kind = normalizeKind(input.kind, 'customer');
  const aliases = sanitizeAliases(input.aliases, name);
  const contacts = sanitizeContacts(input.contacts);
  const currency = clean(input.currency, 10).toUpperCase() || 'CNY';
  const creditLimitCents = Math.max(0, Math.round(Number(input.creditLimitCents ?? 0)));
  const riskTag = normalizeRisk(input.riskTag, 'normal');
  const now = Date.now();

  let targetId = id;
  if (targetId) {
    const existing = store.get<Row>('SELECT id FROM counterparties WHERE id = ?', [targetId]);
    if (!existing) throw new Error('往来单位主档不存在');
    store.run(
      `UPDATE counterparties
       SET name=?, kind=?, aliases_json=?, tax_id=?, invoice_title=?, bank_name=?, bank_account=?, address=?,
           contacts_json=?, payment_terms=?, credit_limit_cents=?, currency=?, risk_tag=?, note=?, updated_at=?
       WHERE id=?`,
      [
        name,
        kind,
        JSON.stringify(aliases),
        clean(input.taxId, 80),
        clean(input.invoiceTitle, 160),
        clean(input.bankName, 120),
        clean(input.bankAccount, 80),
        clean(input.address, 240),
        JSON.stringify(contacts),
        clean(input.paymentTerms, 160),
        creditLimitCents,
        currency,
        riskTag,
        clean(input.note, 1000),
        now,
        targetId,
      ],
    );
  } else {
    store.run(
      `INSERT INTO counterparties (name, kind, aliases_json, tax_id, invoice_title, bank_name, bank_account, address,
         contacts_json, payment_terms, credit_limit_cents, currency, risk_tag, note, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        name,
        kind,
        JSON.stringify(aliases),
        clean(input.taxId, 80),
        clean(input.invoiceTitle, 160),
        clean(input.bankName, 120),
        clean(input.bankAccount, 80),
        clean(input.address, 240),
        JSON.stringify(contacts),
        clean(input.paymentTerms, 160),
        creditLimitCents,
        currency,
        riskTag,
        clean(input.note, 1000),
        now,
        now,
      ],
    );
    targetId = store.lastId();
  }
  return getCounterparty(store, targetId)!;
}

export function deleteCounterparty(store: Store, id: number): void {
  ensureCounterpartySchema(store);
  store.run('DELETE FROM counterparties WHERE id = ?', [id]);
}

export function mergeCounterpartyAlias(store: Store, masterId: number, aliasName: string): CounterpartyMaster {
  ensureCounterpartySchema(store);
  const primary = getCounterparty(store, masterId);
  if (!primary) throw new Error('目标往来单位主档不存在');
  const aliasClean = clean(aliasName, 120);
  if (!aliasClean || aliasClean.toLowerCase() === primary.name.toLowerCase()) return primary;

  const dupRow = store.get<Row>('SELECT * FROM counterparties WHERE lower(name) = lower(?) AND id <> ?', [aliasClean, masterId]);
  if (!dupRow) {
    return saveCounterparty(store, {
      ...primary,
      aliases: [...primary.aliases, aliasClean],
    });
  }

  const dup = mapMaster(dupRow);
  const mergedAliases = [...primary.aliases, dup.name, ...dup.aliases];
  const existingContacts = new Set(primary.contacts.map((c) => `${c.name.toLowerCase()}|${(c.phone ?? '').toLowerCase()}`));
  const mergedContacts = [...primary.contacts];
  for (const c of dup.contacts) {
    const sig = `${c.name.toLowerCase()}|${(c.phone ?? '').toLowerCase()}`;
    if (!existingContacts.has(sig)) {
      existingContacts.add(sig);
      mergedContacts.push(c);
    }
  }
  const nextKind: CounterpartyKind =
    primary.kind !== dup.kind &&
    (['customer', 'supplier', 'both'].includes(primary.kind) && ['customer', 'supplier', 'both'].includes(dup.kind))
      ? 'both'
      : primary.kind;

  store.transaction(() => {
    store.db.run('DELETE FROM counterparties WHERE id = ?', [dup.id]);
    store.db.run(
      `UPDATE counterparties
       SET kind=?, aliases_json=?, tax_id=?, invoice_title=?, bank_name=?, bank_account=?, address=?,
           contacts_json=?, payment_terms=?, note=?, updated_at=?
       WHERE id=?`,
      [
        nextKind,
        JSON.stringify(sanitizeAliases(mergedAliases, primary.name)),
        primary.taxId || dup.taxId,
        primary.invoiceTitle || dup.invoiceTitle,
        primary.bankName || dup.bankName,
        primary.bankAccount || dup.bankAccount,
        primary.address || dup.address,
        JSON.stringify(mergedContacts),
        primary.paymentTerms || dup.paymentTerms,
        [primary.note, dup.note].filter(Boolean).join('\n').slice(0, 1000),
        Date.now(),
        primary.id,
      ],
    );
  });
  store.touch();
  return getCounterparty(store, primary.id)!;
}

export function formatBillingInfoText(cp: CounterpartyMaster, locale: 'zh' | 'en' = 'zh'): string {
  const c0 = cp.contacts[0];
  const contactStr = c0 ? [c0.name, c0.role, c0.phone, c0.email].filter(Boolean).join(' / ') : '';
  if (locale === 'en') {
    return [
      `Counterparty: ${cp.name}`,
      cp.invoiceTitle ? `Invoice Title: ${cp.invoiceTitle}` : '',
      cp.taxId ? `Tax ID / Reg No: ${cp.taxId}` : '',
      cp.bankName ? `Bank: ${cp.bankName}` : '',
      cp.bankAccount ? `Account No: ${cp.bankAccount}` : '',
      cp.address ? `Address: ${cp.address}` : '',
      cp.paymentTerms ? `Payment Terms: ${cp.paymentTerms}` : '',
      contactStr ? `Primary Contact: ${contactStr}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }
  return [
    `往来单位：${cp.name}`,
    cp.invoiceTitle ? `开票抬头：${cp.invoiceTitle}` : '',
    cp.taxId ? `税号 / 信用代码：${cp.taxId}` : '',
    cp.bankName ? `开户银行：${cp.bankName}` : '',
    cp.bankAccount ? `银行账号：${cp.bankAccount}` : '',
    cp.address ? `单位地址：${cp.address}` : '',
    cp.paymentTerms ? `约定账期：${cp.paymentTerms}` : '',
    contactStr ? `主要联系人：${contactStr}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function parseYmdMs(d: unknown): number {
  const s = String(d ?? '').trim();
  if (!isYmd(s)) return 0;
  const ts = Date.parse(`${s}T00:00:00Z`);
  return Number.isNaN(ts) ? 0 : ts;
}

export function listCounterparties(store: Store, filter: CounterpartyFilter = {}): CounterpartyHubItem[] {
  ensureCounterpartySchema(store);
  const masters = store.all<Row>('SELECT * FROM counterparties ORDER BY updated_at DESC, id DESC').map(mapMaster);

  const aliasToKey = new Map<string, string>();
  const keyToMaster = new Map<string, CounterpartyMaster>();
  for (const m of masters) {
    const key = `master:${m.id}`;
    keyToMaster.set(key, m);
    aliasToKey.set(m.name.trim().toLowerCase(), key);
    for (const a of m.aliases) {
      const al = a.trim().toLowerCase();
      if (al && !aliasToKey.has(al)) aliasToKey.set(al, key);
    }
  }

  const resolveKey = (rawName: unknown): { key: string; rawName: string } | null => {
    const raw = clean(rawName, 160);
    if (!raw) return null;
    const lk = raw.toLowerCase();
    return { key: aliasToKey.get(lk) ?? `adhoc:${lk}`, rawName: raw };
  };

  interface HubAcc {
    key: string;
    name: string;
    master: CounterpartyMaster | null;
    aliases: string[];
    sampleLogs: Map<number, AdminLog>;
    sealLogs: Map<number, AdminLog>;
    files: Map<number, CounterpartyDossier['files'][number]>;
    publishRecords: Map<number, CounterpartyDossier['publishRecords'][number]>;
    lastActivityAt: number;
    tradeOrders: number;
    salesOrderCount: number;
    purchaseOrderCount: number;
    invoices: number;
    commitments: number;
    quotes: number;
    followUpCount: number;
    lastFollowUpDate: string;
    lastFollowUpStage: string;
    ledgers: Map<string, CounterpartyCurrencyLedger>;
  }

  const map = new Map<string, HubAcc>();
  const ensureAcc = (key: string, fallbackName: string): HubAcc => {
    let acc = map.get(key);
    if (!acc) {
      const master = keyToMaster.get(key) ?? null;
      acc = {
        key,
        name: master?.name || fallbackName,
        master,
        aliases: master ? [...master.aliases] : [],
        sampleLogs: new Map(),
        sealLogs: new Map(),
        files: new Map(),
        publishRecords: new Map(),
        lastActivityAt: master?.updatedAt ?? 0,
        tradeOrders: 0,
        salesOrderCount: 0,
        purchaseOrderCount: 0,
        invoices: 0,
        commitments: 0,
        quotes: 0,
        followUpCount: 0,
        lastFollowUpDate: '',
        lastFollowUpStage: '',
        ledgers: new Map(),
      };
      map.set(key, acc);
    }
    return acc;
  };

  for (const m of masters) {
    ensureAcc(`master:${m.id}`, m.name);
  }

  // Merge existing dossier aggregations (samples, seals, files, social schedules, invoices, commitments, quotes)
  for (const d of listCounterpartyDossiers(store)) {
    const resolved = resolveKey(d.name);
    if (!resolved) continue;
    const acc = ensureAcc(resolved.key, resolved.rawName);
    for (const s of d.sampleLogs) acc.sampleLogs.set(s.id, s);
    for (const s of d.sealLogs) acc.sealLogs.set(s.id, s);
    for (const f of d.files) acc.files.set(f.id, f);
    for (const p of d.publishRecords) acc.publishRecords.set(p.id, p);
    acc.invoices += d.invoices ?? 0;
    acc.commitments += d.commitments ?? 0;
    acc.quotes += d.quotes ?? 0;
    if (d.lastActivityAt > acc.lastActivityAt) acc.lastActivityAt = d.lastActivityAt;
  }

  // Aggregate Trade orders & multi-currency AR/AP
  const todayStr = ymd();
  for (const o of tradeList(store)) {
    const resolved = resolveKey(o.party);
    if (!resolved) continue;
    const acc = ensureAcc(resolved.key, resolved.rawName);
    acc.tradeOrders += 1;
    if (o.kind === '销售') acc.salesOrderCount += 1;
    else acc.purchaseOrderCount += 1;
    const ts = parseYmdMs(o.date);
    if (ts > acc.lastActivityAt) acc.lastActivityAt = ts;

    const cur = (o.currency || 'CNY').toUpperCase();
    let ledger = acc.ledgers.get(cur);
    if (!ledger) {
      ledger = {
        currency: cur,
        salesTotalCents: 0,
        salesPaidCents: 0,
        receivableCents: 0,
        purchaseTotalCents: 0,
        purchasePaidCents: 0,
        payableCents: 0,
        overdueReceivableCents: 0,
        overduePayableCents: 0,
        orderCount: 0,
      };
      acc.ledgers.set(cur, ledger);
    }
    ledger.orderCount += 1;
    const isOverdue = Boolean(o.due && isYmd(o.due) && o.due < todayStr && o.balance > 0);
    if (o.kind === '销售') {
      ledger.salesTotalCents += o.total;
      ledger.salesPaidCents += o.paid;
      ledger.receivableCents += Math.max(0, o.balance);
      if (isOverdue) ledger.overdueReceivableCents += Math.max(0, o.balance);
    } else {
      ledger.purchaseTotalCents += o.total;
      ledger.purchasePaidCents += o.paid;
      ledger.payableCents += Math.max(0, o.balance);
      if (isOverdue) ledger.overduePayableCents += Math.max(0, o.balance);
    }
  }

  // Aggregate CRM customer follow-ups
  try {
    for (const f of customerLog(store)) {
      const resolved = resolveKey(f.customer);
      if (!resolved) continue;
      const acc = ensureAcc(resolved.key, resolved.rawName);
      acc.followUpCount += 1;
      if (f.date >= acc.lastFollowUpDate) {
        acc.lastFollowUpDate = f.date;
        acc.lastFollowUpStage = f.stage;
      }
      const ts = parseYmdMs(f.date);
      if (ts > acc.lastActivityAt) acc.lastActivityAt = ts;
    }
  } catch {
    /* ignore malformed follow-up kv rows */
  }

  let out: CounterpartyHubItem[] = [];
  for (const acc of map.values()) {
    const sampleLogs = [...acc.sampleLogs.values()].sort((a, b) => b.createdAt - a.createdAt);
    const sealLogs = [...acc.sealLogs.values()].sort((a, b) => b.createdAt - a.createdAt);
    const activeSampleCount = sampleLogs.filter(
      (l) => l.action === 'checkout' && (l.sampleStatus === 'shipped' || l.sampleStatus === 'delivered' || l.sampleStatus === 'awaiting_content'),
    ).length;

    let inferredKind: CounterpartyKind = acc.master?.kind ?? 'customer';
    if (!acc.master) {
      if (acc.salesOrderCount > 0 && (acc.purchaseOrderCount > 0 || acc.quotes > 0 || acc.commitments > 0)) inferredKind = 'both';
      else if (acc.purchaseOrderCount > 0 || acc.quotes > 0 || acc.commitments > 0) inferredKind = 'supplier';
      else if (
        acc.publishRecords.size > 0 ||
        sampleLogs.some((l) => l.sampleStatus === 'awaiting_content')
      ) {
        inferredKind = 'influencer';
      }
    }

    out.push({
      key: acc.key,
      name: acc.name,
      master: acc.master,
      kind: inferredKind,
      riskTag: acc.master?.riskTag ?? 'normal',
      aliases: acc.aliases,
      sampleLogs,
      sealLogs,
      files: [...acc.files.values()],
      publishRecords: [...acc.publishRecords.values()],
      activeSampleCount,
      lastActivityAt: acc.lastActivityAt,
      tradeOrders: acc.tradeOrders,
      salesOrderCount: acc.salesOrderCount,
      purchaseOrderCount: acc.purchaseOrderCount,
      invoices: acc.invoices,
      commitments: acc.commitments,
      quotes: acc.quotes,
      followUpCount: acc.followUpCount,
      lastFollowUpDate: acc.lastFollowUpDate,
      lastFollowUpStage: acc.lastFollowUpStage,
      convertedToOrder: acc.salesOrderCount > 0 && sampleLogs.length > 0,
      ledgers: [...acc.ledgers.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    });
  }

  if (filter.kind && filter.kind !== 'all') {
    out = out.filter((item) => {
      if (filter.kind === 'customer') return item.kind === 'customer' || item.kind === 'both';
      if (filter.kind === 'supplier') return item.kind === 'supplier' || item.kind === 'both';
      return item.kind === filter.kind;
    });
  }
  if (filter.riskTag && filter.riskTag !== 'all') {
    out = out.filter((item) => item.riskTag === filter.riskTag);
  }
  const q = clean(filter.q).toLowerCase();
  if (q) {
    out = out.filter((d) =>
      [
        d.name,
        ...d.aliases,
        d.master?.taxId ?? '',
        d.master?.invoiceTitle ?? '',
        d.master?.paymentTerms ?? '',
        ...(d.master?.contacts.map((c) => `${c.name} ${c.phone ?? ''} ${c.email ?? ''}`) ?? []),
        ...d.sampleLogs.map((l) => `${l.itemName} ${l.trackingNo} ${l.person} ${l.purpose}`),
        ...d.sealLogs.map((l) => `${l.itemName} ${l.purpose} ${l.sealMeta?.auditCode ?? ''}`),
        ...d.files.map((f) => f.name),
        ...d.publishRecords.map((p) => `${p.platform} ${p.account} ${p.brand}`),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }

  return out.sort(
    (a, b) =>
      Number(Boolean(b.master)) - Number(Boolean(a.master)) ||
      b.activeSampleCount - a.activeSampleCount ||
      b.lastActivityAt - a.lastActivityAt ||
      a.name.localeCompare(b.name, 'zh'),
  );
}

function maskDigits(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (s.length <= 4) return '****';
  return `****${s.slice(-4)}`;
}

export function buildCounterpartySoa(
  store: Store,
  opts: { partyName: string; masterId?: number; fromDate?: string; toDate?: string; today?: string; privacyMode?: boolean },
): CounterpartySoaData {
  ensureCounterpartySchema(store);
  const asOf = opts.today && isYmd(opts.today) ? opts.today : ymd();
  const fromDate = opts.fromDate && isYmd(opts.fromDate) ? opts.fromDate : '';
  const toDate = opts.toDate && isYmd(opts.toDate) ? opts.toDate : '';
  const privacyMasked = Boolean(opts.privacyMode);

  let master: CounterpartyMaster | null = opts.masterId ? getCounterparty(store, opts.masterId) : null;
  if (!master && opts.partyName.trim()) {
    const rawRow = store.get<Row>('SELECT * FROM counterparties WHERE lower(name) = lower(?)', [opts.partyName.trim()]);
    if (rawRow) master = mapMaster(rawRow);
  }
  if (!master && opts.partyName.trim()) {
    const lk = opts.partyName.trim().toLowerCase();
    for (const r of store.all<Row>('SELECT * FROM counterparties')) {
      const m = mapMaster(r);
      if (m.aliases.some((a) => a.toLowerCase() === lk)) {
        master = m;
        break;
      }
    }
  }

  const partyName = master?.name || clean(opts.partyName, 160);
  const nameSet = new Set<string>();
  if (partyName) nameSet.add(partyName.toLowerCase());
  if (opts.partyName.trim()) nameSet.add(opts.partyName.trim().toLowerCase());
  for (const a of master?.aliases ?? []) nameSet.add(a.trim().toLowerCase());

  const matchesParty = (raw: unknown) => nameSet.has(clean(raw, 160).toLowerCase());
  const inPeriod = (d: string) => {
    if (!d || !isYmd(d)) return !fromDate && !toDate;
    if (fromDate && d < fromDate) return false;
    if (toDate && d > toDate) return false;
    return true;
  };

  const maskedMaster: CounterpartyMaster | null = master
    ? privacyMasked
      ? {
          ...master,
          bankAccount: maskDigits(master.bankAccount),
          contacts: master.contacts.map((c) => ({
            ...c,
            phone: c.phone ? maskDigits(c.phone) : undefined,
          })),
        }
      : master
    : null;

  const summaryByCurrency = new Map<string, SoaCurrencySummary>();
  const ensureSummary = (cur: string): SoaCurrencySummary => {
    let s = summaryByCurrency.get(cur);
    if (!s) {
      s = {
        currency: cur,
        salesTotalCents: 0,
        salesPaidCents: 0,
        receivableCents: 0,
        purchaseTotalCents: 0,
        purchasePaidCents: 0,
        payableCents: 0,
        aging: { currentCents: 0, d1_30Cents: 0, d31_60Cents: 0, d61_90Cents: 0, d90PlusCents: 0 },
      };
      summaryByCurrency.set(cur, s);
    }
    return s;
  };

  const orders: SoaOrderLine[] = [];
  const transfers: SoaTransferLine[] = [];

  for (const o of tradeList(store)) {
    if (!matchesParty(o.party)) continue;
    const cur = (o.currency || 'CNY').toUpperCase();
    for (const tr of o.transfers) {
      if (tr.voidReason) continue;
      if (!inPeriod(tr.date)) continue;
      transfers.push({
        id: tr.id,
        orderNumber: o.number,
        kind: o.kind,
        date: tr.date,
        currency: cur,
        cents: tr.cents,
        reference: tr.reference,
        note: tr.note,
      });
    }
    if (!inPeriod(o.date)) continue;
    const dueBasis = o.due && isYmd(o.due) ? o.due : o.date;
    const overdueDays = o.balance > 0 && isYmd(dueBasis) ? Math.max(0, daysBetween(dueBasis, asOf)) : 0;

    orders.push({
      id: o.id,
      kind: o.kind,
      number: o.number,
      date: o.date,
      due: o.due || '',
      currency: cur,
      totalCents: o.total,
      paidCents: o.paid,
      balanceCents: Math.max(0, o.balance),
      overdueDays,
      delivery: o.delivery,
      products: o.products,
    });

    const sum = ensureSummary(cur);
    const bal = Math.max(0, o.balance);
    if (o.kind === '销售') {
      sum.salesTotalCents += o.total;
      sum.salesPaidCents += o.paid;
      sum.receivableCents += bal;
    } else {
      sum.purchaseTotalCents += o.total;
      sum.purchasePaidCents += o.paid;
      sum.payableCents += bal;
    }
    if (bal > 0) {
      if (overdueDays === 0) sum.aging.currentCents += bal;
      else if (overdueDays <= 30) sum.aging.d1_30Cents += bal;
      else if (overdueDays <= 60) sum.aging.d31_60Cents += bal;
      else if (overdueDays <= 90) sum.aging.d61_90Cents += bal;
      else sum.aging.d90PlusCents += bal;
    }
  }

  const invoices: SoaInvoiceLine[] = [];
  for (const inv of invoiceList(store)) {
    if (!matchesParty(inv.party)) continue;
    if (!inPeriod(inv.date)) continue;
    invoices.push({
      id: inv.id,
      direction: inv.direction,
      number: inv.number || '—',
      date: inv.date || '',
      amount: inv.amount || '0.00',
    });
  }

  const samples: SoaSampleLine[] = [];
  for (const l of listAdminLogs(store, { limit: 500 })) {
    if (l.action !== 'checkout' || !matchesParty(l.counterparty)) continue;
    const d = l.createdAt > 0 ? ymd(l.createdAt) : '';
    if (!inPeriod(d)) continue;
    samples.push({
      id: l.id,
      date: d,
      itemName: l.itemName,
      qty: l.qty,
      unit: l.itemUnit,
      trackingNo: l.trackingNo,
      sampleStatus: l.sampleStatus,
    });
  }

  return {
    partyName,
    masterId: master?.id ?? null,
    aliases: master?.aliases ?? [],
    asOf,
    fromDate,
    toDate,
    privacyMasked,
    master: maskedMaster,
    summaries: [...summaryByCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    orders,
    transfers: transfers.sort((a, b) => b.date.localeCompare(a.date)),
    invoices,
    samples,
  };
}

export function buildCounterpartySoaMarkdown(soa: CounterpartySoaData, locale: 'zh' | 'en' = 'zh'): string {
  const isEn = locale === 'en';
  const periodLabel =
    soa.fromDate || soa.toDate
      ? `${soa.fromDate || 'Start'} ~ ${soa.toDate || soa.asOf}`
      : isEn
        ? `All Periods up to ${soa.asOf}`
        : `截止 ${soa.asOf} 全部账期`;

  const lines: string[] = [
    `# ${isEn ? 'Statement of Account (SOA)' : '往来对账单（Statement of Account）'} — ${soa.partyName}`,
    '',
    `- **${isEn ? 'Statement Date' : '对账基准日'}**: ${soa.asOf}`,
    `- **${isEn ? 'Period' : '对账区间'}**: ${periodLabel}`,
  ];
  if (soa.aliases.length) lines.push(`- **${isEn ? 'Merged Aliases' : '归并别名'}**: ${soa.aliases.join(', ')}`);
  if (soa.master?.paymentTerms) lines.push(`- **${isEn ? 'Payment Terms' : '约定账期'}**: ${soa.master.paymentTerms}`);
  if (soa.master?.invoiceTitle || soa.master?.taxId) {
    lines.push(
      `- **${isEn ? 'Billing Info' : '开票资料'}**: ${[soa.master.invoiceTitle, soa.master.taxId, soa.master.bankName, soa.master.bankAccount].filter(Boolean).join(' · ')}`,
    );
  }
  lines.push('');

  lines.push(`## ${isEn ? '1. Currency Balance & Aging Summary' : '一、分币种往来汇总与账龄分析'}`);
  if (!soa.summaries.length) {
    lines.push(isEn ? '_No trade orders recorded for this period._' : '_本区间暂无台账订单往来。_');
  } else {
    lines.push(
      isEn
        ? '| Currency | Sales Total | Received | AR Open | Purchase Total | Paid | AP Open | Current | 1-30d | 31-60d | 61-90d | 90d+ |'
        : '| 币种 | 销售总额 | 已收款 | 未收(应收) | 采购总额 | 已付款 | 未付(应付) | 未逾期 | 1-30天 | 31-60天 | 61-90天 | 90天+ |',
    );
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const s of soa.summaries) {
      lines.push(
        `| ${s.currency} | ${money(s.salesTotalCents)} | ${money(s.salesPaidCents)} | ${money(s.receivableCents)} | ${money(s.purchaseTotalCents)} | ${money(s.purchasePaidCents)} | ${money(s.payableCents)} | ${money(s.aging.currentCents)} | ${money(s.aging.d1_30Cents)} | ${money(s.aging.d31_60Cents)} | ${money(s.aging.d61_90Cents)} | ${money(s.aging.d90PlusCents)} |`,
      );
    }
  }
  lines.push('');

  lines.push(`## ${isEn ? '2. Order Breakdown' : '二、订单明细'} (${soa.orders.length})`);
  if (!soa.orders.length) {
    lines.push(isEn ? '_None_' : '_无_');
  } else {
    lines.push(
      isEn
        ? '| Type | Order No | Date | Due | Currency | Total | Paid | Open Balance | Overdue |'
        : '| 类型 | 单号 | 日期 | 到期日 | 币种 | 订单总额 | 已结 | 未结余额 | 逾期天数 |',
    );
    lines.push('| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: |');
    for (const o of soa.orders) {
      lines.push(
        `| ${o.kind} | ${o.number} | ${o.date} | ${o.due || '—'} | ${o.currency} | ${money(o.totalCents)} | ${money(o.paidCents)} | ${money(o.balanceCents)} | ${o.overdueDays > 0 ? `${o.overdueDays}d` : '—'} |`,
      );
    }
  }
  lines.push('');

  lines.push(`## ${isEn ? '3. Receipts & Payments' : '三、收付款流水'} (${soa.transfers.length})`);
  if (!soa.transfers.length) {
    lines.push(isEn ? '_None_' : '_无_');
  } else {
    lines.push(
      isEn
        ? '| Date | Order No | Type | Currency | Amount | Reference | Note |'
        : '| 日期 | 订单号 | 类型 | 币种 | 金额 | 回单号/凭据 | 备注 |',
    );
    lines.push('| --- | --- | --- | --- | ---: | --- | --- |');
    for (const t of soa.transfers) {
      lines.push(`| ${t.date} | ${t.orderNumber} | ${t.kind} | ${t.currency} | ${money(t.cents)} | ${t.reference} | ${t.note || '—'} |`);
    }
  }
  lines.push('');

  if (soa.invoices.length) {
    lines.push(`## ${isEn ? '4. Archived Invoices' : '四、关联发票记录'} (${soa.invoices.length})`);
    for (const inv of soa.invoices) {
      lines.push(`- [${inv.direction}] ${inv.number} · ${inv.date || '—'} · ${inv.amount}`);
    }
    lines.push('');
  }

  if (soa.samples.length) {
    lines.push(`## ${isEn ? '5. Sample / Item Dispatches' : '五、寄样/物料往来记录'} (${soa.samples.length})`);
    for (const sp of soa.samples) {
      lines.push(`- ${sp.date} · ${sp.itemName} × ${sp.qty}${sp.unit}${sp.trackingNo ? ` (${sp.trackingNo})` : ''}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

const SOA_BORDER = { style: BorderStyle.SINGLE, size: 4, color: 'C8D1DC' };
const SOA_BORDERS = { top: SOA_BORDER, bottom: SOA_BORDER, left: SOA_BORDER, right: SOA_BORDER };
const SOA_MARGIN = { top: 70, bottom: 70, left: 100, right: 100 };

function soaCell(
  text: string,
  widthPct: number,
  opts: { header?: boolean; bold?: boolean; align?: (typeof AlignmentType)[keyof typeof AlignmentType] } = {},
): TableCell {
  return new TableCell({
    width: { size: widthPct, type: WidthType.PERCENTAGE },
    margins: SOA_MARGIN,
    borders: SOA_BORDERS,
    ...(opts.header ? { shading: { type: ShadingType.CLEAR, fill: 'EEF2F6', color: 'auto' } } : {}),
    children: [
      new Paragraph({
        alignment: opts.align ?? AlignmentType.LEFT,
        children: [new TextRun({ text: text || '—', bold: !!opts.bold || !!opts.header, size: opts.header ? 18 : 17 })],
      }),
    ],
  });
}

export async function buildCounterpartySoaDocx(
  soa: CounterpartySoaData,
  companyName = '',
  locale: 'zh' | 'en' = 'zh',
): Promise<Buffer> {
  const isEn = locale === 'en';
  const issuer = companyName.trim() || (isEn ? 'Vektor Operations' : 'Vektor 账务中心');
  const periodLabel =
    soa.fromDate || soa.toDate
      ? `${soa.fromDate || 'Start'} ~ ${soa.toDate || soa.asOf}`
      : isEn
        ? `Up to ${soa.asOf}`
        : `截止 ${soa.asOf}`;

  const children: (Paragraph | Table)[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 60 },
      children: [new TextRun({ text: issuer, bold: true, size: 28 })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 160 },
      children: [
        new TextRun({
          text: isEn ? `STATEMENT OF ACCOUNT · ${soa.partyName}` : `往来对账单 (SOA) · ${soa.partyName}`,
          bold: true,
          size: 24,
        }),
      ],
    }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            soaCell(isEn ? 'Counterparty' : '往来单位', 18, { header: true }),
            soaCell(soa.partyName, 32, { bold: true }),
            soaCell(isEn ? 'As Of Date' : '对账基准日', 18, { header: true }),
            soaCell(soa.asOf, 32),
          ],
        }),
        new TableRow({
          children: [
            soaCell(isEn ? 'Period' : '对账区间', 18, { header: true }),
            soaCell(periodLabel, 32),
            soaCell(isEn ? 'Payment Terms' : '约定账期', 18, { header: true }),
            soaCell(soa.master?.paymentTerms || '—', 32),
          ],
        }),
        new TableRow({
          children: [
            soaCell(isEn ? 'Tax ID / Title' : '开票抬头 / 税号', 18, { header: true }),
            soaCell([soa.master?.invoiceTitle, soa.master?.taxId].filter(Boolean).join(' / ') || '—', 32),
            soaCell(isEn ? 'Bank Account' : '银行账户', 18, { header: true }),
            soaCell([soa.master?.bankName, soa.master?.bankAccount].filter(Boolean).join(' · ') || '—', 32),
          ],
        }),
      ],
    }),
    new Paragraph({
      spacing: { before: 160, after: 80 },
      children: [new TextRun({ text: isEn ? '1. Currency Summary & Aging' : '一、分币种汇总与账龄', bold: true, size: 20 })],
    }),
  ];

  if (soa.summaries.length) {
    const sumHeaders = isEn
      ? ['Currency', 'Sales', 'Received', 'AR Open', 'Purchases', 'Paid', 'AP Open', '30d+ Overdue']
      : ['币种', '销售总额', '已收款', '应收未收', '采购总额', '已付款', '应付未付', '超30天逾期'];
    const widths = [10, 13, 13, 13, 13, 13, 13, 12];
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({ tableHeader: true, children: sumHeaders.map((h, i) => soaCell(h, widths[i], { header: true })) }),
          ...soa.summaries.map(
            (s) =>
              new TableRow({
                children: [
                  soaCell(s.currency, widths[0], { bold: true }),
                  soaCell(money(s.salesTotalCents), widths[1], { align: AlignmentType.RIGHT }),
                  soaCell(money(s.salesPaidCents), widths[2], { align: AlignmentType.RIGHT }),
                  soaCell(money(s.receivableCents), widths[3], { bold: true, align: AlignmentType.RIGHT }),
                  soaCell(money(s.purchaseTotalCents), widths[4], { align: AlignmentType.RIGHT }),
                  soaCell(money(s.purchasePaidCents), widths[5], { align: AlignmentType.RIGHT }),
                  soaCell(money(s.payableCents), widths[6], { bold: true, align: AlignmentType.RIGHT }),
                  soaCell(
                    money(s.aging.d31_60Cents + s.aging.d61_90Cents + s.aging.d90PlusCents),
                    widths[7],
                    { align: AlignmentType.RIGHT },
                  ),
                ],
              }),
          ),
        ],
      }),
    );
  } else {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: isEn ? 'No trade orders in this period.' : '本区间暂无订单往来记录。', size: 18 })],
      }),
    );
  }

  children.push(
    new Paragraph({
      spacing: { before: 160, after: 80 },
      children: [new TextRun({ text: isEn ? `2. Order Details (${soa.orders.length})` : `二、订单明细 (${soa.orders.length})`, bold: true, size: 20 })],
    }),
  );

  if (soa.orders.length) {
    const oHeaders = isEn
      ? ['Type', 'Order No', 'Date', 'Due', 'Cur', 'Total', 'Paid', 'Balance', 'Overdue']
      : ['类型', '单号', '日期', '到期日', '币种', '总额', '已结', '未结余额', '逾期'];
    const oWidths = [8, 16, 12, 12, 8, 12, 11, 13, 8];
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({ tableHeader: true, children: oHeaders.map((h, i) => soaCell(h, oWidths[i], { header: true })) }),
          ...soa.orders.map(
            (o) =>
              new TableRow({
                children: [
                  soaCell(o.kind, oWidths[0]),
                  soaCell(o.number, oWidths[1], { bold: true }),
                  soaCell(o.date, oWidths[2]),
                  soaCell(o.due || '—', oWidths[3]),
                  soaCell(o.currency, oWidths[4]),
                  soaCell(money(o.totalCents), oWidths[5], { align: AlignmentType.RIGHT }),
                  soaCell(money(o.paidCents), oWidths[6], { align: AlignmentType.RIGHT }),
                  soaCell(money(o.balanceCents), oWidths[7], { bold: true, align: AlignmentType.RIGHT }),
                  soaCell(o.overdueDays > 0 ? `${o.overdueDays}d` : '—', oWidths[8], { align: AlignmentType.RIGHT }),
                ],
              }),
          ),
        ],
      }),
    );
  }

  if (soa.transfers.length) {
    children.push(
      new Paragraph({
        spacing: { before: 160, after: 80 },
        children: [
          new TextRun({ text: isEn ? `3. Transfers & Payments (${soa.transfers.length})` : `三、收付款核销流水 (${soa.transfers.length})`, bold: true, size: 20 }),
        ],
      }),
    );
    const tHeaders = isEn
      ? ['Date', 'Order No', 'Type', 'Currency', 'Amount', 'Reference']
      : ['日期', '单号', '类型', '币种', '金额', '回单凭据号'];
    const tWidths = [15, 20, 10, 10, 18, 27];
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({ tableHeader: true, children: tHeaders.map((h, i) => soaCell(h, tWidths[i], { header: true })) }),
          ...soa.transfers.map(
            (t) =>
              new TableRow({
                children: [
                  soaCell(t.date, tWidths[0]),
                  soaCell(t.orderNumber, tWidths[1]),
                  soaCell(t.kind, tWidths[2]),
                  soaCell(t.currency, tWidths[3]),
                  soaCell(money(t.cents), tWidths[4], { align: AlignmentType.RIGHT }),
                  soaCell(t.reference, tWidths[5]),
                ],
              }),
          ),
        ],
      }),
    );
  }

  children.push(
    new Paragraph({
      spacing: { before: 220 },
      children: [
        new TextRun({
          text: isEn
            ? `Confirmed by ${issuer}   |   Counterparty Signature / Stamp: ______________________`
            : `对账确认方（${issuer}）   |   往来单位签章确认：______________________`,
          size: 18,
        }),
      ],
    }),
  );

  const doc = new Document({ sections: [{ children }] });
  return Packer.toBuffer(doc);
}
