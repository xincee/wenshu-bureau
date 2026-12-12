import type { Material } from './lattice';
import { verifyCitations, type Citation } from './lattice-evidence';

export interface Passage extends Citation {
  id: string;
}

// A passage is always a verbatim slice. Do not split on commas, decimal points or line wraps.
export function indexPassages(sources: Material[]): Passage[] | null {
  const passages: Passage[] = [];
  for (const source of sources) {
    if (source.layer === '问题') continue;
    if (source.truncated || !/^S[1-9]\d*$/.test(source.id)) return null;
    const body = source.text.replace(/^\[(便签|文字|知识卡|文件卡)\]\s*/u, '');
    const sentences = body.split(/(?<=[。！？!?])/u).map((s) => s.trim()).filter(Boolean);
    if (!sentences.length || sentences.length > 24) return null;
    for (const [i, quote] of sentences.entries()) {
      if (quote.length > 300 || quote.replace(/\s/g, '').length < 4) return null;
      passages.push({ id: source.id + '.' + (i + 1), ref: source.id, quote });
    }
  }
  return passages.length ? passages : null;
}

export function resolvePassage(ref: unknown, quote: unknown, passages: Passage[], sources: Material[]):
  { citations: Citation[]; invalid: number } {
  const invalid = { citations: [] as Citation[], invalid: 1 };
  if (typeof ref !== 'string' || ref.length > 64) return invalid;
  const ids = ref.split(/[,，、]/).map((s) => s.trim());
  if (ids.length > 1) {
    // Preserve exact matches for review, but don't accept a multi-ID reply as a single citation.
    if (ids.length > 3 || quote || new Set(ids).size !== ids.length) return invalid;
    const citations = ids.flatMap((id) => resolvePassage(id, undefined, passages, sources).citations);
    return citations.length === ids.length ? { citations, invalid: 1 } : invalid;
  }
  const passage = passages.find((p) => p.id === ref.trim());
  if (!passage || (quote !== undefined && quote !== '' && quote !== passage.quote)) return invalid;
  return verifyCitations(passage.ref, passage.quote, sources);
}
