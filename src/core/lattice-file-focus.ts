import { queryPhrases, queryTerms } from './kbsearch';
import { foldForSearch } from './ocrtext';
import { protect } from './lattice';
import type { BoardCardContext } from './boardai';

// Mask before cutting a window so a boundary cannot expose part of a credential.
export function focusedFile(ctx: BoardCardContext, body: string, local: boolean, query: string | number, preferred?: number, compareAt?: number) {
  if (typeof ctx.fileBody !== 'object' || !body.trim()) return;
  const prefix = ctx.text.slice(0, ctx.fileBody.start);
  const safe = protect(prefix + body.trim().replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n'), local).text;
  const bodyAt = protect(prefix, local).text.length;
  const options: { position: number; snippet: string }[] = [];
  // A masked file can fit even when the original text was clipped. Zero replays this case.
  if (safe.length <= 1200) return { text: safe, position: 0, options };
  if (bodyAt > 440) return;
  const visibleEnd = Math.min(1200, protect(ctx.text, local).text.length);
  let start = 0;
  if (typeof query === 'number') {
    if (!Number.isInteger(query) || query < 1) return;
    start = bodyAt + query - 1;
  } else {
    const terms = queryTerms(query).filter(t => t.length >= 2);
    const phrases = queryPhrases(query);
    const ranked: { start: number; score: number; anchor: number }[] = [];
    // Overlap windows to keep phrases crossing the boundary searchable.
    for (let at = Math.max(560, visibleEnd - 260); at < safe.length; at += 260) {
      const chunk = safe.slice(at, at + 560);
      const folded = foldForSearch(chunk).toLowerCase();
      const from = Math.max(0, visibleEnd - at - 1);
      const matches = terms.map(t => folded.indexOf(t, from)).filter(i => i >= 0);
      if (!matches.length) continue;
      const anchor = at + Math.min(...matches);
      const context = safe.slice(anchor - 35, anchor + 45);
      const score = matches.length + 3 * phrases.filter(p => folded.includes(p)).length +
        Number(/修订|更正|调整后|改为|更新后|最终|作废|撤回|草案/.test(context));
      ranked.push({ start: Math.max(560, anchor - 260), score, anchor });
    }
    // Several overlapping windows often describe the same sentence.
    const chosen: typeof ranked = [];
    for (const hit of ranked.sort((a, b) => b.score - a.score || b.anchor - a.anchor || a.start - b.start)) {
      const lead = safe.slice(Math.max(550, hit.start - 40), hit.start);
      hit.start -= lead.split(/[。！？\n]/u).pop()!.length;
      if (chosen.some(c => Math.abs(c.start - hit.start) < 600)) continue;
      chosen.push(hit);
      if (chosen.length === 4) break;
    }
    if (!chosen.length) return;
    start = chosen[0].start;
    for (const hit of chosen.sort((a, b) => a.start - b.start)) {
      const position = hit.start - bodyAt + 1;
      const snippet = safe.slice(Math.max(hit.start, hit.anchor - 18), Math.min(hit.start + 600, hit.anchor + 42));
      options.push({ position, snippet });
      if (position === preferred) start = hit.start;
    }
  }
  if (start < 550 || start >= safe.length) return;
  const head = safe.slice(0, 550).replace(/([。！？\n])[^。！？\n]{1,80}$/u, '$1').trimEnd();
  if (compareAt !== undefined) {
    const second = bodyAt + compareAt - 1;
    if (!Number.isInteger(compareAt) || second < 550 || second >= safe.length || Math.abs(second - start) < 600 ||
        (typeof query === 'string' && !options.some(o => o.position === compareAt))) return;
    const offsets = [start, second].sort((a, b) => a - b);
    const parts = offsets.map(at => safe.slice(at, at + 600));
    const text = [head, ...parts].join('\n【中间省略】\n') + (offsets[1] + 600 < safe.length ? '…' : '');
    return { text, position: start - bodyAt + 1, compareAt, options };
  }
  const tail = safe.slice(start, start + 600);
  const end = start + tail.length;
  const position = start - bodyAt + 1;
  const text = head + '\n【中间省略】\n' + tail + (end < safe.length ? '…' : '');
  return { text, position, options };
}
