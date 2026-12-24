import type { BoardEdge, BoardItem, KbEntry, KbPrefill } from '../api';
import type { ClueBend } from '../../core/projects';

/** What the canvas needs from the app to talk to the knowledge base. */
export interface BoardKb {
  /** Open the knowledge editor with this content; `onSaved` gets the new entry. */
  create: (prefill: KbPrefill & { from?: string }, onSaved: (e: KbEntry) => void) => void;
  /** Show a knowledge entry (without leaving the canvas). */
  open: (entryId: number) => void;
}

export type Snap = { items: BoardItem[]; edges: BoardEdge[] };
export type Tool = 'select' | 'hand' | 'note' | 'text' | 'frame' | 'link';

export function bendThread(board: Snap, id: string, bend?: ClueBend): Snap {
  return { ...board, edges: board.edges.map((edge) => {
    if (edge.id !== id) return edge;
    const meta = { ...edge.meta };
    if (bend && (bend.x || bend.y)) meta.clueBend = bend;
    else delete meta.clueBend;
    return { ...edge, meta: Object.keys(meta).length ? meta : null };
  }) };
}

// On screen the note and group colours are theme variables; the exported picture uses the fixed PAPER colours.
export const NOTE_COLORS: Record<string, string> = Object.fromEntries(['yellow', 'green', 'blue', 'pink', 'purple', 'gray', 'ai'].map((c) => [c, `var(--note-${c})`]));
export const FRAME_COLORS: Record<string, string> = Object.fromEntries(['gray', 'blue', 'green', 'yellow', 'pink'].map((c) => [c, `var(--frame-${c})`]));
export const COLOR_LABEL: Record<string, string> = { yellow: '黄', green: '绿', blue: '蓝', pink: '粉', purple: '紫', gray: '灰' };
let seq = 0;
export const newId = (p: string) => `${p}${Date.now().toString(36)}${(seq++ % 1296).toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;
export const clone = (s: Snap): Snap => ({
  items: s.items.map((i) => ({
    ...i,
    meta: i.meta
      ? {
          ...i.meta,
          points: i.meta.points ? [...i.meta.points] : undefined,
          sourceItemIds: i.meta.sourceItemIds ? [...i.meta.sourceItemIds] : undefined,
        }
      : i.meta,
  })),
  edges: s.edges.map((e) => ({ ...e, meta: e.meta ? { ...e.meta } : e.meta })),
});
export const center = (i: BoardItem) => ({ x: i.x + i.w / 2, y: i.y + i.h / 2 });

/** Point where the segment from the centre of `r` towards `to` leaves the rectangle. */
export function edgePoint(r: BoardItem, to: { x: number; y: number }) {
  const c = center(r);
  const dx = to.x - c.x;
  const dy = to.y - c.y;
  if (!dx && !dy) return c;
  const sx = dx ? r.w / 2 / Math.abs(dx) : Infinity;
  const sy = dy ? r.h / 2 / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return { x: c.x + dx * s, y: c.y + dy * s };
}

export function synthPath(p1: { x: number; y: number }, p2: { x: number; y: number }) {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  if (Math.abs(dy) > Math.abs(dx) * 1.35) {
    const cy = p1.y + dy * 0.55;
    return `M ${p1.x} ${p1.y} C ${p1.x} ${cy}, ${p2.x} ${cy}, ${p2.x} ${p2.y}`;
  }
  const cx = p1.x + dx * 0.55;
  return `M ${p1.x} ${p1.y} C ${cx} ${p1.y}, ${cx} ${p2.y}, ${p2.x} ${p2.y}`;
}

export function bbox(items: BoardItem[]) {
  const x1 = Math.min(...items.map((i) => i.x));
  const y1 = Math.min(...items.map((i) => i.y));
  const x2 = Math.max(...items.map((i) => i.x + i.w));
  const y2 = Math.max(...items.map((i) => i.y + i.h));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export function fieldText(v: string) {
  if (v.startsWith('[')) {
    try {
      return (JSON.parse(v) as string[]).join('、');
    } catch {
      return v;
    }
  }
  return v;
}
