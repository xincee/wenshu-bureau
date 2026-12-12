import { parseJsonReply, type ChatMessage, type JsonReplySchema } from './ai';
import { readingPlan, quoteAt, type ReadingLine, type ClueText } from './clue-reading';
import { extractEntries } from './clue-table';
export type { ClueText } from './clue-reading';
import { findQuote, queryTerms, squash, type TextIndex } from './kbsearch';
import { RELATION_TYPES, type BoardEdge, type BoardItem } from './projects';
import {
  boundedConfidence, CLUE_DOC_TYPES, CLUE_KINDS, CLUE_ROLES, cleanClueExtract, clueFingerprint, confidence, member, object, strings, text,
  type ClueExtract, type ClueFact, type ClueMeasure, type ClueQuote,
} from './clue-types';
import { CONNECT_CLUES, connectSchema, EXTRACT_CLUES, extractSchema } from './clue-prompts';
import { compareClauses, findClauseLink, type ClauseComparison } from './clause-comparison';
import type { FileRow } from './store';

export const CLUE_TEXT_BUDGET = 5500;
export type ClueChatFn = (messages: ChatMessage[], schema: JsonReplySchema) => Promise<string>;

function numberedQuotes(lines: string[]): Record<string, string> {
  return Object.fromEntries(lines.map((line, index) => [`L${index + 1}`, line]));
}

function resolveQuote(source: Record<string, string>, value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const id = value.trim();
  return /^L\d+$/i.test(id) ? source[id.toUpperCase()] : value;
}

export function findClueSource(input: ClueText, itemId: string, fileId: number, raw: unknown): ClueQuote | null {
  const quote = typeof raw === 'string' ? raw.trim() : '';
  if (!quote || quote.length > 600) return null;
  const found = findQuote(input.text, quote);
  if (!found) return null;
  const literal = input.text.indexOf(quote);
  const line = literal < 0 ? found.line : input.text.slice(0, literal).split('\n').length;
  const snippet = literal < 0 ? found.exact : quote.replace(/\s*\n\s*/g, ' ');
  return quoteAt(input, itemId, fileId, snippet, line);
}

function namesInText(value: unknown, words: string) {
  const contents = squash(words);
  return strings(value, 15, 80).filter((name) => squash(name).length >= 2 && contents.includes(squash(name)));
}

function dateInQuote(date: string, quote: string): boolean {
  const hits = quote.matchAll(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/g);
  return [...hits].some(([, year, month, day]) => {
    const normalized = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    const time = new Date(`${normalized}T00:00:00Z`);
    return normalized === date && Number.isFinite(time.valueOf()) && time.toISOString().startsWith(normalized);
  });
}

function measureInQuote(value: number, unit: string, quote: string): boolean {
  const source = quote.normalize('NFKC');
  const normUnit = unit.normalize('NFKC').trim().toLowerCase();
  for (const match of source.matchAll(/-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g)) {
    if (Number(match[0].replaceAll(',', '')) !== value) continue;
    const suffix = source.slice(match.index + match[0].length).trimStart().toLowerCase();
    const prefix = source.slice(0, match.index).trimEnd().toLowerCase();
    if (suffix.startsWith(normUnit) && (!/^[a-z]+$/.test(normUnit) || !/[a-z]/.test(suffix[normUnit.length] ?? ''))) return true;
    if (/^[¥$€£]$/.test(normUnit) && prefix.endsWith(normUnit)) return true;
  }
  return false;
}

export async function analyzeClueFile(
  itemId: string, file: FileRow, input: ClueText, chat: ClueChatFn, budget = CLUE_TEXT_BUDGET, decisionQuestion = '', fullText = true,
): Promise<ClueExtract> {
  const { selected, coverage } = readingPlan(input, budget, decisionQuestion, queryTerms(decisionQuestion || '单价 交付 日期 质保 付款 运费'), fullText);
  if (!selected.length) throw new Error('no-text');
  const parts: ClueExtract[] = [];
  for (const {lines} of selected) {
    const extract = await analyzePass(itemId, file, input, chat, lines, decisionQuestion);
    if (extract) parts.push(extract);
  }
  if (!parts.length) throw new Error('no-citations');
  const combined = parts[0];
  const {entries, truncated} = extractEntries(input, file.name, itemId, file.id);
  const decision = combined.decision.map((d) => ({...d}));
  for (const part of parts.slice(1)) {
    for (const d of part.decision) {
      const i = decision.findIndex((old) => old.dimension === d.dimension);
      if (i < 0) decision.push(d);
      else if (decision[i].basis === 'missing' && d.basis !== 'missing') decision[i] = d;
      else if (d.basis !== 'missing' && decision[i].text !== d.text && decision[i].quotes.length < 3) {
        decision[i] = {...decision[i], text: [decision[i].text,d.text].join(' / '),
          basis: d.basis === 'inferred' ? 'inferred' : decision[i].basis, quotes:[...decision[i].quotes,...d.quotes]};
      }
    }
  }
  const result=cleanClueExtract({...combined, clues:parts.flatMap((p) => p.clues), analysis:parts.flatMap((p) => p.analysis),
    measurements:parts.flatMap((p) => p.measurements), parties:[...new Set(parts.flatMap((p) => p.parties))],
    decision, coverage, entries, tableLimited: truncated})!;
  return {...result,confidence:boundedConfidence(result.confidence,[result])};
}

