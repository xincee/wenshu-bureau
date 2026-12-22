import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SqlValue } from 'sql.js';
import { listAdminLogs } from './admin';
import { isYmd, ymd } from './calendar';
import { listCounterparties } from './counterparties';
import { normalizeInvoiceNo, saveExpense, type ExpenseCategory } from './expenses';
import { archiveInvoice, detectInvoice, invoiceList, listInvoiceClaimMap, type InvoiceDirection } from './invoices';
import type { Store } from './store';
import { attachTradeFile, inspectTradeFile, readOrder, tradeList } from './trade';
import { cents, money } from './trade-types';

/**
 * Stage 3 Module 4: Batch Document Intake & Multi-Ledger Matching Queue.
 * - Accepts batches of local files (PDF, OFD, XML, Office, Images, Text/CSV).
 * - Parses document type, counterparty, document number, date, currency, and amount locally.
 * - Detects duplicate invoices / files across invoice archive, expense claims, and queue history.
 * - Resolves counterparty aliases (via CRM/SRM master records) and scores candidate targets across:
 *   1) Trade Orders (Sales / Purchases)
 *   2) Invoice Archive
 *   3) Expense Claim Drafts
 *   4) Seal Ledger Receipt Attachment
 */

export const SUPPORTED_INTAKE_EXTS = [
  'pdf',
  'ofd',
  'xml',
  'docx',
  'xlsx',
  'txt',
  'csv',
  'tsv',
  'md',
  'jpg',
  'jpeg',
  'png',
  'webp',
] as const;

export type IntakeDocKind =
  | 'invoice'
  | 'bank_receipt'
  | 'contract_order'
  | 'delivery_note'
  | 'expense_receipt'
  | 'other';

export type IntakeTargetLedger = 'trade_order' | 'invoice_archive' | 'expense_claim' | 'seal_log' | 'none';
export type IntakeStatus = 'pending' | 'committed' | 'skipped' | 'error';

export interface IntakeMatchCandidate {
  ledger: IntakeTargetLedger;
  targetId: string;
  label: string;
  score: number;
  reasons: string[];
}

export interface IntakeQueueItem {
  id: number;
  status: IntakeStatus;
  sourcePath: string;
  fileId: number | null;
  fileName: string;
  ext: string;
  sha256: string;
  sizeBytes: number;
  docKind: IntakeDocKind;
  company: string;
  direction: InvoiceDirection;
  party: string;
  docNo: string;
  invoiceCode: string;
  docDate: string;
  amount: string;
  amountCents: number;
  currency: string;
  duplicateWarning: string;
  extractedExcerpt: string;
  targetLedger: IntakeTargetLedger;
  targetId: string;
  targetLabel: string;
  confidence: number;
  candidates: IntakeMatchCandidate[];
  committedResult: string;
  errorMessage: string;
  note: string;
  createdAt: number;
  updatedAt: number;
}

export type IntakeQueuePatch = Partial<
  Pick<
    IntakeQueueItem,
    | 'docKind'
    | 'company'
    | 'direction'
    | 'party'
    | 'docNo'
    | 'invoiceCode'
    | 'docDate'
    | 'amount'
    | 'currency'
    | 'targetLedger'
    | 'targetId'
    | 'targetLabel'
    | 'status'
    | 'note'
  >
>;

export interface EnqueueIntakeInput {
  sourcePath: string;
  fileId?: number | null;
  fileName?: string;
  text?: string;
  defaultCompany?: string;
  sha256?: string;
  sizeBytes?: number;
  note?: string;
}

const SCHEMA_INTAKE = `
CREATE TABLE IF NOT EXISTS intake_queue (
  id INTEGER PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending',
  source_path TEXT NOT NULL DEFAULT '',
  file_id INTEGER,
  file_name TEXT NOT NULL,
  ext TEXT NOT NULL DEFAULT '',
  sha256 TEXT NOT NULL DEFAULT '',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  doc_kind TEXT NOT NULL DEFAULT 'other',
  company TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL DEFAULT '收票',
  party TEXT NOT NULL DEFAULT '',
  doc_no TEXT NOT NULL DEFAULT '',
  invoice_code TEXT NOT NULL DEFAULT '',
  doc_date TEXT NOT NULL DEFAULT '',
  amount TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'CNY',
  duplicate_warning TEXT NOT NULL DEFAULT '',
  extracted_excerpt TEXT NOT NULL DEFAULT '',
  target_ledger TEXT NOT NULL DEFAULT 'none',
  target_id TEXT NOT NULL DEFAULT '',
  target_label TEXT NOT NULL DEFAULT '',
  confidence INTEGER NOT NULL DEFAULT 0,
  candidates_json TEXT NOT NULL DEFAULT '[]',
  committed_result TEXT NOT NULL DEFAULT '',
  error_message TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_intake_queue_status ON intake_queue(status, id DESC);
CREATE INDEX IF NOT EXISTS ix_intake_queue_sha ON intake_queue(sha256);
`;

type Row = Record<string, SqlValue>;

const clean = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);

const VALID_KINDS: readonly IntakeDocKind[] = [
  'invoice',
  'bank_receipt',
  'contract_order',
  'delivery_note',
  'expense_receipt',
  'other',
];
const VALID_LEDGERS: readonly IntakeTargetLedger[] = [
  'trade_order',
  'invoice_archive',
  'expense_claim',
  'seal_log',
  'none',
];
const VALID_STATUSES: readonly IntakeStatus[] = ['pending', 'committed', 'skipped', 'error'];

