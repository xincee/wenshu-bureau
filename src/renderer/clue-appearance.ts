import type { BoardEdge, BoardItem } from '../core/projects';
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

export function cluePin(item: BoardItem): Point {
  // Both the card and its pin rotate about the middle of the top edge.
  return { x: item.x + item.w / 2, y: item.y };
}

export function clueCurve(start: Point, end: Point, id = '') {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const distance = Math.hypot(dx, dy);
  const tension = 1 + clueAngle(id) * .045;
  const sag = clamp(distance * .22 * tension, 42, 170);
  // A nearly vertical thread needs a lateral bow for its curve to be visible.
  const sideways = sag * .62 * Math.abs(dy) / Math.max(1, distance);
  const center = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const control = { x: center.x + sideways, y: center.y + sag };
  return {
    d: `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`,
    control,
    label: { x: center.x + sideways / 2, y: center.y + sag / 2 },
    angle: clamp(Math.atan(dy / (dx || .001)) * 180 / Math.PI, -6, 6),
  };
}

export const CLUE_THREADS = {
  normal: { ink: CLUE.red, width: 3.5, dash: [] },
  conflict: { ink: CLUE.red, width: 3.5, dash: [12, 9] },
  pending: { ink: CLUE.pending, width: 3.5, dash: [3, 8] },
  contrast: { ink: CLUE.black, width: 2.5, dash: [] },
  synthesis: { ink: CLUE.gold, width: 3.5, dash: [] },
};

export function clueThread(edge: BoardEdge): keyof typeof CLUE_THREADS {
  if (edge.meta?.suggested) return 'pending';
  if (edge.meta?.relationType === '矛盾冲突') return 'conflict';
  if (edge.kind === 'synthesis') return 'synthesis';
  if (edge.meta?.relationType === '对比差异' || edge.meta?.relationType === '前置条件') return 'contrast';
  return 'normal';
}

export function clueFileTag(item: BoardItem, file?: FileRow) {
  if (item.type === 'knowledge') return { label: biText('知识', 'Knowledge'), ink: CLUE.types.knowledge };
  const ext = (file?.ext || /\.([^./\\]+)$/.exec(item.fileName)?.[1] || '').toLowerCase();
  if (ext === 'pdf') return { label: 'PDF', ink: CLUE.types.pdf };
  if (['xlsx', 'xls', 'xlsm', 'csv', 'tsv', 'ods'].includes(ext)) return { label: ext.toUpperCase(), ink: CLUE.types.sheet };
  if (['eml', 'msg', 'mbox'].includes(ext)) return { label: biText('邮件', 'Mail'), ink: CLUE.types.mail };
  if (file?.kind === 'image') return { label: biText('图片', 'Image'), ink: CLUE.types.image };
  return { label: ext.toUpperCase().slice(0, 10) || biText('文件', 'File'), ink: CLUE.types.other };
}

export function clueNumber(n: number) {
  return String(n).padStart(2, '0');
}
