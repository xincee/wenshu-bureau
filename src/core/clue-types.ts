import { cleanEntries, type Entry } from './clue-table';
import type { ReadingCoverage } from './clue-reading';

export const CLUE_DOC_TYPES = ['报价单', '合同', '邮件', '质检报告', '发票', '聊天记录', '会议纪要', '图片证照', '表格数据', '其它'] as const;
export const CLUE_KINDS = ['价格', '交期', '质量', '条款', '资质', '风险', '承诺', '数字', '其它'] as const;
export const CLUE_ROLES = ['option', 'evidence', 'premise', 'hypothesis', 'case'] as const;
export const DECISION_DIMENSIONS = ['goal', 'options', 'constraints', 'tradeoffs', 'risks', 'sensitivity'] as const;
export type ClueDocType = typeof CLUE_DOC_TYPES[number];
export type ClueKind = typeof CLUE_KINDS[number];
export type ClueRole = typeof CLUE_ROLES[number];
export type ClueStatus = 'suggested' | 'confirmed' | 'todo' | 'rejected';
export type DecisionDimension = typeof DECISION_DIMENSIONS[number];

export interface ClueBatch {
  id: number;
  cards: { itemId: string; x: number; y: number; fresh: boolean; extract: ClueExtract }[];
  edges: import('./projects').BoardEdge[];
  revisions?: {
    before: import('./projects').BoardEdge;
    after: import('./projects').BoardEdge | null;
    fingerprints: [string, string];
  }[];
}

export interface ClueJobState {
  status: 'idle' | 'running' | 'done' | 'cancelled';
  total: number;
  completed: number;
  phase?: 'reading' | 'linking';
  failures: { itemId: string; name: string; reason: string }[];
  batch?: ClueBatch;
}

export interface ClueQuote {
  fileId: number;
  itemId: string;
  snippet: string;
  line: number;
  page?: number;
  table?: string;
  columnLabel?: string;
}

export interface ClueFact extends ClueQuote {
  kind: ClueKind;
  entities: string[];
}

export interface ClueMeasure {
  metric: string;
  value: number;
  unit: string;
  quote: ClueQuote;
}

export interface ClueExtract {
  fileId: number;
  fingerprint: string;
  docType: ClueDocType;
  role: ClueRole;
  confidence: number;
  summary: string;
  date?: string;
  dateQuote?: ClueQuote;
  parties: string[];
  clues: ClueFact[];
  analysis: { kind: 'interpretation' | 'risk' | 'followup'; text: string; quotes: ClueQuote[] }[];
  decision: { dimension: DecisionDimension; basis: 'stated' | 'inferred' | 'missing'; text: string; quotes: ClueQuote[] }[];
  decisionQuestion: string;
  measurements: ClueMeasure[];
  coverage?: ReadingCoverage;
  entries?: Entry[];
  tableLimited?: boolean;
}

export function clueFingerprint(file: Pick<import('./store').FileRow, 'size' | 'mtime' | 'hashPartial'>): string {
  return `${file.mtime}:${file.size}:${file.hashPartial ?? ''}`;
}

export interface InquiryRecord { rowId: string; field: import('./clue-table').Field; question: string; at: number }
export interface ClueSettings {
  inquiries?: InquiryRecord[];
  cloudHost: string;
  fullTextHost?: string;
  autoConfirm: boolean;
  autoNew: boolean;
  autoNotes: boolean;
  groups: boolean;
  folders: string[];
  decisionQuestion: string;
}

export function clueSettings(raw: unknown): ClueSettings {
  const o = object(raw);
  return {
    ...(Array.isArray(o?.inquiries) ? { inquiries: o.inquiries.slice(-500).flatMap((value): InquiryRecord[] => {
      const r = object(value); const rowId = text(r?.rowId, 500), question = text(r?.question, 300);
      return rowId && question && ['price','freight','delivery','payment','warranty'].includes(String(r?.field)) && typeof r?.at === 'number'
        ? [{rowId, field: r.field as InquiryRecord['field'], question, at:r.at}] : [];
    }) } : {}),
    cloudHost: text(o?.cloudHost, 250),
    ...(o?.fullTextHost && o.fullTextHost === o.cloudHost ? {fullTextHost: text(o.fullTextHost,250)} : {}),
    autoConfirm: o?.autoConfirm === true,
    autoNew: o?.autoNew === true,
    autoNotes: o?.autoNotes !== false,
    groups: o?.groups !== false,
    folders: strings(o?.folders, 100, 2048),
    decisionQuestion: text(o?.decisionQuestion, 600),
  };
}

export function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function strings(value: unknown, limit: number, max: number): string[] {
  return Array.isArray(value) ? [...new Set(value.slice(0, limit * 3).map((x) => text(x, max)).filter(Boolean))].slice(0, limit) : [];
}

export function member<T extends string>(domain: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && domain.includes(value as T);
}

export function confidence(value: unknown): number | undefined {
  return typeof value === 'number' && value >= 0 && value <= 1 ? value : undefined;
}

export function cleanClueQuote(raw: unknown): ClueQuote | null {
  const q = object(raw);
  const snippet = text(q?.snippet, 600);
  const itemId = text(q?.itemId, 40);
  const { fileId, line, page } = q ?? {};
  if (!snippet || !itemId || typeof fileId !== 'number' || !Number.isSafeInteger(fileId) || fileId < 1 ||
      typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1) return null;
  const table = text(q?.table, 100);
  return { fileId, itemId, snippet, line, ...(typeof page === 'number' && Number.isSafeInteger(page) && page > 0 ? { page } : {}),
    ...(table ? { table, ...(text(q?.columnLabel,80) ? {columnLabel:text(q?.columnLabel,80)} : {}) } : {}) };
}

