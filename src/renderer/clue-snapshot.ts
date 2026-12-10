import type { BoardEdge, BoardEvidence, BoardItem, KbCard } from '../core/projects';
import type { FileRow } from '../core/store';
import { thumbUrl } from './api';
import { clueAngle, clueCurve, clueFileTag, clueNumber, cluePin, clueThread, CLUE_THREADS } from './clue-appearance';
import { biText } from './i18n';
import { CLUE } from './snapshot-colors';

const SANS = '"Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';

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
  evidence: Record<number, BoardEvidence>, archived: boolean,
): Promise<string | null> {
  if (!board.items.length) return null;
  // Include the rotated bottom corners and the sag of otherwise horizontal threads.
  const corners = board.items.flatMap((item) => {
    const pin = cluePin(item);
    const angle = clueAngle(item.id) * Math.PI / 180;
    return [-item.w / 2, item.w / 2].flatMap((x) => [0, item.h].map((y) => ({
      x: pin.x + x * Math.cos(angle) - y * Math.sin(angle),
      y: pin.y + x * Math.sin(angle) + y * Math.cos(angle),
    })));
  });
  const pad = 62;
  const minX = Math.min(...corners.map((p) => p.x)) - pad;
  const minY = Math.min(...corners.map((p) => p.y)) - pad;
  const width = Math.max(...corners.map((p) => p.x)) - minX + pad;
  const height = Math.max(...corners.map((p) => p.y)) - minY + pad;
  const scale = Math.min(2, 1800 / width, 1800 / height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const g = canvas.getContext('2d')!;
  const [cork, wood, paper, manila] = await Promise.all([
    loadImage('theme/clue/cork.webp').then(async (image) => image ?? loadImage('clue-cork.svg')),
    loadImage('theme/clue/wood.webp'),
    loadImage('theme/clue/paper-white.webp'),
    loadImage('theme/clue/paper-manila.webp'),
    ...['Clue Hand', 'Clue Scrawl', 'Clue Kai'].map((font) => document.fonts.load(`22px "${font}"`).catch(() => [])),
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
  g.strokeStyle = wood ? g.createPattern(wood, 'repeat') ?? CLUE.wood : CLUE.wood;
  g.lineWidth = 11;
  g.strokeRect(5, 5, width - 10, height - 10);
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
    const quote = item.fileId === null ? undefined : evidence[item.fileId];
    g.save();
    g.translate(pin.x, pin.y);
    g.rotate(clueAngle(item.id) * Math.PI / 180);
    g.translate(-w / 2, 0);
    if (!stampOnly) {
      g.save();
      g.shadowColor = CLUE.cardShadow;
      g.shadowOffsetY = 6;
      g.shadowBlur = 10;
      const color = frame ? CLUE.folder : sticky ? CLUE.note[item.color] ?? CLUE.note.yellow : CLUE.evidence;
      fill(color, 0, 0, w, h);
      g.restore();
      const texture = frame ? manila : type === 'file' || type === 'knowledge' ? paper : null;
      if (texture) {
        g.fillStyle = g.createPattern(texture, 'repeat') ?? color;
        g.fillRect(0, 0, w, h);
      }
      if (frame) { g.restore(); return; }
    }
    g.save();
    g.beginPath();
    g.rect(0, 0, w, h);
    g.clip();
    g.fillStyle = CLUE.ink;
    if (frame) {
      g.font = `bold 11px Consolas, ${SANS}`;
      label(`${biText('案卷', 'Case file')} ${clueNumber(frameIds.indexOf(item.id) + 1)}`, 13, 16, w / 2);
      g.save();
      g.translate(w - 13, 12);
      g.rotate(.1);
      g.textAlign = 'right';
      g.fillStyle = CLUE.red;
      const stamp = archived ? biText('已归档', 'Archived') : biText('侦办中', 'Open');
      const stampW = g.measureText(stamp).width;
      g.strokeStyle = CLUE.red;
      g.lineWidth = 2;
      g.strokeRect(-stampW - 9, 0, stampW + 10, 21);
      g.fillText(stamp, -4, 5);
      g.restore();
      g.font = `22px "Clue Kai", ${SANS}`;
      label(item.text || biText('分组', 'Group'), 13, 39, w - 26);
    } else if (type === 'file' || type === 'knowledge') {
      const tag = clueFileTag(item, file);
      const fileLabel = `${biText('证物', 'Evidence')} ${clueNumber(evidenceIds.indexOf(item.id) + 1)}`;
      g.font = `bold 11px ${SANS}`;
      const tagW = g.measureText(tag.label).width + 10;
      fill(CLUE.label, 13, 15, g.measureText(fileLabel).width + 10, 17);
      fill(tag.ink, w - tagW - 13, 15, tagW, 17);
      g.fillStyle = CLUE.lightInk;
      g.fillText(fileLabel, 18, 17);
      g.fillText(tag.label, w - tagW - 8, 17);
      g.fillStyle = CLUE.ink;
      g.font = `600 13px ${SANS}`;
      label(file?.name ?? kn?.question ?? (type === 'knowledge' ? item.text : item.fileName), 13, 38, w - 26);
      const source = quote?.snippet ?? kn?.excerpt;
      const im = file && thumbnails.get(file.id);
      const photoH = h - 67 - (source ? 54 : 0);
      let y = 59;
      if (im && photoH > 0 && w > 26) {
        const s = Math.min((w - 26) / im.width, photoH / im.height);
        fill(CLUE.placeholder, 13, y, w - 26, photoH);
        g.drawImage(im, (w - im.width * s) / 2, y + (photoH - im.height * s) / 2, im.width * s, im.height * s);
        y += photoH + 5;
      }
      if (source) {
        fill(CLUE.highlight, 13, y, w - 26, 38);
        fill(CLUE.pending, 13, y, 3, 38);
        g.fillStyle = CLUE.ink;
        g.font = `15px "Clue Kai", ${SANS}`;
        write(source, w - 42, y + 3, y + 20, 17, 21);
        y += 42;
      }
      if (quote) {
        g.font = `11px ${SANS}`;
        g.fillStyle = CLUE.mutedInk;
        label(biText(`原文第 ${quote.line} 行`, `Source line ${quote.line}`), 13, y, w - 26);
      }
    } else {
      g.font = type === 'text' ? `22px "Clue Scrawl", ${SANS}` : `25px "Clue Hand", ${SANS}`;
      write(item.text, w - 26, sticky ? 21 : 13, h - 18, sticky ? 30 : 25);
    }
    g.restore();
    if (sticky) fill(CLUE.tape, w * .28, -5, w * .44, 20);
    const radial = g.createRadialGradient(w / 2 - 4, -4, 1, w / 2, 0, 11);
    radial.addColorStop(0, CLUE.pinLight);
    radial.addColorStop(.6, CLUE.red);
    radial.addColorStop(1, CLUE.pinDark);
    g.fillStyle = radial;
    g.shadowColor = CLUE.pinShadow;
    g.shadowOffsetY = 3;
    g.shadowBlur = 4;
    g.beginPath();
    g.arc(w / 2, 0, 11, 0, Math.PI * 2);
    g.fill();
    g.restore();
  };

  const frames = board.items.filter((i) => i.type === 'frame');
  const ordered = [...board.items].sort((a, b) => a.z - b.z);
  for (const frame of frames) drawCard(frame);
  for (const edge of board.edges) {
    const from = items.get(edge.from);
    const to = items.get(edge.to);
    if (!from || !to) continue;
    const start = cluePin(from);
    const end = cluePin(to);
    const { control, label: mid, angle } = clueCurve(start, end, edge.id);
    const thread = clueThread(edge);
    const style = CLUE_THREADS[thread];
    g.save();
    g.strokeStyle = style.ink;
    g.lineWidth = style.width;
    g.lineCap = 'round';
    g.setLineDash(style.dash);
    g.shadowColor = CLUE.threadShadow;
    g.shadowBlur = 3;
    g.shadowOffsetY = 2;
    g.beginPath();
    g.moveTo(start.x, start.y);
    g.quadraticCurveTo(control.x, control.y, end.x, end.y);
    g.stroke();
    if (!style.dash.length) {
      g.save();
      g.translate(0, -.7);
      g.shadowBlur = 0;
      g.shadowOffsetY = 0;
      g.strokeStyle = CLUE.threadSheen;
      g.lineWidth = .8;
      g.beginPath();
      g.moveTo(start.x, start.y);
      g.quadraticCurveTo(control.x, control.y, end.x, end.y);
      g.stroke();
      g.restore();
    }
    const arrow = (p: typeof start) => {
      const a = Math.atan2(p.y - control.y, p.x - control.x);
      g.fillStyle = style.ink;
      g.beginPath();
      g.moveTo(p.x, p.y);
      g.lineTo(p.x - 13 * Math.cos(a - .45), p.y - 13 * Math.sin(a - .45));
      g.lineTo(p.x - 13 * Math.cos(a + .45), p.y - 13 * Math.sin(a + .45));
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
      g.font = thread === 'conflict' ? `bold 14px ${SANS}` : `20px "Clue Scrawl", ${SANS}`;
      const textW = Math.min(g.measureText(caption).width, 182);
      fill(thread === 'conflict' ? CLUE.red : CLUE.paper, -textW / 2 - 7, -13, textW + 14, 26);
      g.fillStyle = thread === 'conflict' ? CLUE.lightInk : style.ink;
      label(caption, -textW / 2, -10, textW);
      g.restore();
    }
  }
  for (const frame of frames) drawCard(frame, true);
  for (const item of ordered) if (item.type !== 'frame') drawCard(item);
  return canvas.toDataURL('image/png');
}
