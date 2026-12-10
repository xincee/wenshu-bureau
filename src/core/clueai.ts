import { parseJsonReply, pickText } from './ai';
import { buildFileContext, type FileChatFn } from './fileai';
import { findQuote, queryTerms, squash, type TextIndex } from './kbsearch';
import { RELATION_TYPES, type BoardEdge, type BoardItem } from './projects';
import {
  CLUE_DOC_TYPES, CLUE_KINDS, CLUE_ROLES, cleanClueExtract, clueFingerprint, confidence, member, object, strings, text,
  type ClueExtract, type ClueFact, type ClueMeasure, type ClueQuote,
} from './clue-types';
import { CONNECT_CLUES, EXTRACT_CLUES } from './clue-prompts';
import type { FileRow } from './store';

export const CLUE_TEXT_BUDGET = 5500;

export interface ClueText {
  text: string;
  /** One offset per original PDF page in the indexed text. */
  pageStarts?: number[];
  tables?: string[];
}

export function findClueSource(input: ClueText, itemId: string, fileId: number, raw: unknown): ClueQuote | null {
  const quote = typeof raw === 'string' ? raw.trim() : '';
  if (!quote || quote.length > 600) return null;
  const found = findQuote(input.text, quote);
  if (!found) return null;
  const literal = input.text.indexOf(quote);
  const line = literal < 0 ? found.line : input.text.slice(0, literal).split('\n').length;
  const snippet = literal < 0 ? found.exact : quote.replace(/\s*\n\s*/g, ' ');
  const starts = input.pageStarts ?? [];
  let page = starts.length - 1;
  while (page >= 0 && (starts[page] <= 0 || starts[page] > line)) page--;
  return {
    fileId, itemId, snippet, line: page < 0 ? line : line - starts[page] + 1,
    ...(page < 0 ? {} : { page: page + 1 }),
    ...(input.tables?.[line - 1] ? { table: input.tables[line - 1] } : {}),
  };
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
  itemId: string, file: FileRow, input: ClueText, chat: FileChatFn, budget = CLUE_TEXT_BUDGET, decisionQuestion = '',
): Promise<ClueExtract> {
  const picked = pickText(input.text, Math.min(budget, CLUE_TEXT_BUDGET), '报价 价格 数量 规格 交货 交期 有效期 验收 付款 日期 运费 缺陷');
  const ctx = buildFileContext({ path: '', ext: file.ext, size: file.size, textSnippet: picked.text }, { includeImages: false });
  if (!ctx.text) throw new Error('no-text');
  const output = parseJsonReply(await chat([
    { role: 'system', content: EXTRACT_CLUES },
    { role: 'user', content: JSON.stringify({ name: file.name, types: CLUE_DOC_TYPES, kinds: CLUE_KINDS, decisionQuestion, text: ctx.text }) },
  ]));
  const raw = object(output);
  if (!raw) throw new Error('no-result');
  const cite = (quote: unknown) => findClueSource(input, itemId, file.id, quote);
  const seen = new Set<string>();
  const clues: ClueFact[] = [];
  for (const value of Array.isArray(raw.clues) ? raw.clues.slice(0, 20) : []) {
    const c = object(value);
    const quote = cite(c?.text);
    if (!quote || !member(CLUE_KINDS, c?.kind) || seen.has(quote.snippet)) continue;
    seen.add(quote.snippet);
    clues.push({ ...quote, kind: c.kind, entities: namesInText(c.entities, input.text) });
  }
  if (!clues.length) throw new Error('no-citations');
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

const samePair = (edge: BoardEdge, a: string, b: string) =>
  (edge.from === a && edge.to === b) || (edge.from === b && edge.to === a);

export function eligibleClueEdge(edges: BoardEdge[], edge: BoardEdge): boolean {
  return !edges.some((e) => samePair(e, edge.from, edge.to) && e.kind === 'relation' &&
    (e.meta?.status !== 'rejected' || e.meta.relationType === edge.meta?.relationType));
}

export async function suggestClueConnections(
  anchor: ClueCardInput, cards: ClueCardInput[], edges: BoardEdge[], chat: FileChatFn,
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
  const candidates = cards.filter((c) => c.file.id !== anchor.file.id &&
    !edges.some((e) => samePair(e, anchor.item.id, c.item.id) && e.kind === 'relation' && e.meta?.status !== 'rejected'))
    .map((card) => ({
      card,
      score: [...tokens(card)].filter((t) => a.has(t)).length * 3 + Number(indexed.has(card.file.id)) +
        Number(card.extract.clues.some((c) => c.kind !== '其它' && anchor.extract.clues.some((k) => k.kind === c.kind))),
    }))
    .filter((entry) => entry.score > 0)
    .sort((x, y) => y.score - x.score || x.card.item.id.localeCompare(y.card.item.id)).slice(0, 8).map((entry) => entry.card);
  if (!candidates.length) return [];
  const quoteLimit = budget < 2500 ? 2 : 5;
  const quoteLength = Math.max(20, Math.min(120, Math.floor(budget / ((candidates.length + 1) * quoteLimit)) - 10));
  const contexts = (card: ClueCardInput) => ({
    id: card.item.id, name: card.file.name, role: card.extract.role,
    quotes: card.extract.clues.slice(0, quoteLimit).map((c) => c.snippet.slice(0, quoteLength)),
  });
  const output = object(parseJsonReply(await chat([
    { role: 'system', content: CONNECT_CLUES },
    { role: 'user', content: JSON.stringify({ relationTypes: RELATION_TYPES, anchor: contexts(anchor), candidates: candidates.map(contexts) }) },
  ])));
  const found: BoardEdge[] = [];
  for (const value of Array.isArray(output?.relations) ? output.relations.slice(0, 8) : []) {
    const r = object(value);
    const to = candidates.find((c) => c.item.id === r?.toId);
    const rating = confidence(r?.confidence);
    if (!to || !r || !member(RELATION_TYPES, r.relationType) || rating === undefined) continue;
    const q1 = findClueSource(anchor.source, anchor.item.id, anchor.file.id, r.fromQuote);
    const q2 = findClueSource(to.source, to.item.id, to.file.id, r.toQuote);
    if (!q1 || !q2) continue;
    const exactGiven = (card: ClueCardInput, quote: ClueQuote) =>
      contexts(card).quotes.some((snippet) => squash(snippet).includes(squash(quote.snippet)));
    if (!exactGiven(anchor, q1) || !exactGiven(to, q2)) continue;
    const reversed = anchor.extract.role === 'option' && to.extract.role !== 'option';
    const polarity = (anchor.extract.role === 'option') !== (to.extract.role === 'option') &&
      (r.polarity === 'supports' || r.polarity === 'against') ? r.polarity : undefined;
    const edge: BoardEdge = {
      id: '', from: reversed ? to.item.id : anchor.item.id, to: reversed ? anchor.item.id : to.item.id,
      label: [...(text(r.label, 40) || r.relationType)].slice(0, 10).join(''),
      arrow: polarity ? 'end' : 'none', color: '', kind: 'relation',
      meta: { status: 'suggested', suggested: true, relationType: r.relationType, confidence: rating, polarity,
        quotes: reversed ? [q2, q1] : [q1, q2], impact: r.relationType === '矛盾冲突' ? text(r.impact, 300) || undefined : undefined },
    };
    if (eligibleClueEdge([...edges, ...found], edge)) found.push(edge);
  }
  return found;
}