function normalizeDocKind(v: unknown, fallback: IntakeDocKind = 'other'): IntakeDocKind {
  return typeof v === 'string' && (VALID_KINDS as readonly string[]).includes(v) ? (v as IntakeDocKind) : fallback;
}

function normalizeLedger(v: unknown, fallback: IntakeTargetLedger = 'none'): IntakeTargetLedger {
  return typeof v === 'string' && (VALID_LEDGERS as readonly string[]).includes(v) ? (v as IntakeTargetLedger) : fallback;
}

function normalizeStatus(v: unknown, fallback: IntakeStatus = 'pending'): IntakeStatus {
  return typeof v === 'string' && (VALID_STATUSES as readonly string[]).includes(v) ? (v as IntakeStatus) : fallback;
}

function normalizeCurrencyCode(raw: unknown): string {
  const s = clean(raw, 12).toUpperCase();
  if (!s || s === '人民币' || s === 'RMB') return 'CNY';
  return /^[A-Z]{3}$/.test(s) ? s : 'CNY';
}

function parseSafeCents(raw: unknown): { amount: string; amountCents: number } {
  const s = String(raw ?? '').trim().replaceAll(',', '');
  if (!s) return { amount: '', amountCents: 0 };
  try {
    const n = cents(s, true);
    if (n <= 0) return { amount: '', amountCents: 0 };
    return { amount: (n / 100).toFixed(2), amountCents: n };
  } catch {
    return { amount: '', amountCents: 0 };
  }
}

function parseAnyYmd(text: string): string {
  const m = text.match(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/) || text.match(/\b(\d{4})(\d{2})(\d{2})\b/);
  if (!m) return '';
  const candidate = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return isYmd(candidate) ? candidate : '';
}

function safeParseCandidates(raw: unknown): IntakeMatchCandidate[] {
  try {
    const parsed = JSON.parse(String(raw ?? '[]'));
    return Array.isArray(parsed) ? (parsed as IntakeMatchCandidate[]) : [];
  } catch {
    return [];
  }
}

function mapRow(r: Row): IntakeQueueItem {
  return {
    id: Number(r.id),
    status: normalizeStatus(r.status),
    sourcePath: String(r.source_path ?? ''),
    fileId: r.file_id === null || r.file_id === undefined ? null : Number(r.file_id),
    fileName: String(r.file_name ?? ''),
    ext: String(r.ext ?? ''),
    sha256: String(r.sha256 ?? ''),
    sizeBytes: Math.max(0, Number(r.size_bytes ?? 0)),
    docKind: normalizeDocKind(r.doc_kind),
    company: String(r.company ?? ''),
    direction: r.direction === '开票' ? '开票' : '收票',
    party: String(r.party ?? ''),
    docNo: String(r.doc_no ?? ''),
    invoiceCode: String(r.invoice_code ?? ''),
    docDate: String(r.doc_date ?? ''),
    amount: String(r.amount ?? ''),
    amountCents: Math.max(0, Number(r.amount_cents ?? 0)),
    currency: normalizeCurrencyCode(r.currency),
    duplicateWarning: String(r.duplicate_warning ?? ''),
    extractedExcerpt: String(r.extracted_excerpt ?? ''),
    targetLedger: normalizeLedger(r.target_ledger),
    targetId: String(r.target_id ?? ''),
    targetLabel: String(r.target_label ?? ''),
    confidence: Math.max(0, Math.min(100, Number(r.confidence ?? 0))),
    candidates: safeParseCandidates(r.candidates_json),
    committedResult: String(r.committed_result ?? ''),
    errorMessage: String(r.error_message ?? ''),
    note: String(r.note ?? ''),
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  };
}

export function ensureIntakeSchema(store: Store): void {
  store.db.exec(SCHEMA_INTAKE);
}

export interface AnalyzedDocFields {
  docKind: IntakeDocKind;
  company: string;
  direction: InvoiceDirection;
  party: string;
  docNo: string;
  invoiceCode: string;
  docDate: string;
  amount: string;
  amountCents: number;
  currency: string;
  extractedExcerpt: string;
}

