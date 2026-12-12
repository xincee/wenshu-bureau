import { queryPhrases, queryTerms } from './kbsearch';
import { foldForSearch } from './ocrtext';
import { protect } from './lattice';
import type { BoardCardContext } from './boardai';

// Mask before cutting a window so a boundary cannot expose part of a credential.
export function focusedFile(ctx: BoardCardContext, body: string, local: boolean, query: string | number) {
  if (typeof ctx.fileBody !== 'object' || !body.trim()) return;
  const prefix = ctx.text.slice(0, ctx.fileBody.start);
  const safe = protect(prefix + body.trim().replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n'), local).text;
  const bodyAt = protect(prefix, local).text.length;
  // A masked file can fit even when the original text was clipped. Zero replays this case.
  if (safe.length <= 1200) return { text: safe, position: 0 };
  if (bodyAt > 440) return;
  const visibleEnd = Math.min(1200, protect(ctx.text, local).text.length);
  let start = 0;
  if (typeof query === 'number') {
    if (!Number.isInteger(query) || query < 1) return;
    start = bodyAt + query - 1;
  } else {
    const terms = queryTerms(query).filter(t => t.length >= 2);
    const phrases = queryPhrases(query);
    let best = 0;
    // Overlap windows to keep phrases crossing the boundary searchable.
    for (let at = Math.max(560, visibleEnd - 260); at < safe.length; at += 260) {
      const chunk = safe.slice(at, at + 560);
      const folded = foldForSearch(chunk).toLowerCase();
      const beyond = foldForSearch(chunk.slice(Math.max(0, visibleEnd - at - 1))).toLowerCase();
      if (!terms.some(t => beyond.includes(t))) continue;
      const hits = terms.filter(t => folded.includes(t)).length;
      if (!hits) continue;
      const score = hits + 3 * phrases.filter(p => folded.includes(p)).length +
        Number(/修订|更正|调整后|改为|更新后|最终|作废/.test(chunk));
      if (score > best || (score === best && at + 560 < safe.length)) {
        best = score;
        start = at;
      }
    }
    if (!start) return;
    // Prefer complete clauses. Preserve the matched window even on single-line exports.
    const lead = safe.slice(Math.max(550, start - 40), start);
    start -= lead.split(/[。！？\n]/u).pop()!.length;
  }
  if (start < 550 || start >= safe.length) return;
  const head = safe.slice(0, 550).replace(/([。！？\n])[^。！？\n]{1,80}$/u, '$1').trimEnd();
  const tail = safe.slice(start, start + 600);
  const end = start + tail.length;
  const position = start - bodyAt + 1;
  const text = head + '\n【中间省略】\n' + tail + (end < safe.length ? '…' : '');
  return { text, position };
}
