import { api, thumbUrl, type FileRow, type ProjectRec } from '../api';
import { renderClueSnapshot } from '../clue-snapshot';
import { PAPER } from '../snapshot-colors';
import { bbox, center, edgePoint, type Snap } from './boardGeometry';

export async function renderSnapshotFor(project: ProjectRec) {
  const b = await api.getBoard(project.id);
  const files = new Map(b.files.map((f) => [f.id, f]));
  return b.boardSkin === 'clue' ? renderClueSnapshot(b, files, b.kb, b.evidence, project.status === 'archived',
    project.clueSettings.groups, project.decisionClosedAt !== undefined) : renderSnapshot(b, files);
}

/** PNG of the whole canvas (drawn with a 2D canvas: frames, lines, notes, labels and file cards with thumbnails). */
export async function renderSnapshot(board: Snap, files: Map<number, FileRow>): Promise<string | null> {
  if (!board.items.length) return null;
  const pad = 30;
  const bb = bbox(board.items);
  const scale = Math.min(2, 1800 / (bb.w + pad * 2), 1800 / (bb.h + pad * 2));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((bb.w + pad * 2) * scale));
  c.height = Math.max(1, Math.round((bb.h + pad * 2) * scale));
  const g = c.getContext('2d')!;
  g.fillStyle = PAPER.page;
  g.fillRect(0, 0, c.width, c.height);
  g.scale(scale, scale);
  g.translate(pad - bb.x, pad - bb.y);
  const font = '"Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
  const wrapText = (text: string, x: number, y: number, w: number, maxY: number, lh: number) => {
    for (const para of text.split('\n')) {
      let line = '';
      for (const ch of para) {
        if (g.measureText(line + ch).width > w && line) {
          if (y > maxY) return;
          g.fillText(line, x, y);
          y += lh;
          line = ch;
        } else line += ch;
      }
      if (y > maxY) return;
      g.fillText(line, x, y);
      y += lh;
    }
  };
  const rr = (x: number, y: number, w: number, h: number, r: number) => {
    g.beginPath();
    g.roundRect(x, y, w, h, r);
  };
  const imgs = new Map<number, HTMLImageElement>();
  await Promise.all(board.items.filter((i) => i.type === 'file' && i.fileId !== null && files.get(i.fileId!)?.thumb === 'ok').map((i) => new Promise<void>((res) => {
    const im = new Image();
    const t = setTimeout(res, 3000);
    im.onload = () => { imgs.set(i.fileId!, im); clearTimeout(t); res(); };
    im.onerror = () => { clearTimeout(t); res(); };
    im.src = thumbUrl(i.fileId!, files.get(i.fileId!)!.mtime);
  })));
  const ordered = [...board.items].sort((a, b) => (a.type === 'frame' ? 0 : 1) - (b.type === 'frame' ? 0 : 1) || a.z - b.z);
  for (const it of ordered.filter((i) => i.type === 'frame')) {
    g.fillStyle = PAPER.frame[it.color] ?? PAPER.frame.gray;
    g.strokeStyle = PAPER.frameLine;
    g.setLineDash([6, 4]);
    rr(it.x, it.y, it.w, it.h, 10);
    g.fill();
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = PAPER.label;
    g.font = `600 14px ${font}`;
    g.fillText(it.text || '分组', it.x + 12, it.y + 22);
  }
  const byId = new Map(board.items.map((i) => [i.id, i]));
  g.strokeStyle = PAPER.line;
  g.fillStyle = PAPER.line;
  g.lineWidth = 1.5;
  for (const e of board.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) continue;
    const edgeColor = e.kind === 'relation' ? PAPER.category['原始视频'] : e.kind === 'synthesis' ? PAPER.category['品牌素材'] : PAPER.line;
    g.strokeStyle = edgeColor;
    g.fillStyle = edgeColor;
    g.lineWidth = e.kind === 'normal' || !e.kind ? 1.5 : 2.2;
    const p1 = edgePoint(a, center(b));
    const p2 = edgePoint(b, center(a));
    g.beginPath();
    g.moveTo(p1.x, p1.y);
    if (e.kind === 'synthesis') {
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      if (Math.abs(dy) > Math.abs(dx) * 1.35) {
        const cy = p1.y + dy * 0.55;
        g.bezierCurveTo(p1.x, cy, p2.x, cy, p2.x, p2.y);
      } else {
        const cx = p1.x + dx * 0.55;
        g.bezierCurveTo(cx, p1.y, cx, p2.y, p2.x, p2.y);
      }
    } else {
      g.lineTo(p2.x, p2.y);
    }
    g.stroke();
    const head = (from: { x: number; y: number }, to: { x: number; y: number }) => {
      const ang = Math.atan2(to.y - from.y, to.x - from.x);
      g.beginPath();
      g.moveTo(to.x, to.y);
      g.lineTo(to.x - 10 * Math.cos(ang - 0.4), to.y - 10 * Math.sin(ang - 0.4));
      g.lineTo(to.x - 10 * Math.cos(ang + 0.4), to.y - 10 * Math.sin(ang + 0.4));
      g.closePath();
      g.fill();
    };
    if (e.arrow !== 'none') head(p1, p2);
    if (e.arrow === 'both') head(p2, p1);
    if (e.label) {
      g.font = `12px ${font}`;
      const w = g.measureText(e.label).width + 10;
      const mx = (p1.x + p2.x) / 2;
      const my = (p1.y + p2.y) / 2;
      g.fillStyle = PAPER.page;
      g.fillRect(mx - w / 2, my - 10, w, 20);
      g.fillStyle = PAPER.label;
      g.fillText(e.label, mx - w / 2 + 5, my + 4);
      g.fillStyle = PAPER.line;
    }
  }
  for (const it of ordered.filter((i) => i.type !== 'frame')) {
    if (it.type === 'note') {
      g.fillStyle = PAPER.note[it.color] ?? PAPER.note.yellow;
      rr(it.x, it.y, it.w, it.h, 6);
      g.fill();
      g.fillStyle = PAPER.ink;
      g.font = `13px ${font}`;
      wrapText(it.text, it.x + 10, it.y + 22, it.w - 20, it.y + it.h - 8, 18);
    } else if (it.type === 'text') {
      g.fillStyle = PAPER.ink;
      g.font = `600 18px ${font}`;
      wrapText(it.text, it.x + 4, it.y + 24, it.w - 8, it.y + it.h, 24);
    } else {
      // File card; a knowledge card is drawn on the same paper with the same inks: a 「知识」 line, then the question.
      const kn = it.type === 'knowledge';
      const f = it.fileId !== null ? files.get(it.fileId) : undefined;
      g.fillStyle = PAPER.page;
      g.strokeStyle = PAPER.cardLine;
      rr(it.x, it.y, it.w, it.h, 8);
      g.fill();
      g.stroke();
      const th = kn ? 0 : it.h - 56;
      const im = f ? imgs.get(f.id) : undefined;
      g.save();
      rr(it.x + 1, it.y + 1, it.w - 2, th, 7);
      g.clip();
      if (im) {
        const s = Math.max((it.w - 2) / im.width, th / im.height);
        g.drawImage(im, it.x + 1 + (it.w - 2 - im.width * s) / 2, it.y + 1 + (th - im.height * s) / 2, im.width * s, im.height * s);
      } else {
        g.fillStyle = PAPER.placeholder;
        g.fillRect(it.x, it.y, it.w, th);
        g.fillStyle = PAPER.placeholderInk;
        g.font = `700 16px ${font}`;
        const ext = kn ? '' : (f?.ext ?? it.fileName.split('.').pop() ?? '').toUpperCase();
        g.fillText(ext, it.x + it.w / 2 - g.measureText(ext).width / 2, it.y + th / 2 + 6);
      }
      g.restore();
      g.fillStyle = PAPER.ink;
      g.font = `500 13px ${font}`;
      if (kn) wrapText(it.text, it.x + 10, it.y + 42, it.w - 20, it.y + it.h - 8, 19);
      else wrapText(f?.name ?? it.fileName, it.x + 10, it.y + th + 20, it.w - 20, it.y + th + 22, 16);
      g.fillStyle = f || kn ? (f?.category && PAPER.category[f.category]) || PAPER.categoryOther : PAPER.missing;
      g.font = `12px ${font}`;
      g.fillText(kn ? (it.kbId === null ? '知识（已删除）' : '知识') : f ? f.category ?? '未分类' : '已不在文枢', it.x + 10, it.y + (kn ? 20 : th + 42));
    }
  }
  return c.toDataURL('image/png');
}

