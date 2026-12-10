import type { BoardEdge, BoardEvidence, BoardItem, KbCard } from '../core/projects';
import type { FileRow } from '../core/store';
import { thumbUrl } from './api';
import { clueCardAngle, clueBounds, clueCurve, clueFileTag, clueNumber, cluePin, clueThread, CLUE_THREADS } from './clue-appearance';
import { biText } from './i18n';
import { CLUE } from './snapshot-colors';
import { clueNoteGroups } from '../core/clue-layout';
import { clueDocLabel, clueKindLabel, clueLocation } from './ClueCharts';

const SANS = '"Microsoft YaHei UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';

function loadImage(url: string) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    const timer = setTimeout(() => resolve(null), 3000);
    const finish = (value: HTMLImageElement | null) => { clearTimeout(timer); resolve(value); };
    image.onload = () => finish(image);
    image.onerror = () => finish(null);
    image.src = url;
  });
}

export async function renderClueSnapshot(
  board: { items: BoardItem[]; edges: BoardEdge[] }, files: Map<number, FileRow>, knowledge: KbCard[],
  evidence: Record<number, BoardEvidence>, archived: boolean, groups = true, closed = false,
): Promise<string | null> {
  if (!board.items.length) return null;
  const edges = board.edges.filter((edge) => edge.meta?.status !== 'rejected');
  const bounds = clueBounds(board.items, edges);
  const pad = 62;
  const minX = bounds.x - pad;
  const minY = bounds.y - pad;
  const width = bounds.w + pad * 2;
  const height = bounds.h + pad * 2;
  const scale = Math.min(2, 1800 / width, 1800 / height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const g = canvas.getContext('2d')!;
  const [cork, manila] = await Promise.all([
    loadImage('theme/clue/cork.webp').then(async (image) => image ?? loadImage('clue-cork.svg')),
    loadImage('theme/clue/paper-manila.webp'),
  ]);
  const thumbnails = new Map(await Promise.all([...files.values()].filter((f) => f.thumb === 'ok')
    .map(async (f) => [f.id, await loadImage(thumbUrl(f.id, f.mtime))] as const)));
  g.scale(scale, scale);
  const fill = (color: string, x: number, y: number, w: number, h: number) => { g.fillStyle = color; g.fillRect(x, y, w, h); };
  fill(CLUE.cork, 0, 0, width, height);
  if (cork) {
    g.fillStyle = g.createPattern(cork, 'repeat') ?? CLUE.cork;
    g.fillRect(0, 0, width, height);
  }
  const shade = g.createRadialGradient(width * .5, height * .42, 0, width * .5, height * .42, Math.hypot(width, height) / 2);
  shade.addColorStop(0, CLUE.halo);
  shade.addColorStop(1, CLUE.vignette);
  g.fillStyle = shade;
  g.fillRect(0, 0, width, height);
  g.strokeStyle = CLUE.wood;
  g.lineWidth = 1;
  g.strokeRect(.5, .5, width - 1, height - 1);
  g.translate(-minX, -minY);
  g.textBaseline = 'top';

  const items = new Map(board.items.map((i) => [i.id, i]));
  const kb = new Map(knowledge.map((entry) => [entry.id, entry]));
  const sorted = [...board.items].sort((a, b) => a.id < b.id ? -1 : Number(a.id > b.id));
  const evidenceIds = sorted.filter((i) => i.type === 'file' || i.type === 'knowledge').map((i) => i.id);
  const frameIds = sorted.filter((i) => i.type === 'frame').map((i) => i.id);
  const label = (text: string, x: number, y: number, max: number) => {
    if (max <= 0) return;
    if (g.measureText(text).width <= max) { g.fillText(text, x, y); return; }
    let line = '';
    for (const ch of text) {
      if (g.measureText(line + ch + '…').width > max) break;
      line += ch;
    }
    g.fillText(line + '…', x, y, max);
  };
  const write = (text: string, max: number, y: number, bottom: number, lh: number, x = 13) => {
    if (max <= 0) return;
    for (const paragraph of text.split('\n')) {
      let line = '';
      for (const ch of paragraph) {
        if (line && g.measureText(line + ch).width > max) {
          if (y + lh > bottom) { label(line + '…', x, y, max); return; }
          g.fillText(line, x, y);
          y += lh;
          line = '';
        }
        line += ch;
      }
      if (y > bottom) return;
      g.fillText(line, x, y, max);
      y += lh;
    }
  };

  const drawCard = (item: BoardItem, stampOnly = false) => {
    const { w, h, type } = item;
    const pin = cluePin(item);
    const frame = type === 'frame';
    const sticky = type === 'note' && !item.meta?.derivedKind;
    const file = item.fileId === null ? undefined : files.get(item.fileId);
    const kn = type === 'knowledge' && item.kbId !== null ? kb.get(item.kbId) : undefined;
    const extract = item.meta?.clueExtract;
    const cite = extract?.clues[0];
    const quote = cite ?? (item.fileId === null ? undefined : evidence[item.fileId]);
    g.save();
    g.translate(pin.x, pin.y);
    g.rotate(clueCardAngle(item) * Math.PI / 180);
    g.translate(-w / 2, 0);
    if (!stampOnly) {
      g.save();
      g.shadowColor = CLUE.cardShadow;
      g.shadowOffsetY = 3;
      g.shadowBlur = 6;
      const color = frame ? CLUE.folder : sticky ? CLUE.note[item.color] ?? CLUE.note.yellow : CLUE.evidence;
      g.fillStyle = color;
      g.beginPath();
      g.roundRect(0, 0, w, h, 5);
      g.fill();
      g.restore();
      const texture = frame ? manila : null;
      if (texture) {
        g.save();
        g.clip();
        g.globalAlpha = .22;
        g.fillStyle = g.createPattern(texture, 'repeat') ?? color;
        g.fillRect(0, 0, w, h);
        g.restore();
      }
      g.strokeStyle = CLUE.cardLine;
      g.lineWidth = .65;
      g.stroke();
      if (frame) { g.restore(); return; }
    }
    g.save();
    g.beginPath();
    g.rect(0, 0, w, h);
    g.clip();
    g.fillStyle = CLUE.ink;
    if (frame) {
      g.font = `550 11px ${SANS}`;
      label(`${biText('案卷', 'Case file')} ${clueNumber(frameIds.indexOf(item.id) + 1)}`, 13, 16, w / 2);
      g.save();
      g.translate(w - 13, 12);
      g.rotate(-.07);
      g.textAlign = 'right';
      g.fillStyle = CLUE.red;
      const stamp = closed ? biText('已结案', 'Closed') : archived ? biText('已归档', 'Archived') : biText('侦办中', 'Open');
      const stampW = g.measureText(stamp).width;
      g.strokeStyle = CLUE.red;
      g.lineWidth = 1;
      g.strokeRect(-stampW - 9, 0, stampW + 10, 19);
      g.fillText(stamp, -4, 5);
      g.restore();
      g.font = `600 15px ${SANS}`;
      label(item.text || biText('分组', 'Group'), 13, 39, w - 26);
    } else if (type === 'file' || type === 'knowledge') {
      const tag = extract ? clueDocLabel(extract.docType) : clueFileTag(item, file);
      const fileLabel = `${biText('证物', 'Evidence')} ${clueNumber(evidenceIds.indexOf(item.id) + 1)}`;
      g.font = `600 10px ${SANS}`;
      const tagW = g.measureText(tag).width + 10;
      fill(CLUE.placeholder, w - tagW - 13, 15, tagW, 16);
      g.fillStyle = CLUE.label;
      g.fillText(fileLabel, 13, 17);
      g.fillText(tag, w - tagW - 8, 17);
      g.fillStyle = CLUE.ink;
      g.font = `600 14px ${SANS}`;
      label(file?.name ?? kn?.question ?? (type === 'knowledge' ? item.text : item.fileName), 13, 36, w - 26);
      const source = quote?.snippet ?? kn?.excerpt;
      const im = file && thumbnails.get(file.id);
      const photoH = h - 67 - (source ? 54 : 0);
      let y = 56;
      if (im && photoH > 0 && w > 26) {
        const s = Math.min((w - 26) / im.width, photoH / im.height);
        fill(CLUE.placeholder, 13, y, w - 26, photoH);
        g.drawImage(im, (w - im.width * s) / 2, y + (photoH - im.height * s) / 2, im.width * s, im.height * s);
        y += photoH + 5;
      }
      if (source) {
        fill(CLUE.highlight, 13, y, w - 26, 38);
        fill(CLUE.quoteRule, 13, y, 2, 38);
        g.fillStyle = CLUE.ink;
        g.font = `13px ${SANS}`;
        write(source, w - 42, y + 3, y + 20, 17, 21);
        y += 42;
      }
      if (quote) {
        g.font = `10px ${SANS}`;
        g.fillStyle = CLUE.mutedInk;
        label(cite ? clueLocation(cite) : biText(`提取文字第 ${quote.line} 行`, `Indexed text, line ${quote.line}`), 13, y, w - 26);
      }
    } else {
      g.font = type === 'text' ? `600 14px ${SANS}` : `14px ${SANS}`;
      write(item.text, w - 26, sticky ? 17 : 12, h - (item.meta?.clueFact ? 25 : 15), sticky ? 20 : 18);
      if (item.meta?.clueFact) {
        g.font = `10px ${SANS}`;
        g.fillStyle = CLUE.mutedInk;
        label(clueLocation(item.meta.clueFact), 13, h - 17, w - 26);
      }
    }
    g.restore();
    if (sticky && !item.meta?.clueFact) fill(CLUE.tape, w * .35, -3, w * .3, 15);
    const radial = g.createRadialGradient(w / 2 - 2, -2, 1, w / 2, 0, 5);
    radial.addColorStop(0, CLUE.pinLight);
    radial.addColorStop(.6, CLUE.red);
    radial.addColorStop(1, CLUE.pinDark);
    g.fillStyle = radial;
    g.shadowColor = CLUE.pinShadow;
    g.shadowOffsetY = 2;
    g.shadowBlur = 3;
    g.beginPath();
    g.arc(w / 2, 0, 5, 0, Math.PI * 2);
    g.fill();
    g.restore();
  };

  const frames = board.items.filter((i) => i.type === 'frame');
  const ordered = [...board.items].sort((a, b) => a.z - b.z);
  for (const frame of frames) drawCard(frame);
  for (const group of groups ? clueNoteGroups(board.items) : []) {
    g.save();
    g.strokeStyle = CLUE.groupBorder;
    g.fillStyle = CLUE.groupFill;
    g.lineWidth = 1;
    g.setLineDash([5, 4]);
    g.beginPath();
    g.roundRect(group.x, group.y, group.w, group.h, 10);
    g.fill();
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = CLUE.groupInk;
    g.font = `500 11px ${SANS}`;
    label(`${clueKindLabel(group.topic)}  ${group.items.length}`, group.x + 11, group.y + 7, group.w - 22);
    g.restore();
  }
  for (const edge of edges) {
    const from = items.get(edge.from);
    const to = items.get(edge.to);
    if (!from || !to) continue;
    const start = cluePin(from);
    const end = cluePin(to);
    const { control, label: mid, angle } = clueCurve(start, end, edge.id, edge.meta?.clueBend);
    const thread = clueThread(edge);
    const style = CLUE_THREADS[thread];
    g.save();
    g.strokeStyle = style.ink;
    g.lineWidth = style.width;
    g.lineCap = 'round';
    g.setLineDash(style.dash);
    g.shadowColor = CLUE.threadShadow;
    g.shadowBlur = 1;
    g.shadowOffsetY = 1;
    g.beginPath();
    g.moveTo(start.x, start.y);
    g.quadraticCurveTo(control.x, control.y, end.x, end.y);
    g.stroke();
    const arrow = (p: typeof start) => {
      const a = Math.atan2(p.y - control.y, p.x - control.x);
      g.fillStyle = style.ink;
      g.beginPath();
      g.moveTo(p.x, p.y);
      g.lineTo(p.x - 8 * Math.cos(a - .45), p.y - 8 * Math.sin(a - .45));
      g.lineTo(p.x - 8 * Math.cos(a + .45), p.y - 8 * Math.sin(a + .45));
      g.fill();
    };
    if (edge.arrow !== 'none') arrow(end);
    if (edge.arrow === 'both') arrow(start);
    g.restore();
    if (edge.label) {
      g.save();
      g.translate(mid.x, mid.y);
      g.rotate(angle * Math.PI / 180);
      const caption = thread === 'conflict' ? `×  ${edge.label}` : edge.label;
      g.font = `500 11px ${SANS}`;
      const textW = Math.min(g.measureText(caption).width, 182);
      fill(thread === 'conflict' ? CLUE.conflictPaper : CLUE.paper, -textW / 2 - 6, -9, textW + 12, 18);
      g.strokeStyle = CLUE.cardLine;
      g.lineWidth = .7;
      g.strokeRect(-textW / 2 - 6, -9, textW + 12, 18);
      g.fillStyle = thread === 'conflict' ? CLUE.red : CLUE.label;
      label(caption, -textW / 2, -7, textW);
      g.restore();
    }
  }
  for (const frame of frames) drawCard(frame, true);
  for (const item of ordered) if (item.type !== 'frame') drawCard(item);
  return canvas.toDataURL('image/png');
}
