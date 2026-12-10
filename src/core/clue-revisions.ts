import type { ClueExtract, ClueQuote } from './clue-types';
import { extractEntries, fields, type Entry } from './clue-table';
import type { Decision } from './decision';
import type { BoardEdge, BoardItem } from './projects';

function excerptKey(q: ClueQuote) {
  return q.snippet.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

function cells(table: string) {
  const a = /^(.*)!([A-Z]+)(\d+)(?::([A-Z]+)\d+)?$/.exec(table);
  if (!a) return;
  const col = (s: string) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
  return { sheet: a[1], row: a[3], start: col(a[2]), end: col(a[4] ?? a[2]) };
}

export function sameSource(a: ClueQuote, b: ClueQuote) {
  if (a.fileId !== b.fileId || a.page !== b.page || a.line !== b.line) return false;
  if (a.table !== b.table) {
    const x = cells(a.table ?? ''),
      y = cells(b.table ?? '');
    if (!x || !y || x.sheet !== y.sheet || x.row !== y.row || x.start > y.end || y.start > x.end) return false;
  }
  return excerptKey(a).includes(excerptKey(b)) || excerptKey(b).includes(excerptKey(a));
}

export type RevisionDocument = Pick<ClueExtract, 'fileId' | 'fingerprint' | 'entries' | 'clues'>;
export function revisionChanges(before: RevisionDocument, after: RevisionDocument) {
  function group(doc: RevisionDocument) {
    const result = new Map<string, ClueQuote[]>();
    const add = (key: string, q: ClueQuote) => {
      const list = result.get(key) ?? [];
      if (!list.some((old) => excerptKey(old) === excerptKey(q))) list.push(q);
      result.set(key, list);
    };
    const entries =
      doc.entries ??
      doc.clues.flatMap((fact) =>
        extractEntries({ text: fact.snippet }, '', fact.itemId, fact.fileId).entries.map((e) => ({
          ...e,
          quote: { ...fact, snippet: e.quote.snippet },
        }))
      );
    for (const entry of entries) {
      const scope = [entry.supplier, entry.model, entry.tier, entry.order].filter(Boolean).join(' · ');
      add([scope, fields[entry.field][0]].filter(Boolean).join(' / '), entry.quote);
    }
    for (const fact of doc.clues) {
      if (!entries.some((e: Entry) => sameSource(e.quote, fact))) add(fact.kind, fact);
    }
    return result;
  }
  const old = group(before),
    next = group(after);
  return [...new Set([...old.keys(), ...next.keys()])].flatMap((key) => {
    const a = old.get(key) ?? [],
      b = next.get(key) ?? [];
    const dropped = a.filter((v) => !b.some((q) => excerptKey(q) === excerptKey(v)));
    const added = b.filter((v) => !a.some((q) => excerptKey(q) === excerptKey(v)));
    return dropped.length || added.length ? [{ key, before: dropped, after: added }] : [];
  });
}

export function revisionImpact(
  changed: ClueQuote[],
  items: BoardItem[],
  edges: BoardEdge[],
  decision?: Decision | null
) {
  const matches = (q?: ClueQuote) => !!q && changed.some((old) => sameSource(old, q));
  const notes = items.filter((i) => matches(i.meta?.clueFact));
  const links = edges.filter((e) => e.meta?.quotes?.some(matches));
  const ids = new Set(links.map((e) => e.id));
  for (const item of items) {
    if (links.some((e) => e.meta?.cardId === item.id) && !notes.includes(item)) notes.push(item);
  }
  const scores = Object.entries(decision?.scores ?? {}).flatMap(([option, row]) =>
    Object.entries(row)
      .filter(([, score]) => score.evidenceEdgeIds.some((id) => ids.has(id)))
      .map(([criterion, score]) => ({
        option,
        criterion: decision?.criteria.find((c) => c.id === criterion)?.name ?? criterion,
        score: score.score,
      }))
  );
  const verdict = !!decision?.verdict?.evidenceEdgeIds.some((id) => ids.has(id));
  return { notes, links, scores, verdict };
}