export function analyzeDocumentText(
  fileName: string,
  text: string,
  opts: { defaultCompany?: string; knownParties?: string[] } = {},
): AnalyzedDocFields {
  const normalizedText = String(text ?? '').trim();
  const sampleHead = `${fileName}\n${normalizedText.slice(0, 600)}`;
  const inv = detectInvoice(normalizedText, { company: opts.defaultCompany ?? '' });
  const tr = inspectTradeFile(fileName, normalizedText);

  let docKind: IntakeDocKind = 'other';
  if (/高铁|火车票|机票|行程单|打车|滴滴|住宿|酒店|餐饮|停车费|过路费|报销|\btaxi\b|\bhotel\b|\bflight\b|\bitinerary\b/i.test(sampleHead) && !/银行回单|电子回单|转账凭证|\bbank\s*slip\b/i.test(sampleHead)) {
    docKind = 'expense_receipt';
  } else if (/回单|水单|回执|转账凭证|\bbank\s*slip\b|\bremittance\b/i.test(sampleHead)) {
    docKind = 'bank_receipt';
  } else if (inv.number || inv.code || /发票|数电票|增值税|\btax\s*invoice\b/i.test(sampleHead)) {
    docKind = 'invoice';
  } else if (/送货单|发货单|入库单|提单|装箱单|\bpacking\s*list\b|\bbill\s*of\s*lading\b|\bdelivery\b/i.test(sampleHead)) {
    docKind = 'delivery_note';
  } else if (/合同|协议|采购单|销售单|订单|\bproforma\b|\bcontract\b|\bagreement\b|\bpurchase\s*order\b|\bquotation\b/i.test(sampleHead)) {
    docKind = 'contract_order';
  }

  let docNo = clean(inv.number || tr.docNo, 80);
  if (!docNo) {
    const mNo = normalizedText.match(
      /(?:回单号|流水号|凭证号|协议编号|合同编号|订单号|单号|Reference|Ref\.?\s*No\.?|Order\s*No\.?)\s*[：:=]?\s*([A-Za-z0-9][A-Za-z0-9_./-]{2,39})/i,
    );
    if (mNo) docNo = clean(mNo[1], 80);
  }

  let party = clean(tr.party || inv.party, 160);
  if (!party) {
    const mParty = normalizedText.match(
      /(?:收款方|付款方|收款人|户名|对方单位|往来单位|甲方|乙方|买方|卖方|buyer|seller|beneficiary|vendor|supplier|customer)\s*[：:]\s*(.+?)(?=\s{2,}|\s+(?:实付|实收|付款|收款|总额|总计|金额|合计|小计|币种|币别|日期|时间|交易日|成交日|订单号|合同号|发票号|回单号|流水号|单号)\s*[：:=]|\r|\n|，|,|;|；|<|>|$)/i,
    );
    if (mParty) party = clean(mParty[1], 160);
  }
  if (party) {
    party = clean(party.split(/\s{2,}|\s+(?:实付|实收|付款|收款|总额|总计|金额|合计|小计|币种|币别|日期|交易日|单号)\s*[：:=]/)[0], 160);
  }
  if (!party && opts.knownParties?.length) {
    const hayLower = `${fileName}\n${normalizedText}`.toLowerCase();
    const matched = opts.knownParties
      .filter((p) => p.trim().length >= 2 && hayLower.includes(p.trim().toLowerCase()))
      .sort((a, b) => b.length - a.length);
    if (matched.length) party = clean(matched[0], 160);
  }

  let currency = normalizeCurrencyCode(tr.currency);
  if (!tr.currency) {
    const mCur = normalizedText.match(/\b(USD|EUR|GBP|HKD|CNY|RMB)\b/i);
    if (mCur) currency = normalizeCurrencyCode(mCur[1]);
    else if (normalizedText.includes('$') && !normalizedText.includes('¥') && !normalizedText.includes('￥')) currency = 'USD';
    else if (normalizedText.includes('€')) currency = 'EUR';
  }

  let { amount, amountCents } = parseSafeCents(inv.amount || tr.amount);
  if (!amountCents) {
    const mAmt = normalizedText.match(
      /(?:实付|实收|付款|收款|总额|总计|金额|合计|小计|total|amount|grand\s*total)\s*[：:=]?\s*(?:USD|EUR|GBP|HKD|CNY|RMB)?\s*[¥￥$€£]?\s*(\d[\d,]*(?:\.\d{1,2}))/i,
    );
    if (mAmt) {
      ({ amount, amountCents } = parseSafeCents(mAmt[1]));
    }
  }

  let docDate = clean(inv.date, 20);
  if (!docDate) {
    const dateLine = normalizedText.match(/(?:日期|时间|date|issued|交易日|成交日)\s*[：:=]?\s*([^\r\n]{6,28})/i)?.[1] ?? normalizedText.slice(0, 400);
    docDate = parseAnyYmd(dateLine);
  }

  return {
    docKind,
    company: clean(inv.company || opts.defaultCompany, 120),
    direction: inv.direction === '开票' ? '开票' : '收票',
    party,
    docNo,
    invoiceCode: clean(inv.code, 40),
    docDate,
    amount,
    amountCents,
    currency,
    extractedExcerpt: normalizedText.slice(0, 500),
  };
}

interface MatchContext {
  aliasLookup: Map<string, string>;
  orders: ReturnType<typeof tradeList>;
  invoices: ReturnType<typeof invoiceList>;
  claimMap: ReturnType<typeof listInvoiceClaimMap>;
  pendingSeals: ReturnType<typeof listAdminLogs>;
  queueShas: { id: number; sha256: string; status: IntakeStatus }[];
}

function buildMatchContext(store: Store): MatchContext {
  const aliasLookup = new Map<string, string>();
  for (const cp of listCounterparties(store)) {
    const canon = cp.name.trim().toLowerCase();
    aliasLookup.set(canon, cp.key);
    for (const a of cp.aliases) {
      const ak = a.trim().toLowerCase();
      if (ak && !aliasLookup.has(ak)) aliasLookup.set(ak, cp.key);
    }
  }
  const queueShas = store
    .all<{ id: number; sha256: string; status: string }>(
      "SELECT id, sha256, status FROM intake_queue WHERE trim(sha256) <> '' AND status IN ('pending', 'committed')",
    )
    .map((r) => ({ id: Number(r.id), sha256: String(r.sha256), status: normalizeStatus(r.status) }));

  return {
    aliasLookup,
    orders: tradeList(store),
    invoices: invoiceList(store),
    claimMap: listInvoiceClaimMap(store),
    pendingSeals: listAdminLogs(store, { sealOnly: true, limit: 200 }).filter(
      (l) => l.action === 'seal' && l.fileId === null,
    ),
    queueShas,
  };
}

function partiesMatch(ctx: MatchContext, a: string, b: string): boolean {
  const al = a.trim().toLowerCase();
  const bl = b.trim().toLowerCase();
  if (!al || !bl) return false;
  if (al === bl || al.includes(bl) || bl.includes(al)) return true;
  const ka = ctx.aliasLookup.get(al);
  const kb = ctx.aliasLookup.get(bl);
  return Boolean(ka && kb && ka === kb);
}

