import type { ClueQuote } from './clue-types';

export interface ClueText {
  text: string;
  pageStarts?: number[];
  tables?: string[];
  limited?: boolean;
  totalPages?: number;
}

export interface ReadingLine {
  value: string;
  line: number;
}
export interface ReadingRange {
  start: number;
  end: number;
}
export interface ReadingCoverage {
  blocks: number;
  read: number;
  ranges: ReadingRange[];
  unavailablePages: number[];
  limited: boolean;
}

export function quoteAt(
  input: ClueText,
  itemId: string,
  fileId: number,
  snippet: string,
  line: number
): ClueQuote {
  const starts = input.pageStarts ?? [];
  let page = starts.length - 1;
  while (page >= 0 && (starts[page] <= 0 || starts[page] > line)) page--;
  return {
    fileId,
    itemId,
    snippet,
    line: page < 0 ? line : line - starts[page] + 1,
    ...(page < 0 ? {} : { page: page + 1 }),
    ...(input.tables?.[line - 1] ? { table: input.tables[line - 1] } : {}),
  };
}

export function readingPlan(input: ClueText, budget: number, question: string, terms: string[], fullText = true) {
  const limit = Math.max(240, Math.min(5500, Math.floor(budget)));
  const chunks: ReadingLine[][] = [];
  let current: ReadingLine[] = [],
    size = 0;
  for (const [index, raw] of input.text.split('\n').entries()) {
    for (const value of raw.trim().match(/.{1,240}/gu) ?? []) {
      if (size && size + value.length + 1 > limit) {
        chunks.push(current);
        current = [];
        size = 0;
      }
      current.push({ value, line: index + 1 });
      size += value.length + 1;
    }
  }
  if (current.length) chunks.push(current);
  const ranked = chunks
    .map((lines, index) => {
      const words = lines
        .map((l) => l.value)
        .join(' ')
        .toLowerCase();
      return { lines, index, score: terms.filter((term) => words.includes(term)).length };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const selected = question.trim() && fullText ? ranked : ranked.slice(0, 1);
  const unavailablePages = (input.pageStarts ?? []).flatMap((start, i) => (start === 0 ? [i + 1] : []));
  const coverage: ReadingCoverage = {
    blocks: chunks.length,
    read: selected.length,
    ranges: selected
      .map(({ lines }) => ({ start: lines[0].line, end: lines[lines.length - 1].line }))
      .sort((a, b) => a.start - b.start),
    unavailablePages,
    limited:
      !!input.limited || input.text.length >= 60000 || (input.totalPages ?? 0) > (input.pageStarts?.length ?? 0),
  };
  return { selected, coverage };
}