async function analyzePass(itemId: string, file: FileRow, input: ClueText, chat: ClueChatFn,
  lines: ReadingLine[], decisionQuestion: string): Promise<ClueExtract | undefined> {
  const sources = numberedQuotes(lines.map((line) => line.value));
  const output = parseJsonReply(await chat([
    { role: 'system', content: EXTRACT_CLUES },
    { role: 'user', content: JSON.stringify({ name: file.name, types: CLUE_DOC_TYPES, kinds: CLUE_KINDS, decisionQuestion,
      text: Object.entries(sources).map(([id, line]) => `${id} | ${line}`).join('\n') }) },
  ], extractSchema(Object.keys(sources))));
  const raw = object(output);
  if (!raw) throw new Error('no-result');
  const cite = (ref: unknown) => {
    if (typeof ref !== 'string') return null;
    const id = ref.trim().toUpperCase();
    const numbered = /^L[1-9]\d*$/.test(id);
    const snippet = numbered ? sources[id] : ref.trim();
    if (!snippet) return null;
    const matches = numbered ? [lines[Number(id.slice(1))-1]] : lines.filter((line) => line.value.includes(snippet));
    if (matches.length !== 1 || !matches[0]) return null;
    return quoteAt(input,itemId,file.id,snippet,matches[0].line);
  };
  const seen = new Set<string>();
  const clues: ClueFact[] = [];
  for (const value of Array.isArray(raw.clues) ? raw.clues.slice(0, 20) : []) {
    const c = object(value);
    const quote = cite(c?.text);
    if (!quote || !member(CLUE_KINDS, c?.kind) || seen.has(quote.snippet)) continue;
    seen.add(quote.snippet);
    clues.push({ ...quote, kind: c.kind, entities: namesInText(c.entities, input.text) });
  }
  if (!clues.length) return;
  const date = text(raw.date, 10);
  const dateQuote = cite(raw.dateQuote);
  const withQuotes = (value: unknown, limit: number) => (Array.isArray(value) ? value.slice(0, limit) : []).flatMap((entry) => {
    const point = object(entry);
    if (!point) return [];
    const quotes = Array.isArray(point.quotes) ? point.quotes.slice(0, 3).flatMap((quote) => cite(quote) ?? []) : [];
    return [{ ...point, quotes }];
  });
  const measurements: ClueMeasure[] = [];
  for (const value of Array.isArray(raw.measurements) ? raw.measurements.slice(0, 20) : []) {
    const m = object(value);
    const quote = cite(m?.quote);
    const metric = text(m?.metric, 40), unit = text(m?.unit, 24);
    if (quote && metric && unit && typeof m?.value === 'number' && Number.isFinite(m.value) && measureInQuote(m.value, unit, quote.snippet)) {
      measurements.push({ metric, unit, value: m.value, quote });
    }
  }
  return cleanClueExtract({
    fileId: file.id, fingerprint: clueFingerprint(file),
    docType: member(CLUE_DOC_TYPES, raw.docType) ? raw.docType : '其它',
    role: member(CLUE_ROLES, raw.role) && raw.role !== 'case' ? raw.role : 'evidence',
    confidence: confidence(raw.confidence) ?? 0,
    summary: cite(raw.summary)?.snippet ?? clues[0].snippet,
    ...(dateQuote && dateInQuote(date, dateQuote.snippet) ? { date, dateQuote } : {}),
    parties: namesInText(raw.parties, input.text), clues, analysis: withQuotes(raw.analysis, 8),
    decision: withQuotes(raw.decision, 12), decisionQuestion, measurements,
  })!;
}

