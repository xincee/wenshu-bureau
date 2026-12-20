import type { Material } from './lattice';
import { citationStart, unsafeBoundary, verifyCitations, type Citation } from './lattice-evidence';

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
    let cursor=source.text.length-body.length;
    for (const [i, quote] of sentences.entries()) {
      if (quote.length > 300 || quote.replace(/\s/g, '').length < 4) return null;
      const start=source.text.indexOf(quote,cursor);
      if(start<0) return null;
      cursor=start+quote.length;
      passages.push({ start, id: source.id + '.' + (i + 1), ref: source.id, quote });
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
  const source=sources.find(s=>s.id===passage.ref);
  if(!source) return invalid;
  const start=citationStart(source.text,passage);
  if(start===undefined || unsafeBoundary(source.text,start,passage.quote)) return invalid;
  const result=verifyCitations(passage.ref,passage.quote,sources);
  for(const c of result.citations){
    if(c.quote===passage.quote && source.text.indexOf(c.quote)!==source.text.lastIndexOf(c.quote)) c.start=start;
  }
  return result;
}

// The same words may be nested in a longer sentence or repeated on another page.
export function passageAt(passages:Passage[],e:{ref:string;start:number;text:string}){
  if(!e.text || !Number.isSafeInteger(e.start) || e.start<0) return;
  return passages.find(p=>p.ref===e.ref && p.start!==undefined && e.start>=p.start &&
    p.quote.startsWith(e.text,e.start-p.start))?.id;
}