function evaluateMatches(
  ctx: MatchContext,
  item: Pick<
    IntakeQueueItem,
    'id' | 'sha256' | 'fileName' | 'docKind' | 'direction' | 'party' | 'docNo' | 'invoiceCode' | 'amount' | 'amountCents' | 'currency' | 'extractedExcerpt'
  >,
): {
  duplicateWarning: string;
  targetLedger: IntakeTargetLedger;
  targetId: string;
  targetLabel: string;
  confidence: number;
  candidates: IntakeMatchCandidate[];
} {
  const dupWarnings: string[] = [];
  const normNo = normalizeInvoiceNo(item.docNo);

  if (item.sha256) {
    const hashHit = ctx.invoices.find((inv) => inv.hash.toLowerCase() === item.sha256.toLowerCase());
    if (hashHit) {
      dupWarnings.push(`发票档案中已存在相同文件（${hashHit.number || hashHit.original}）`);
    }
    const queueHit = ctx.queueShas.find((q) => q.id !== item.id && q.sha256.toLowerCase() === item.sha256.toLowerCase());
    if (queueHit) {
      dupWarnings.push(queueHit.status === 'committed' ? '单据队列中已入账过相同文件' : '单据队列中已存在相同文件');
    }
  }
  if (normNo) {
    const numHit = ctx.invoices.find((inv) => normalizeInvoiceNo(inv.number) === normNo);
    if (numHit && !dupWarnings.some((w) => w.includes(numHit.number))) {
      dupWarnings.push(`发票档案中已存在同票号发票 ${item.docNo}`);
    }
    const claimHit = ctx.claimMap[normNo];
    if (claimHit) {
      dupWarnings.push(`发票号 ${item.docNo} 已被报销单 ${claimHit.code} 使用`);
    }
  }

  const duplicateWarning = dupWarnings.join('；');
  const candidates: IntakeMatchCandidate[] = [];

  // 1. Trade Order candidates
  const docBodyHay = `${item.fileName}\n${item.extractedExcerpt}`;
  for (const ord of ctx.orders) {
    let score = 0;
    const reasons: string[] = [];
    const docLower = item.docNo.trim().toLowerCase();
    const orderNos = [ord.number, ord.sale?.customerPO ?? '', ord.sale?.invoiceNo ?? '']
      .map((s) => s.trim())
      .filter(Boolean);
    const directNoHit = docLower && orderNos.some((n) => n.toLowerCase() === docLower || (docLower.length >= 4 && n.toLowerCase().includes(docLower)));
    const excerptNoHit =
      !directNoHit &&
      orderNos.some((n) => {
        if (n.length < 4) return false;
        const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(?:^|[^A-Za-z0-9])${escaped}(?:[^A-Za-z0-9]|$)`, 'i').test(docBodyHay);
      });
    if (directNoHit || excerptNoHit) {
      score += 55;
      reasons.push(`单号匹配 ${ord.number}`);
    }
    if (item.party && partiesMatch(ctx, item.party, ord.party)) {
      score += 30;
      reasons.push(`往来方匹配「${ord.party}」`);
    }
    if (item.amountCents > 0) {
      if (item.amountCents === ord.total || item.amountCents === ord.balance) {
        score += 25;
        reasons.push(`金额精确匹配 ${ord.currency} ${money(item.amountCents)}`);
      } else if (ord.total > 0 && Math.abs(item.amountCents - ord.total) / ord.total <= 0.01) {
        score += 12;
        reasons.push('金额近似匹配 (≤1%)');
      }
    }
    if (item.currency && item.currency === ord.currency.toUpperCase()) {
      score += 10;
    }
    if (score >= 30) {
      candidates.push({
        ledger: 'trade_order',
        targetId: ord.id,
        label: `${ord.kind} ${ord.number} · ${ord.party} (${ord.currency} ${money(ord.total)})`,
        score: Math.min(99, score),
        reasons,
      });
    }
  }

  // 2. Invoice Archive candidate
  if (item.docKind === 'invoice' || Boolean(item.invoiceCode)) {
    const hasInvoiceDup = dupWarnings.some((w) => w.includes('发票档案'));
    candidates.push({
      ledger: 'invoice_archive',
      targetId: 'new',
      label: `归档至发票档案（${item.direction}${item.docNo ? ` · ${item.docNo}` : ''}）`,
      score: hasInvoiceDup ? 35 : 72,
      reasons: [
        item.docNo ? `识别发票号 ${item.docNo}` : '识别为税务/商业发票',
        ...(hasInvoiceDup ? ['档案库已有重复记录'] : []),
      ],
    });
  }

  // 3. Expense Claim candidate
  if (item.docKind === 'expense_receipt') {
    const claimed = normNo && Boolean(ctx.claimMap[normNo]);
    candidates.push({
      ledger: 'expense_claim',
      targetId: 'new-draft',
      label: `生成费用报销单草稿${item.amount ? ` (${item.currency} ${item.amount})` : ''}`,
      score: claimed ? 38 : 82,
      reasons: ['识别为差旅/票据报销凭证', ...(claimed ? ['票号已关联报销单'] : [])],
    });
  } else if (item.docKind === 'invoice' && item.direction === '收票' && item.amountCents > 0 && item.amountCents <= 2_000_000) {
    candidates.push({
      ledger: 'expense_claim',
      targetId: 'new-draft',
      label: `转建费用报销单草稿 (${item.currency} ${item.amount})`,
      score: normNo && ctx.claimMap[normNo] ? 25 : 55,
      reasons: ['收票小额费用候选'],
    });
  }

  // 4. Seal Ledger missing receipt candidate
  const stem = path.basename(item.fileName, path.extname(item.fileName)).toLowerCase();
  for (const log of ctx.pendingSeals) {
    let score = 0;
    const reasons: string[] = [];
    if (item.docKind === 'contract_order' || /合同|协议|contract/i.test(item.fileName)) {
      score += 15;
    }
    if (item.party && log.counterparty && partiesMatch(ctx, item.party, log.counterparty)) {
      score += 45;
      reasons.push(`用印对方匹配「${log.counterparty}」`);
    }
    if (log.purpose && (stem.includes(log.purpose.toLowerCase()) || log.purpose.toLowerCase().includes(stem))) {
      score += 35;
      reasons.push(`用印事由匹配「${log.purpose}」`);
    }
    if (score >= 45) {
      candidates.push({
        ledger: 'seal_log',
        targetId: String(log.id),
        label: `补传用印底单：${log.itemName} · ${log.counterparty || log.person}`,
        score: Math.min(95, score),
        reasons,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const topCandidates = candidates.slice(0, 6);
  const best = topCandidates[0];
  return {
    duplicateWarning,
    targetLedger: best ? best.ledger : 'none',
    targetId: best ? best.targetId : '',
    targetLabel: best ? best.label : '',
    confidence: best ? best.score : 0,
    candidates: topCandidates,
  };
}

export function enqueueIntakeDocument(store: Store, input: EnqueueIntakeInput): IntakeQueueItem {
  ensureIntakeSchema(store);
  const sourcePath = clean(input.sourcePath, 600);
  const fileName = clean(input.fileName || (sourcePath ? path.basename(sourcePath) : ''), 200);
  if (!fileName) throw new Error('单据文件名不能为空');
  const ext = path.extname(fileName).slice(1).toLowerCase();
  if (!(SUPPORTED_INTAKE_EXTS as readonly string[]).includes(ext)) {
    throw new Error(`暂不支持该单据格式 (.${ext || '未知'})`);
  }

  let sha256 = clean(input.sha256, 80);
  let sizeBytes = Math.max(0, Math.round(Number(input.sizeBytes ?? 0)));
  if ((!sha256 || !sizeBytes) && sourcePath && fs.existsSync(sourcePath)) {
    const stat = fs.statSync(sourcePath);
    if (stat.size > 40 * 1024 * 1024) throw new Error('单份单据上限 40 MB');
    sizeBytes = stat.size;
    if (!sha256) {
      sha256 = createHash('sha256').update(fs.readFileSync(sourcePath)).digest('hex');
    }
  }

  const knownParties = listCounterparties(store).flatMap((c) => [c.name, ...c.aliases]);
  const analyzed = analyzeDocumentText(fileName, input.text ?? '', {
    defaultCompany: input.defaultCompany,
    knownParties,
  });

  const ctx = buildMatchContext(store);
  const match = evaluateMatches(ctx, {
    id: 0,
    sha256,
    fileName,
    docKind: analyzed.docKind,
    direction: analyzed.direction,
    party: analyzed.party,
    docNo: analyzed.docNo,
    invoiceCode: analyzed.invoiceCode,
    amount: analyzed.amount,
    amountCents: analyzed.amountCents,
    currency: analyzed.currency,
    extractedExcerpt: analyzed.extractedExcerpt,
  });

  const now = Date.now();
  store.run(
    `INSERT INTO intake_queue (
       status, source_path, file_id, file_name, ext, sha256, size_bytes,
       doc_kind, company, direction, party, doc_no, invoice_code, doc_date,
       amount, amount_cents, currency, duplicate_warning, extracted_excerpt,
       target_ledger, target_id, target_label, confidence, candidates_json,
       committed_result, error_message, note, created_at, updated_at
     ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      'pending',
      sourcePath,
      input.fileId ?? null,
      fileName,
      ext,
      sha256,
      sizeBytes,
      analyzed.docKind,
      analyzed.company,
      analyzed.direction,
      analyzed.party,
      analyzed.docNo,
      analyzed.invoiceCode,
      analyzed.docDate,
      analyzed.amount,
      analyzed.amountCents,
      analyzed.currency,
      match.duplicateWarning,
      analyzed.extractedExcerpt,
      match.targetLedger,
      match.targetId,
      match.targetLabel,
      match.confidence,
      JSON.stringify(match.candidates),
      '',
      '',
      clean(input.note, 400),
      now,
      now,
    ],
  );
  const id = store.lastId();
  return getIntakeItem(store, id)!;
}

export function getIntakeItem(store: Store, id: number): IntakeQueueItem | null {
  ensureIntakeSchema(store);
  const row = store.get<Row>('SELECT * FROM intake_queue WHERE id = ?', [id]);
  return row ? mapRow(row) : null;
}

export function listIntakeQueue(store: Store, filter: { status?: IntakeStatus | 'all'; q?: string } = {}): IntakeQueueItem[] {
  ensureIntakeSchema(store);
  let rows = store.all<Row>('SELECT * FROM intake_queue ORDER BY id DESC').map(mapRow);
  if (filter.status && filter.status !== 'all') {
    rows = rows.filter((r) => r.status === filter.status);
  }
  const q = clean(filter.q, 120).toLowerCase();
  if (q) {
    rows = rows.filter((r) =>
      [r.fileName, r.party, r.docNo, r.company, r.targetLabel, r.duplicateWarning, r.committedResult, r.note]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }
  return rows;
}

export function updateIntakeItem(
  store: Store,
  id: number,
  patch: IntakeQueuePatch,
  opts: { rematch?: boolean } = {},
): IntakeQueueItem {
  ensureIntakeSchema(store);
  const existing = getIntakeItem(store, id);
  if (!existing) throw new Error('单据队列记录不存在');

  const docKind = patch.docKind !== undefined ? normalizeDocKind(patch.docKind, existing.docKind) : existing.docKind;
  const company = patch.company !== undefined ? clean(patch.company, 120) : existing.company;
  const direction = patch.direction !== undefined ? (patch.direction === '开票' ? '开票' : '收票') : existing.direction;
  const party = patch.party !== undefined ? clean(patch.party, 160) : existing.party;
  const docNo = patch.docNo !== undefined ? clean(patch.docNo, 80) : existing.docNo;
  const invoiceCode = patch.invoiceCode !== undefined ? clean(patch.invoiceCode, 40) : existing.invoiceCode;
  const docDate = patch.docDate !== undefined ? clean(patch.docDate, 20) : existing.docDate;
  const currency = patch.currency !== undefined ? normalizeCurrencyCode(patch.currency) : existing.currency;
  const amt = patch.amount !== undefined ? parseSafeCents(patch.amount) : { amount: existing.amount, amountCents: existing.amountCents };
  const status = patch.status !== undefined ? normalizeStatus(patch.status, existing.status) : existing.status;
  const note = patch.note !== undefined ? clean(patch.note, 400) : existing.note;

  let targetLedger = patch.targetLedger !== undefined ? normalizeLedger(patch.targetLedger, existing.targetLedger) : existing.targetLedger;
  let targetId = patch.targetId !== undefined ? clean(patch.targetId, 160) : existing.targetId;
  let targetLabel = patch.targetLabel !== undefined ? clean(patch.targetLabel, 240) : existing.targetLabel;
  let confidence = existing.confidence;
  let duplicateWarning = existing.duplicateWarning;
  let candidates = existing.candidates;

  if (opts.rematch) {
    const ctx = buildMatchContext(store);
    const matched = evaluateMatches(ctx, {
      id: existing.id,
      sha256: existing.sha256,
      fileName: existing.fileName,
      docKind,
      direction,
      party,
      docNo,
      invoiceCode,
      amount: amt.amount,
      amountCents: amt.amountCents,
      currency,
      extractedExcerpt: existing.extractedExcerpt,
    });
    duplicateWarning = matched.duplicateWarning;
    candidates = matched.candidates;
    if (patch.targetLedger === undefined) {
      targetLedger = matched.targetLedger;
      targetId = matched.targetId;
      targetLabel = matched.targetLabel;
      confidence = matched.confidence;
    }
  } else if (patch.targetLedger !== undefined || patch.targetId !== undefined) {
    const cand = existing.candidates.find((c) => c.ledger === targetLedger && (!targetId || c.targetId === targetId));
    if (cand) {
      targetId = cand.targetId;
      targetLabel = patch.targetLabel ?? cand.label;
      confidence = cand.score;
    } else if (!patch.targetLabel) {
      if (targetLedger === 'invoice_archive') targetLabel = `归档至发票档案（${direction}）`;
      else if (targetLedger === 'expense_claim') targetLabel = `生成费用报销单草稿`;
      else if (targetLedger === 'none') {
        targetId = '';
        targetLabel = '';
        confidence = 0;
      }
    }
  }

  store.run(
    `UPDATE intake_queue
     SET doc_kind=?, company=?, direction=?, party=?, doc_no=?, invoice_code=?, doc_date=?,
         amount=?, amount_cents=?, currency=?, duplicate_warning=?,
         target_ledger=?, target_id=?, target_label=?, confidence=?, candidates_json=?,
         status=?, note=?, updated_at=?
     WHERE id=?`,
    [
      docKind,
      company,
      direction,
      party,
      docNo,
      invoiceCode,
      docDate,
      amt.amount,
      amt.amountCents,
      currency,
      duplicateWarning,
      targetLedger,
      targetId,
      targetLabel,
      confidence,
      JSON.stringify(candidates),
      status,
      note,
      Date.now(),
      id,
    ],
  );
  return getIntakeItem(store, id)!;
}

export function rematchIntakeQueue(store: Store, id?: number): IntakeQueueItem[] {
  ensureIntakeSchema(store);
  const targets = id !== undefined ? [getIntakeItem(store, id)].filter((x): x is IntakeQueueItem => Boolean(x)) : listIntakeQueue(store, { status: 'pending' });
  const ctx = buildMatchContext(store);
  for (const item of targets) {
    if (item.status === 'committed') continue;
    const matched = evaluateMatches(ctx, item);
    store.run(
      `UPDATE intake_queue
       SET duplicate_warning=?, target_ledger=?, target_id=?, target_label=?, confidence=?, candidates_json=?, updated_at=?
       WHERE id=?`,
      [
        matched.duplicateWarning,
        matched.targetLedger,
        matched.targetId,
        matched.targetLabel,
        matched.confidence,
        JSON.stringify(matched.candidates),
        Date.now(),
        item.id,
      ],
    );
  }
  return listIntakeQueue(store);
}

export function deleteIntakeItem(store: Store, id: number): void {
  ensureIntakeSchema(store);
  store.run('DELETE FROM intake_queue WHERE id = ?', [id]);
}

export function clearIntakeQueue(store: Store, statuses: IntakeStatus[] = ['committed', 'skipped']): number {
  ensureIntakeSchema(store);
  if (!statuses.length) return 0;
  const cleanStatuses = statuses.map((s) => normalizeStatus(s));
  const placeholders = cleanStatuses.map(() => '?').join(',');
  const before = Number(store.get<{ n: number }>(`SELECT COUNT(*) AS n FROM intake_queue WHERE status IN (${placeholders})`, cleanStatuses)?.n ?? 0);
  store.run(`DELETE FROM intake_queue WHERE status IN (${placeholders})`, cleanStatuses);
  return before;
}

function inferExpenseCategory(item: IntakeQueueItem): ExpenseCategory {
  const s = `${item.fileName} ${item.extractedExcerpt} ${item.note}`.toLowerCase();
  if (/高铁|火车|机票|航班|住宿|酒店|hotel|flight|train/.test(s)) return 'travel';
  if (/快递|物流|运费|顺丰|dhl|fedex|ups/.test(s)) return 'logistics';
  if (/加油|停车|过路|高速|保养|车/.test(s)) return 'vehicle';
  if (/招待|餐|宴/.test(s)) return 'entertainment';
  if (/展|布展|物料/.test(s)) return 'exhibition';
  return 'office';
}

export async function commitIntakeItem(
  store: Store,
  userData: string,
  id: number,
  opts: {
    readText?: (file: string, ext: string) => Promise<string>;
    forceDuplicate?: boolean;
    applicant?: string;
  } = {},
): Promise<IntakeQueueItem> {
  ensureIntakeSchema(store);
  const item = getIntakeItem(store, id);
  if (!item) throw new Error('单据队列记录不存在');
  if (item.status === 'committed') throw new Error('该单据已经入账，请勿重复提交');
  if (item.targetLedger === 'none') throw new Error('请先选择目标台账后再入账');
  if (item.duplicateWarning && !opts.forceDuplicate) {
    throw new Error(`检测到重复单据风险：${item.duplicateWarning}；如确认继续请使用强制入账`);
  }

  const readText = opts.readText ?? (async () => item.extractedExcerpt);
  let committedResult = '';

  try {
    if (item.targetLedger === 'trade_order') {
      if (!item.targetId) throw new Error('请选择要挂载的目标业务订单');
      if (!item.sourcePath || !fs.existsSync(item.sourcePath)) throw new Error('源单据文件不存在或已移动');
      const ord = readOrder(store, item.targetId);
      const attachId = await attachTradeFile(store, userData, item.targetId, item.sourcePath, readText);
      const updatedOrd = readOrder(store, item.targetId);
      const attached = updatedOrd.files.find((f) => f.id === attachId);
      if (item.docKind === 'invoice') {
        await archiveInvoice(
          store,
          userData,
          item.sourcePath,
          item.fileName,
          attached?.text || item.extractedExcerpt,
          {
            company: item.company || ord.company,
            party: item.party || ord.party,
            direction: ord.kind === '销售' ? '开票' : '收票',
            number: item.docNo || undefined,
            code: item.invoiceCode || undefined,
            date: item.docDate || undefined,
            amount: item.amount || undefined,
          },
          item.targetId,
        );
      }
      committedResult = `已挂载至${ord.kind}订单 ${ord.number}`;
    } else if (item.targetLedger === 'invoice_archive') {
      if (!item.sourcePath || !fs.existsSync(item.sourcePath)) throw new Error('源发票文件不存在或已移动');
      const rec = await archiveInvoice(
        store,
        userData,
        item.sourcePath,
        item.fileName,
        item.extractedExcerpt,
        {
          company: item.company,
          direction: item.direction,
          party: item.party,
          number: item.docNo,
          code: item.invoiceCode,
          date: item.docDate,
          amount: item.amount,
        },
      );
      committedResult = `已归档至发票档案 ${rec.number || rec.id.slice(0, 8)}`;
    } else if (item.targetLedger === 'expense_claim') {
      if (item.amountCents <= 0) {
        throw new Error('生成报销草稿前请先填写或识别单据金额（须大于 0）');
      }
      const category = inferExpenseCategory(item);
      const claimDate = item.docDate && isYmd(item.docDate) ? item.docDate : ymd();
      const exp = saveExpense(store, {
        applicant: clean(opts.applicant, 80) || '单据队列导入',
        title: `${item.party ? `${item.party} · ` : ''}${path.basename(item.fileName, path.extname(item.fileName))}`.slice(0, 120),
        category,
        currency: item.currency || 'CNY',
        status: 'draft',
        claimDate,
        note: item.note || `由单据智能队列导入 (${item.fileName})`,
        items: [
          {
            itemDate: claimDate,
            feeType: category === 'travel' ? '差旅' : category === 'logistics' ? '物流' : '费用',
            description: `${item.party ? `${item.party} · ` : ''}${item.fileName}`.slice(0, 200),
            amountCents: item.amountCents,
            invoiceNo: opts.forceDuplicate ? '' : item.docNo,
            fileId: item.fileId,
            note: opts.forceDuplicate && item.docNo ? `重复核对发票号: ${item.docNo}` : '',
          },
        ],
      });
      committedResult = `已生成报销草稿 ${exp.code}`;
    } else if (item.targetLedger === 'seal_log') {
      const logId = Number.parseInt(item.targetId, 10);
      if (!Number.isFinite(logId) || logId <= 0) throw new Error('请选择有效的用印台账记录');
      const row = store.get<Row>("SELECT id FROM admin_logs WHERE id = ? AND action = 'seal'", [logId]);
      if (!row) throw new Error('对应的用印台账记录不存在');
      const linkedName = item.fileId
        ? String(store.get<Row>('SELECT name FROM files WHERE id = ?', [item.fileId])?.name ?? item.fileName)
        : item.fileName;
      store.run('UPDATE admin_logs SET file_id = ?, file_name = ? WHERE id = ?', [item.fileId, linkedName, logId]);
      committedResult = `已关联用印底单 #${logId}`;
    }
  } catch (err: any) {
    const msg = String(err?.message ?? err ?? '入账失败');
    store.run("UPDATE intake_queue SET status = 'error', error_message = ?, updated_at = ? WHERE id = ?", [msg, Date.now(), id]);
    throw err;
  }

  store.run(
    "UPDATE intake_queue SET status = 'committed', committed_result = ?, error_message = '', updated_at = ? WHERE id = ?",
    [committedResult, Date.now(), id],
  );
  return getIntakeItem(store, id)!;
}

export async function commitIntakeBatch(
  store: Store,
  userData: string,
  opts: {
    ids?: number[];
    minConfidence?: number;
    forceDuplicate?: boolean;
    readText?: (file: string, ext: string) => Promise<string>;
    applicant?: string;
  } = {},
): Promise<{ committed: number; skipped: number; failed: number; results: { id: number; ok: boolean; message: string }[] }> {
  ensureIntakeSchema(store);
  const minConf = Math.max(0, Number(opts.minConfidence ?? 60));
  const pending = listIntakeQueue(store, { status: 'pending' });
  const pool = opts.ids?.length ? pending.filter((x) => opts.ids!.includes(x.id)) : pending;

  let committed = 0;
  let skipped = 0;
  let failed = 0;
  const results: { id: number; ok: boolean; message: string }[] = [];

  for (const item of pool) {
    if (item.targetLedger === 'none' || (!opts.ids?.length && item.confidence < minConf)) {
      skipped += 1;
      results.push({ id: item.id, ok: false, message: '置信度不足或未选择目标台账，已保留待人工确认' });
      continue;
    }
    if (item.duplicateWarning && !opts.forceDuplicate) {
      skipped += 1;
      results.push({ id: item.id, ok: false, message: `存在重复提醒，跳过自动入账：${item.duplicateWarning}` });
      continue;
    }
    try {
      const done = await commitIntakeItem(store, userData, item.id, opts);
      committed += 1;
      results.push({ id: item.id, ok: true, message: done.committedResult });
    } catch (e: any) {
      failed += 1;
      results.push({ id: item.id, ok: false, message: String(e?.message ?? e) });
    }
  }

  return { committed, skipped, failed, results };
}

export interface MergedExpenseResult {
  expenseCode: string;
  expenseId: number;
  itemCount: number;
  totalCents: number;
  currency: string;
  committedIds: number[];
}

export function commitIntakeMergedExpense(
  store: Store,
  ids: number[],
  opts: { title?: string; applicant?: string; forceDuplicate?: boolean } = {},
): MergedExpenseResult {
  ensureIntakeSchema(store);
  const uniqueIds = [...new Set(ids.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0))];
  if (!uniqueIds.length) throw new Error('请至少勾选一条待入账单据');

  const items: IntakeQueueItem[] = [];
  for (const id of uniqueIds) {
    const it = getIntakeItem(store, id);
    if (!it) throw new Error(`找不到单据记录 #${id}`);
    if (it.status === 'committed') throw new Error(`单据「${it.fileName}」已入账，请勿重复合并`);
    if (it.amountCents <= 0) throw new Error(`单据「${it.fileName}」金额必须大于 0 才能合并报销`);
    if (!opts.forceDuplicate && it.duplicateWarning) {
      throw new Error(`单据「${it.fileName}」存在重复风险：${it.duplicateWarning}`);
    }
    items.push(it);
  }

  const currencies = new Set(items.map((it) => it.currency || 'CNY'));
  if (currencies.size > 1) {
    throw new Error(`多票合并报销要求币种一致（当前包含 ${[...currencies].join(' / ')}），请按币种分开提交`);
  }
  const currency = items[0].currency || 'CNY';

  const cats = items.map(inferExpenseCategory);
  const category: ExpenseCategory = cats.includes('travel') ? 'travel' : cats[0];
  const claimDate = items.map((it) => it.docDate).find((d) => isYmd(d)) || ymd();
  const title = clean(opts.title, 140) || `批量单据合并报销（${items.length} 笔）`;
  const applicant = clean(opts.applicant, 80) || '单据队列导入';

  const exp = saveExpense(store, {
    applicant,
    title,
    category,
    currency,
    status: 'draft',
    claimDate,
    note: `由单据智能队列合并 ${items.length} 份凭证生成`,
    items: items.map((it) => {
      const cat = inferExpenseCategory(it);
      return {
        itemDate: it.docDate && isYmd(it.docDate) ? it.docDate : claimDate,
        feeType: cat === 'travel' ? '差旅' : cat === 'logistics' ? '物流' : cat === 'vehicle' ? '车费' : '费用',
        description: `${it.party ? `${it.party} · ` : ''}${it.fileName}`.slice(0, 200),
        amountCents: it.amountCents,
        invoiceNo: opts.forceDuplicate ? '' : it.docNo,
        fileId: it.fileId,
        note: opts.forceDuplicate && it.docNo ? `重复核对发票号: ${it.docNo}` : '',
      };
    }),
  });

  const now = Date.now();
  const committedResult = `已合并生成报销草稿 ${exp.code}`;
  for (const it of items) {
    store.run(
      "UPDATE intake_queue SET status = 'committed', target_ledger = 'expense_claim', target_id = ?, committed_result = ?, error_message = '', updated_at = ? WHERE id = ?",
      [String(exp.id), committedResult, now, it.id],
    );
  }

  return {
    expenseCode: exp.code,
    expenseId: exp.id,
    itemCount: items.length,
    totalCents: exp.totalCents,
    currency: exp.currency,
    committedIds: items.map((it) => it.id),
  };
}