export interface ClueCardInput {
  item: BoardItem;
  file: FileRow;
  source: ClueText;
  extract: ClueExtract;
}

type ClauseRow = Extract<ClauseComparison, { kind: 'conflict' | 'difference' }>;
const documentFor = (card: ClueCardInput) => ({ name: card.file.name, text: card.source.text });

function clauseEdge(from: ClueCardInput, to: ClueCardInput, q1: ClueQuote, q2: ClueQuote, comparison: ClauseRow): BoardEdge {
  return {
    id: '', from: from.item.id, to: to.item.id, label: comparison.label, arrow: 'none', color: '', kind: 'relation',
    meta: { status: 'suggested', suggested: true, relationType: comparison.kind === 'conflict' ? '矛盾冲突' : '对比差异',
      summary: comparison.summary, quotes: [q1, q2] },
  };
}

function sourcedClauseLink(from: ClueCardInput, to: ClueCardInput) {
  const link = findClauseLink(documentFor(from), documentFor(to));
  if (!link) return;
  const q1 = findClueSource(from.source, from.item.id, from.file.id, link.from);
  const q2 = findClueSource(to.source, to.item.id, to.file.id, link.to);
  if (q1 && q2) return { link, edge: clauseEdge(from, to, q1, q2, link.comparison) };
}

export function recheckClueConflict(edge: BoardEdge, from: ClueCardInput, to: ClueCardInput): BoardEdge | null {
  const reviewed = sourcedClauseLink(from, to);
  if (reviewed) return reviewed.edge;
  const [a, b] = edge.meta?.quotes ?? [];
  if (!a || !b || a.itemId !== from.item.id || b.itemId !== to.item.id) return null;
  const fromQuote = findClueSource(from.source, from.item.id, from.file.id, a.snippet);
  const toQuote = findClueSource(to.source, to.item.id, to.file.id, b.snippet);
  if (!fromQuote || !toQuote) return null;
  const comparison = compareClauses(documentFor(from), documentFor(to), fromQuote.snippet, toQuote.snippet);
  return comparison.kind === 'difference' || comparison.kind === 'conflict'
    ? clauseEdge(from, to, fromQuote, toQuote, comparison) : null;
}

const samePair = (edge: BoardEdge, a: string, b: string) =>
  (edge.from === a && edge.to === b) || (edge.from === b && edge.to === a);

export function eligibleClueEdge(edges: BoardEdge[], edge: BoardEdge): boolean {
  return !edges.some((e) => samePair(e, edge.from, edge.to) && e.kind === 'relation' &&
    (e.meta?.status !== 'rejected' || e.meta.relationType === edge.meta?.relationType));
}

