import type { MindmapData, MindmapFileMeta, MindmapNode } from '../../core/mindmap';

export const NODE_W = 208;
export const H_GAP = 64;
export const V_GAP = 16;
export const MM_DRAG_MIME = 'application/x-mm-node';
export const MM_DRAG_MULTI_MIME = 'application/x-mm-nodes';

export const SVG_NAMED_ACCENTS: Record<string, string> = {
  blue: 'royalblue',
  green: 'mediumseagreen',
  amber: 'darkorange',
  rose: 'crimson',
  violet: 'mediumpurple',
};

export function toRelativeDisplay(rootPath: string, fullPath: string): string {
  const cleanRoot = rootPath.replace(/[\\/]+$/, '');
  if (!cleanRoot) return fullPath;
  const normRoot = cleanRoot.replace(/\//g, '\\').toLowerCase();
  const normFull = fullPath.replace(/\//g, '\\').toLowerCase();
  if (normFull === normRoot) return '.';
  if (normFull.startsWith(`${normRoot}\\`)) {
    return fullPath.slice(cleanRoot.length + 1);
  }
  return fullPath;
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function truncateSvgText(s: string, maxChars: number): string {
  return s.length > maxChars ? `${s.slice(0, maxChars - 1)}…` : s;
}

export function nodeIconName(n: MindmapNode, isRoot: boolean, meta?: MindmapFileMeta): string {
  if (n.fileId || n.fileName) {
    if (meta?.kind === 'video') return 'video';
    if (meta?.kind === 'image') return 'image';
    if (meta?.kind === 'doc' || meta?.kind === 'document') return 'word';
    if (meta?.kind === 'sheet') return 'grid';
    return 'file';
  }
  return isRoot ? 'mindmap' : 'layers';
}

export function buildBranchRelativePath(data: MindmapData, nodeId: string): string {
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  const parts: string[] = [];
  let cur: MindmapNode | undefined = byId.get(nodeId);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.id === data.rootId) break;
    if (!cur.rootId && !cur.fileId && !cur.fileName) {
      const clean = cur.title.replace(/[\\/:*?"<>|]/g, '_').trim();
      if (clean) parts.unshift(clean);
    }
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return parts.join('/');
}

export interface LayoutNode {
  node: MindmapNode;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function nodeHeight(n: MindmapNode): number {
  const hasChips = Boolean(n.fileId || n.fileName || n.bindCategory || n.bindTag || n.note);
  return hasChips ? 64 : 44;
}

export function computeTreeLayout(data: MindmapData): { nodes: LayoutNode[]; width: number; height: number } {
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  const childrenMap = new Map<string, MindmapNode[]>();
  for (const n of data.nodes) {
    if (!n.parentId) continue;
    const list = childrenMap.get(n.parentId) ?? [];
    list.push(n);
    childrenMap.set(n.parentId, list);
  }
  for (const list of childrenMap.values()) list.sort((a, b) => a.order - b.order);

  const subH = new Map<string, number>();
  const measure = (id: string): number => {
    const n = byId.get(id);
    if (!n) return 44;
    const own = nodeHeight(n);
    const kids = n.collapsed ? [] : (childrenMap.get(id) ?? []);
    if (!kids.length) {
      subH.set(id, own);
      return own;
    }
    const kidsTotal = kids.reduce((sum, k) => sum + measure(k.id), 0) + (kids.length - 1) * V_GAP;
    const h = Math.max(own, kidsTotal);
    subH.set(id, h);
    return h;
  };

  measure(data.rootId);
  const positioned: LayoutNode[] = [];
  let maxX = 480;
  let maxY = 400;

  const place = (id: string, depth: number, topY: number) => {
    const n = byId.get(id);
    if (!n) return;
    const h = nodeHeight(n);
    const totalH = subH.get(id) ?? h;
    const x = 60 + depth * (NODE_W + H_GAP);
    const y = topY + (totalH - h) / 2;
    positioned.push({ node: n, x, y, w: NODE_W, h });
    maxX = Math.max(maxX, x + NODE_W + 120);
    maxY = Math.max(maxY, topY + totalH + 120);

    const kids = n.collapsed ? [] : (childrenMap.get(id) ?? []);
    if (!kids.length) return;
    const kidsBlockH = kids.reduce((s, k) => s + (subH.get(k.id) ?? 44), 0) + (kids.length - 1) * V_GAP;
    let cursorY = topY + (totalH - kidsBlockH) / 2;
    for (const k of kids) {
      const kh = subH.get(k.id) ?? 44;
      place(k.id, depth + 1, cursorY);
      cursorY += kh + V_GAP;
    }
  };

  place(data.rootId, 0, 60);
  return { nodes: positioned, width: maxX, height: maxY };
}