export function cleanClueFact(raw: unknown): ClueFact | null {
  const q = cleanClueQuote(raw);
  const o = object(raw);
  return q && member(CLUE_KINDS, o?.kind) ? { ...q, kind: o.kind, entities: strings(o.entities, 12, 80) } : null;
}

function cleanCoverage(value: unknown): ReadingCoverage | undefined {
  const c = object(value);
  if (!c || !Number.isSafeInteger(c.blocks) || !Number.isSafeInteger(c.read) || Number(c.read) <= 0 || Number(c.blocks) < Number(c.read)) return;
  return {blocks: Number(c.blocks), read: Number(c.read), limited: c.limited === true,
    ranges: (Array.isArray(c.ranges) ? c.ranges : []).slice(0,500).flatMap((v) => {
      const r = object(v);
      return r && Number.isSafeInteger(r.start) && Number.isSafeInteger(r.end) && Number(r.start)>0 && Number(r.end)>=Number(r.start)
        ? [{start:Number(r.start),end:Number(r.end)}] : [];
    }), unavailablePages: (Array.isArray(c.unavailablePages) ? c.unavailablePages : []).filter((n) => Number.isSafeInteger(n) && n > 0).slice(0,200)};
}

export function cleanClueExtract(raw: unknown): ClueExtract | undefined {
  const o = object(raw);
  if (!o || !member(CLUE_DOC_TYPES, o.docType) || !member(CLUE_ROLES, o.role)) return;
  const rating = confidence(o.confidence);
  const { fileId } = o;
  const fingerprint = text(o.fingerprint, 128);
  if (typeof fileId !== 'number' || !Number.isSafeInteger(fileId) || fileId < 1 || rating === undefined || !fingerprint) return;
  const clues = (Array.isArray(o.clues) ? o.clues.slice(0, 20) : []).flatMap((raw) => {
    const fact = cleanClueFact(raw);
    return fact?.fileId === fileId ? [fact] : [];
  });
  if (!clues.length) return;
  const date = text(o.date, 10);
  const dateQuote = cleanClueQuote(o.dateQuote);
  const kinds = ['interpretation', 'risk', 'followup'] as const;
  const analysis = (Array.isArray(o.analysis) ? o.analysis.slice(0, 8) : []).flatMap((value) => {
    const point = object(value);
    const detail = text(point?.text, 300);
    const quotes = (Array.isArray(point?.quotes) ? point.quotes.slice(0, 3) : [])
      .map(cleanClueQuote).filter((q): q is ClueQuote => q?.fileId === fileId);
    return member(kinds, point?.kind) && detail && quotes.length ? [{ kind: point.kind, text: detail, quotes }] : [];
  });
  const seenDimensions = new Set<DecisionDimension>();
  const decision = (Array.isArray(o.decision) ? o.decision.slice(0, 12) : []).flatMap<ClueExtract['decision'][number]>((value) => {
    const row = object(value);
    const detail = text(row?.text, 300);
    if (!detail || !member(DECISION_DIMENSIONS, row?.dimension) || seenDimensions.has(row.dimension)) return [];
    const quotes = (Array.isArray(row.quotes) ? row.quotes.slice(0, 3) : [])
      .map(cleanClueQuote).filter((q): q is ClueQuote => q?.fileId === fileId);
    const { basis, dimension } = row;
    if (basis !== 'missing' && ((basis !== 'stated' && basis !== 'inferred') || !quotes.length)) return [];
    seenDimensions.add(dimension);
    return [{ dimension, basis, text: detail, quotes }];
  });
  const measurements = (Array.isArray(o.measurements) ? o.measurements.slice(0, 20) : []).flatMap((value) => {
    const m = object(value);
    const quote = cleanClueQuote(m?.quote);
    const metric = text(m?.metric, 40), unit = text(m?.unit, 24);
    return quote?.fileId === fileId && metric && unit && typeof m?.value === 'number' && Number.isFinite(m.value)
      ? [{ quote, metric, unit, value: m.value }] : [];
  });
  return {
    fileId, fingerprint, docType: o.docType, role: o.role, confidence: rating,
    summary: text(o.summary, 150) || clues[0].snippet,
    ...(dateQuote?.fileId === fileId && /^\d{4}-\d{2}-\d{2}$/.test(date) ? { date, dateQuote } : {}),
    ...(object(o.coverage) ? {coverage: cleanCoverage(o.coverage)} : {}),
    ...(Array.isArray(o.entries) ? {entries: cleanEntries(o.entries, fileId), tableLimited:o.tableLimited === true} : {}),
    parties: strings(o.parties, 15, 80), clues, analysis, decision, decisionQuestion: text(o.decisionQuestion, 600), measurements,
  };
}

// Policy ceiling for the existing 0.85 auto-confirm gate, not a probability estimate.
export function needsClueReview(extract:ClueExtract) {
  const c=extract.coverage;
  return !c || c.limited || c.read<c.blocks || c.unavailablePages.length>0 ||
    !!extract.tableLimited || extract.decision.some(d=>d.basis==='missing');
}
export function boundedConfidence(rating:number,extracts:ClueExtract[]) {
  return extracts.some(needsClueReview)?Math.min(rating,0.7):rating;
}