export async function suggestClueConnections(
  anchor: ClueCardInput, cards: ClueCardInput[], edges: BoardEdge[], chat: ClueChatFn,
  search?: Pick<TextIndex, 'search'>, budget = CLUE_TEXT_BUDGET,
): Promise<BoardEdge[]> {
  const tokens = (record: ClueCardInput) => new Set([
    ...record.extract.parties, ...record.extract.clues.flatMap((c) => c.entities),
    ...queryTerms(record.extract.clues.map((c) => c.snippet).join('\n')).slice(0, 30),
    ...record.extract.clues.flatMap((c) => c.snippet.match(/\d{2,}(?:\.\d+)?/g) ?? []),
    ...(record.extract.date ? [record.extract.date] : []),
  ].map(squash).filter((token) => token.length > 1));
  const a = tokens(anchor);
  const indexed = new Set([...a].slice(0, 10).flatMap((term) => search?.search(term) ?? []));
  const ranked = cards.filter((c) => c.file.id !== anchor.file.id &&
    !edges.some((e) => samePair(e, anchor.item.id, c.item.id) && e.kind === 'relation' && e.meta?.status !== 'rejected'))
    .map((card) => ({
      card,
      score: [...tokens(card)].filter((t) => a.has(t)).length * 3 + Number(indexed.has(card.file.id)) +
        Number(card.extract.clues.some((c) => c.kind !== '其它' && anchor.extract.clues.some((k) => k.kind === c.kind))),
    }))
    .filter((entry) => entry.score > 0)
    .sort((x, y) => y.score - x.score || x.card.item.id.localeCompare(y.card.item.id)).slice(0, 8).map((entry) => entry.card);
  if (!ranked.length) return [];
  const found: BoardEdge[] = [];
  const fallbacks = ranked.map((card) => sourcedClauseLink(anchor, card));
  const candidates = ranked.filter((_card, index) => {
    const fallback = fallbacks[index];
    if (fallback?.link.comparison.kind !== 'conflict') return true;
    if (eligibleClueEdge([...edges, ...found], fallback.edge)) found.push(fallback.edge);
    return false;
  });
  if (!candidates.length) return found;
  const quoteLimit = budget < 2500 ? 2 : 5;
  const quoteLength = Math.max(20, Math.min(120, Math.floor(budget / ((candidates.length + 1) * quoteLimit)) - 10));
  const context = (card: ClueCardInput, id: string) => ({
    id, name: card.file.name, role: card.extract.role, parties: card.extract.parties,
    quotes: numberedQuotes(card.extract.clues.slice(0, quoteLimit).map((c) => c.snippet.slice(0, quoteLength))),
  });
  const anchorContext = context(anchor, 'anchor');
  const candidateContexts = candidates.map((card, index) => context(card, `C${index + 1}`));
  const output = object(parseJsonReply(await chat([
    { role: 'system', content: CONNECT_CLUES },
    { role: 'user', content: JSON.stringify({ relationTypes: RELATION_TYPES, anchor: anchorContext, candidates: candidateContexts }) },
  ], connectSchema(candidateContexts.map((entry) => entry.id)))));
  for (const value of Array.isArray(output?.relations) ? output.relations.slice(0, 8) : []) {
    const r = object(value);
    const targetIndex = candidates.findIndex((c, index) => candidateContexts[index].id === r?.toId || c.item.id === r?.toId);
    const to = candidates[targetIndex];
    const rating = confidence(r?.confidence);
    if (!to || !r || !member(RELATION_TYPES, r.relationType) || rating === undefined) continue;
    const targetContext = candidateContexts[targetIndex];
    const q1 = findClueSource(anchor.source, anchor.item.id, anchor.file.id, resolveQuote(anchorContext.quotes, r.fromQuote));
    const q2 = findClueSource(to.source, to.item.id, to.file.id, resolveQuote(targetContext.quotes, r.toQuote));
    if (!q1 || !q2) continue;
    const exactGiven = (quotes: Record<string, string>, quote: ClueQuote) =>
      Object.values(quotes).some((snippet) => squash(snippet).includes(squash(quote.snippet)));
    if (!exactGiven(anchorContext.quotes, q1) || !exactGiven(targetContext.quotes, q2)) continue;
    if (r.relationType === '矛盾冲突' || r.relationType === '对比差异') {
      const comparison = compareClauses(documentFor(anchor), documentFor(to), q1.snippet, q2.snippet);
      const assessed = comparison.kind === 'conflict' || comparison.kind === 'difference'
        ? clauseEdge(anchor, to, q1, q2, comparison)
        : r.relationType === '矛盾冲突' ? fallbacks[ranked.indexOf(to)]?.edge : undefined;
      if (assessed) {
        if (eligibleClueEdge([...edges, ...found], assessed)) found.push(assessed);
        continue;
      }
      if (r.relationType === '矛盾冲突' || comparison.kind === 'compatible') continue;
    }
    const reversed = anchor.extract.role === 'option' && to.extract.role !== 'option';
    const polarity = (anchor.extract.role === 'option') !== (to.extract.role === 'option') &&
      (r.polarity === 'supports' || r.polarity === 'against') ? r.polarity : undefined;
    const edge: BoardEdge = {
      id: '', from: reversed ? to.item.id : anchor.item.id, to: reversed ? anchor.item.id : to.item.id,
      label: [...(text(r.label, 40) || r.relationType)].slice(0, 10).join(''),
      arrow: polarity ? 'end' : 'none', color: '', kind: 'relation',
      meta: { status: 'suggested', suggested: true, relationType: r.relationType, confidence: boundedConfidence(rating,[anchor.extract,to.extract]), polarity,
        quotes: reversed ? [q2, q1] : [q1, q2] },
    };
    if (eligibleClueEdge([...edges, ...found], edge)) found.push(edge);
  }
  const comparable = fallbacks.find((fallback) => fallback?.link.comparison.kind === 'difference'
    && eligibleClueEdge([...edges, ...found], fallback.edge));
  if (comparable) found.push(comparable.edge);
  return found;
}
