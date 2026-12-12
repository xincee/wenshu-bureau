import type { SharePart } from './project-share';

export interface ShareTile { label: string; text: string; review: boolean }
export interface ShareRow { left: ShareTile; right?: ShareTile; link?: string; arrow?: string }

function tile(part: SharePart): ShareTile {
  const review = part.label.startsWith('思维格栅') && /待复核|暂不采纳|缺少支持引文/u.test(part.text);
  const text = part.text.replace(/\s+/gu, ' ').trim();
  const chars = Array.from(text.slice(0, 400));
  return { label: part.label, review, text: chars.length > 150 ? chars.slice(0, 150).join('') + '…' : text };
}

// Input is the approved subset only. Never infer missing edges from card text.
export function sharePages(parts: SharePart[]): ShareRow[][] {
  const cards = new Map(parts.filter(p => !p.endpoints).map(p => [p.id, tile(p)]));
  const linked = new Set<number>();
  const rows: ShareRow[] = [];
  for (const edge of parts) {
    if (!edge.endpoints) continue;
    const [from, to] = edge.endpoints;
    const left = cards.get(from), right = cards.get(to);
    if (!left || !right) continue;
    linked.add(from);
    linked.add(to);
    rows.push({ left, right, arrow: edge.arrow ?? '→', link: edge.link || '关联' });
  }
  const rest = [...cards].filter(([id]) => !linked.has(id)).map(([, card]) => card);
  for (let i = 0; i < rest.length; i += 2) rows.push({ left: rest[i], right: rest[i + 1] });
  if (!rows.length || rows.length > 120) throw Error('关系图支持 1 至 120 行，请调整选择或仅导出文字。');
  return Array.from({ length: Math.ceil(rows.length / 6) }, (_, i) => rows.slice(i * 6, i * 6 + 6));
}
