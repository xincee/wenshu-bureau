import type { BoardEdge, BoardItem, ClueBend } from '../core/projects';
import type { FileRow } from '../core/store';
import { biText } from './i18n';
import { CLUE } from './snapshot-colors';

type Point = { x: number; y: number };
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function clueAngle(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return ((hash >>> 0) % 601 - 300) / 100;
}

export function clueTape(id: string): number {
  return (Math.round((clueAngle(id) + 3) * 100) % 3) + 1;
}

export function clueCardAngle(item: BoardItem): number {
  return item.meta?.clueExtract || item.meta?.clueFact ? 0 : clueAngle(item.id) * .36;
}

export function cluePin(item: BoardItem): Point {
  // Both the card and its pin rotate about the middle of the top edge.
  return { x: item.x + item.w / 2, y: item.y };
}

export function clueCurve(start: Point, end: Point, id = '', bend?: ClueBend) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const distance = Math.hypot(dx, dy);
  const tension = 1 + clueAngle(id) * .045;
  const sag = clamp(distance * .22 * tension, 42, 170);
  // A nearly vertical thread needs a lateral bow for its curve to be visible.
  const sideways = sag * .62 * Math.abs(dy) / Math.max(1, distance);
  const center = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const control = { x: center.x + sideways + 2 * (bend?.x ?? 0), y: center.y + sag + 2 * (bend?.y ?? 0) };
  return {
    d: `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`,
    control,
    label: { x: (center.x + control.x) / 2, y: (center.y + control.y) / 2 },
    angle: clamp(Math.atan(dy / (dx || .001)) * 180 / Math.PI, -6, 6),
  };
}

/** Include rotated cards and curve extrema, so fitting and exporting retain handwritten layout. */
export function clueBounds(items: BoardItem[], edges: BoardEdge[]) {
  const low = { x: Infinity, y: Infinity };
  const high = { x: -Infinity, y: -Infinity };
  const add = (axis: keyof Point, value: number) => {
    low[axis] = Math.min(low[axis], value);
    high[axis] = Math.max(high[axis], value);
  };
  const pins = new Map<string, Point>();
  for (const item of items) {
    const pin = cluePin(item);
    pins.set(item.id, pin);
    const angle = clueCardAngle(item) * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    for (const x of [-item.w / 2, item.w / 2]) {
      for (const y of [0, item.h]) {
        add('x', pin.x + x * cos - y * sin);
        add('y', pin.y + x * sin + y * cos);
      }
    }
  }
  for (const edge of edges) {
    const start = pins.get(edge.from);
    const end = pins.get(edge.to);
    if (!start || !end) continue;
    const { control } = clueCurve(start, end, edge.id, edge.meta?.clueBend);
    for (const axis of ['x', 'y'] as const) {
      const a = start[axis], c = control[axis], b = end[axis];
      const t = (a - c) / (a - 2 * c + b);
      if (t > 0 && t < 1) add(axis, (1 - t) ** 2 * a + 2 * t * (1 - t) * c + t ** 2 * b);
    }
  }
  return { x: low.x, y: low.y, w: high.x - low.x, h: high.y - low.y };
}

export const CLUE_THREADS = {
  normal: { ink: CLUE.thread, width: 1.7, dash: [] },
  conflict: { ink: CLUE.red, width: 2, dash: [8, 5] },
  pending: { ink: CLUE.pending, width: 2, dash: [1.5, 5] },
  contrast: { ink: CLUE.black, width: 1.5, dash: [] },
  synthesis: { ink: CLUE.gold, width: 1.8, dash: [] },
};

export function clueThread(edge: BoardEdge): keyof typeof CLUE_THREADS {
  if (edge.meta?.suggested) return 'pending';
  if (edge.meta?.relationType === '矛盾冲突') return 'conflict';
  if (edge.meta?.polarity === 'against') return 'contrast';
  if (edge.kind === 'synthesis') return 'synthesis';
  if (edge.meta?.relationType === '对比差异' || edge.meta?.relationType === '前置条件') return 'contrast';
  return 'normal';
}

export function clueFileTag(item: BoardItem, file?: FileRow) {
  if (item.type === 'knowledge') return biText('知识', 'Knowledge');
  const ext = (file?.ext || /\.([^./\\]+)$/.exec(item.fileName)?.[1] || '').toLowerCase();
  if (['eml', 'msg', 'mbox'].includes(ext)) return biText('邮件', 'Mail');
  if (file?.kind === 'image') return biText('图片', 'Image');
  return ext.toUpperCase().slice(0, 10) || biText('文件', 'File');
}

export function clueNumber(n: number) {
  return String(n).padStart(2, '0');
}
