import type { SqlValue } from 'sql.js';
import { getEntry, listEntries } from './knowledge';
import type { Plan } from './organize';
import { getBoard, getProject } from './projects';
import type { FileRow, Store } from './store';

type Row = Record<string, SqlValue>;

export type MindmapLinkKind = 'relates' | 'depends' | 'supports' | 'conflicts' | 'next';

export const MINDMAP_LINK_KINDS: readonly MindmapLinkKind[] = ['relates', 'depends', 'supports', 'conflicts', 'next'];
export const MINDMAP_COLORS = ['', 'blue', 'green', 'amber', 'rose', 'violet'] as const;

export interface MindmapNode {
  id: string;
  parentId: string | null;
  title: string;
  note?: string;
  color?: string;
  collapsed?: boolean;
  order: number;
  fileId?: number | null;
  fileName?: string;
  filePath?: string;
  bindCategory?: string;
  bindTag?: string;
  rootId?: number;
}

export interface MindmapLink {
  id: string;
  fromId: string;
  toId: string;
  label: string;
  kind: MindmapLinkKind;
}

export interface MindmapData {
  rootId: string;
  nodes: MindmapNode[];
  links: MindmapLink[];
  autoSyncMeta?: boolean;
}

export interface MindmapSummary {
  id: number;
  name: string;
  description: string;
  nodeCount: number;
  fileCount: number;
  updatedAt: number;
}

export interface MindmapFileMeta {
  id: number;
  name: string;
  path: string;
  ext: string;
  kind: string;
  category: string | null;
  tags: string[];
  fields: Record<string, string>;
  online: boolean;
  missing: boolean;
  thumb?: string;
}

export interface MindmapRecord extends MindmapSummary {
  createdAt: number;
  data: MindmapData;
  fileInfo: Record<number, MindmapFileMeta>;
}

export interface ImplicitFileRelation {
  fromFileId: number;
  toFileId: number;
  kind: 'order' | 'version' | 'knowledge';
  label: string;
  detail: string;
}

const MAX_NODES = 500;
const MAX_LINKS = 400;
const ORDER_FIELD_NAMES = ['订单号', '合同号', '项目号', 'Order No', 'Contract No'] as const;

let idSeq = 0;
export function nextMindmapId(prefix = 'n'): string {
  return `${prefix}${Date.now().toString(36)}${(idSeq++ % 1296).toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;
}

export function ensureMindmapSchema(store: Store): void {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS mindmaps (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      data_json TEXT NOT NULL,
      created_at INTEGER,
      updated_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS mindmap_file_refs (
      mindmap_id INTEGER NOT NULL,
      node_id TEXT NOT NULL,
      file_id INTEGER,
      file_name TEXT DEFAULT '',
      file_path TEXT DEFAULT '',
      PRIMARY KEY (mindmap_id, node_id)
    );
    CREATE INDEX IF NOT EXISTS ix_mm_refs_file ON mindmap_file_refs(file_id);
  `);
}

function cleanText(raw: unknown, maxLen: number): string {
  return String(raw ?? '').trim().slice(0, maxLen);
}

function cleanId(raw: unknown): string {
  const s = String(raw ?? '').trim().slice(0, 64);
  return /^[A-Za-z0-9_-]+$/.test(s) ? s : '';
}

function cleanLinkKind(raw: unknown): MindmapLinkKind {
  return (MINDMAP_LINK_KINDS as readonly string[]).includes(String(raw)) ? (raw as MindmapLinkKind) : 'relates';
}

function cleanColor(raw: unknown): string {
  const s = String(raw ?? '').trim();
  return (MINDMAP_COLORS as readonly string[]).includes(s) ? s : '';
}

export function createEmptyMindmapData(rootTitle: string): MindmapData {
  const title = cleanText(rootTitle, 120) || '主题思维导图';
  const rootId = 'root';
  return {
    rootId,
    nodes: [{ id: rootId, parentId: null, title, order: 0 }],
    links: [],
    autoSyncMeta: true,
  };
}

/**
 * Normalizes arbitrary JSON/raw tree input into a valid cycle-free MindmapData
 * with continuous sibling ordering and valid cross-branch links.
 */
export function normalizeMindmapData(raw: unknown, fallbackTitle: string): MindmapData {
  const fallback = createEmptyMindmapData(fallbackTitle);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const obj = raw as Record<string, unknown>;
  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
  if (!rawNodes.length) return fallback;

  const byId = new Map<string, MindmapNode>();
  const rawRootId = cleanId(obj.rootId);
  for (let i = 0; i < rawNodes.length && byId.size < MAX_NODES; i++) {
    const r = rawNodes[i];
    if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
    const rec = r as Record<string, unknown>;
    const id = cleanId(rec.id) || nextMindmapId('n');
    if (byId.has(id)) continue;
    const parentIdRaw = rec.parentId === null || rec.parentId === undefined || rec.parentId === '' ? null : cleanId(rec.parentId);
    const fileIdNum = typeof rec.fileId === 'number' && Number.isFinite(rec.fileId) && rec.fileId > 0 ? Math.trunc(rec.fileId) : undefined;
    const rootIdNum = typeof rec.rootId === 'number' && Number.isFinite(rec.rootId) && rec.rootId > 0 ? Math.trunc(rec.rootId) : undefined;
    const node: MindmapNode = {
      id,
      parentId: parentIdRaw || null,
      title: cleanText(rec.title, 160) || (rec.fileName ? cleanText(rec.fileName, 160) : '未命名节点'),
      order: typeof rec.order === 'number' && Number.isFinite(rec.order) ? rec.order : i,
      ...(cleanText(rec.note, 2000) ? { note: cleanText(rec.note, 2000) } : {}),
      ...(cleanColor(rec.color) ? { color: cleanColor(rec.color) } : {}),
      ...(rec.collapsed === true ? { collapsed: true } : {}),
      ...(fileIdNum !== undefined ? { fileId: fileIdNum } : rec.fileId === null ? { fileId: null } : {}),
      ...(cleanText(rec.fileName, 260) ? { fileName: cleanText(rec.fileName, 260) } : {}),
      ...(cleanText(rec.filePath, 1000) ? { filePath: cleanText(rec.filePath, 1000) } : {}),
      ...(cleanText(rec.bindCategory, 60) ? { bindCategory: cleanText(rec.bindCategory, 60) } : {}),
      ...(cleanText(rec.bindTag, 60) ? { bindTag: cleanText(rec.bindTag, 60) } : {}),
      ...(rootIdNum !== undefined ? { rootId: rootIdNum } : {}),
    };
    byId.set(id, node);
  }

  if (!byId.size) return fallback;
  let root = (rawRootId && byId.get(rawRootId)) || [...byId.values()].find((n) => n.parentId === null) || [...byId.values()][0];
  root = { ...root, parentId: null, order: 0, collapsed: false };
  byId.set(root.id, root);

  // Break any orphan references or cycles by attaching broken chains directly under root.
  for (const [id, node] of [...byId.entries()]) {
    if (id === root.id) continue;
    let cur: string | null = node.parentId;
    const seen = new Set<string>([id]);
    let reachesRoot = false;
    while (cur) {
      if (cur === root.id) {
        reachesRoot = true;
        break;
      }
      if (seen.has(cur)) break;
      seen.add(cur);
      cur = byId.get(cur)?.parentId ?? null;
    }
    if (!reachesRoot) {
      byId.set(id, { ...node, parentId: root.id });
    }
  }

  // Recompute sequential order per parent group.
  const childrenByParent = new Map<string, MindmapNode[]>();
  for (const n of byId.values()) {
    if (n.parentId === null) continue;
    const list = childrenByParent.get(n.parentId) ?? [];
    list.push(n);
    childrenByParent.set(n.parentId, list);
  }
  const orderedNodes: MindmapNode[] = [root];
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.order - b.order);
    list.forEach((n, idx) => {
      orderedNodes.push({ ...n, order: idx });
    });
  }

  // Deterministic breadth/tree order keeping root first
  const byParentFinal = new Map<string, MindmapNode[]>();
  for (const n of orderedNodes) {
    if (n.parentId === null) continue;
    const arr = byParentFinal.get(n.parentId) ?? [];
    arr.push(n);
    byParentFinal.set(n.parentId, arr);
  }
  const dfsNodes: MindmapNode[] = [];
  const walk = (node: MindmapNode) => {
    dfsNodes.push(node);
    const kids = byParentFinal.get(node.id) ?? [];
    for (const k of kids) walk(k);
  };
  walk(root);

  const validIds = new Set(dfsNodes.map((n) => n.id));
  const rawLinks = Array.isArray(obj.links) ? obj.links : [];
  const links: MindmapLink[] = [];
  const linkIds = new Set<string>();
  for (const l of rawLinks) {
    if (links.length >= MAX_LINKS) break;
    if (!l || typeof l !== 'object' || Array.isArray(l)) continue;
    const rec = l as Record<string, unknown>;
    const fromId = cleanId(rec.fromId);
    const toId = cleanId(rec.toId);
    if (!fromId || !toId || fromId === toId) continue;
    if (!validIds.has(fromId) || !validIds.has(toId)) continue;
    let id = cleanId(rec.id) || nextMindmapId('l');
    while (linkIds.has(id)) id = nextMindmapId('l');
    linkIds.add(id);
    links.push({
      id,
      fromId,
      toId,
      label: cleanText(rec.label, 80),
      kind: cleanLinkKind(rec.kind),
    });
  }

  return {
    rootId: root.id,
    nodes: dfsNodes,
    links,
    autoSyncMeta: typeof obj.autoSyncMeta === 'boolean' ? obj.autoSyncMeta : true,
  };
}

export function collectDescendantIds(data: MindmapData, nodeId: string): Set<string> {
  const byParent = new Map<string, string[]>();
  for (const n of data.nodes) {
    if (!n.parentId) continue;
    const arr = byParent.get(n.parentId) ?? [];
    arr.push(n.id);
    byParent.set(n.parentId, arr);
  }
  const out = new Set<string>();
  const stack = [nodeId];
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    for (const c of byParent.get(id) ?? []) stack.push(c);
  }
  return out;
}

export function reparentNode(data: MindmapData, nodeId: string, newParentId: string, insertIndex?: number): MindmapData {
  if (nodeId === data.rootId || nodeId === newParentId) return data;
  const nodeMap = new Map(data.nodes.map((n) => [n.id, n]));
  const target = nodeMap.get(nodeId);
  const newParent = nodeMap.get(newParentId);
  if (!target || !newParent) return data;

  const sub = collectDescendantIds(data, nodeId);
  if (sub.has(newParentId)) return data; // cycle prevention

  const siblings = data.nodes
    .filter((n) => n.parentId === newParentId && n.id !== nodeId)
    .sort((a, b) => a.order - b.order);
  const clampedIdx = insertIndex === undefined ? siblings.length : Math.max(0, Math.min(siblings.length, insertIndex));
  const updatedSiblings = [...siblings.slice(0, clampedIdx), { ...target, parentId: newParentId }, ...siblings.slice(clampedIdx)]
    .map((n, idx) => ({ ...n, order: idx }));
  const updatedMap = new Map(updatedSiblings.map((n) => [n.id, n]));

  const nodes = data.nodes.map((n) => updatedMap.get(n.id) ?? n);
  return normalizeMindmapData({ ...data, nodes }, nodeMap.get(data.rootId)?.title ?? '思维导图');
}

export function deleteSubtree(data: MindmapData, nodeId: string): MindmapData {
  if (nodeId === data.rootId) return data;
  const removeIds = collectDescendantIds(data, nodeId);
  const nodes = data.nodes.filter((n) => !removeIds.has(n.id));
  const links = data.links.filter((l) => !removeIds.has(l.fromId) && !removeIds.has(l.toId));
  return normalizeMindmapData({ ...data, nodes, links }, data.nodes.find((n) => n.id === data.rootId)?.title ?? '思维导图');
}

/**
 * Finds the closest `bindCategory` and `bindTag` walking upward from `startNodeId` toward `rootId`.
 */
export function ancestorBinding(data: MindmapData, startNodeId: string): { bindCategory?: string; bindTag?: string } {
  const map = new Map(data.nodes.map((n) => [n.id, n]));
  let bindCategory: string | undefined;
  let bindTag: string | undefined;
  let cur: MindmapNode | undefined = map.get(startNodeId);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (!bindCategory && cur.bindCategory) bindCategory = cur.bindCategory;
    if (!bindTag && cur.bindTag) bindTag = cur.bindTag;
    if (bindCategory && bindTag) break;
    cur = cur.parentId ? map.get(cur.parentId) : undefined;
  }
  return { ...(bindCategory ? { bindCategory } : {}), ...(bindTag ? { bindTag } : {}) };
}

function cleanMapName(name: string): string {
  const n = String(name ?? '').trim().replace(/\s+/g, ' ');
  if (!n) throw new Error('导图名称不能为空');
  if (n.length > 80) throw new Error('导图名称太长（最多 80 个字）');
  return n;
}

function countFromData(data: MindmapData): { nodeCount: number; fileCount: number } {
  const fileIds = new Set<number>();
  let dangling = 0;
  for (const n of data.nodes) {
    if (typeof n.fileId === 'number' && n.fileId > 0) fileIds.add(n.fileId);
    else if (n.fileName || n.filePath) dangling++;
  }
  return { nodeCount: data.nodes.length, fileCount: fileIds.size + dangling };
}

function mapSummary(r: Row): MindmapSummary {
  const name = String(r.name ?? '');
  let data: MindmapData;
  try {
    data = normalizeMindmapData(JSON.parse(String(r.data_json ?? '')), name);
  } catch {
    data = createEmptyMindmapData(name);
  }
  const { nodeCount, fileCount } = countFromData(data);
  return {
    id: Number(r.id),
    name,
    description: String(r.description ?? ''),
    nodeCount,
    fileCount,
    updatedAt: Number(r.updated_at ?? 0),
  };
}

function syncRefs(store: Store, mindmapId: number, data: MindmapData): void {
  store.db.run('DELETE FROM mindmap_file_refs WHERE mindmap_id = ?', [mindmapId]);
  for (const n of data.nodes) {
    if (n.fileId !== undefined || n.fileName || n.filePath) {
      store.db.run(
        'INSERT INTO mindmap_file_refs (mindmap_id, node_id, file_id, file_name, file_path) VALUES (?, ?, ?, ?, ?)',
        [mindmapId, n.id, n.fileId ?? null, n.fileName ?? '', n.filePath ?? ''],
      );
    }
  }
}

export function listMindmaps(store: Store): MindmapSummary[] {
  ensureMindmapSchema(store);
  return store.all<Row>('SELECT * FROM mindmaps ORDER BY updated_at DESC, id DESC').map(mapSummary);
}

export function getMindmap(store: Store, id: number): MindmapRecord | null {
  ensureMindmapSchema(store);
  const r = store.get<Row>('SELECT * FROM mindmaps WHERE id = ?', [id]);
  if (!r) return null;
  const name = String(r.name ?? '');
  let data: MindmapData;
  try {
    data = normalizeMindmapData(JSON.parse(String(r.data_json ?? '')), name);
  } catch {
    data = createEmptyMindmapData(name);
  }

  let dirty = false;
  // Re-link any dangling node whose file returned at the same path
  const missingPaths = [...new Set(data.nodes.filter((n) => !n.fileId && n.filePath).map((n) => n.filePath!))];
  const relinked = new Map<string, { id: number; name: string }>();
  if (missingPaths.length) {
    const placeholders = missingPaths.map(() => '?').join(',');
    for (const f of store.all<Row>(`SELECT id, name, path FROM files WHERE path IN (${placeholders})`, missingPaths)) {
      relinked.set(String(f.path), { id: Number(f.id), name: String(f.name) });
    }
  }
  if (relinked.size) {
    data = {
      ...data,
      nodes: data.nodes.map((n) => {
        if (!n.fileId && n.filePath) {
          const hit = relinked.get(n.filePath);
          if (hit) {
            dirty = true;
            return { ...n, fileId: hit.id, fileName: hit.name };
          }
        }
        return n;
      }),
    };
  }

  const fileIds = [...new Set(data.nodes.map((n) => n.fileId).filter((fid): fid is number => typeof fid === 'number' && fid > 0))];
  const rows = fileIds.length ? store.query({ ids: fileIds, allVersions: true, content: false }) : [];
  const byId = new Map(rows.map((f) => [f.id, f]));

  // Update cached names/paths when a file moved/renamed while indexed
  data = {
    ...data,
    nodes: data.nodes.map((n) => {
      if (!n.fileId) return n;
      const f = byId.get(n.fileId);
      if (f && (f.name !== n.fileName || f.path !== n.filePath)) {
        dirty = true;
        return { ...n, fileName: f.name, filePath: f.path };
      }
      if (!f && n.fileId) {
        dirty = true;
        return { ...n, fileId: null };
      }
      return n;
    }),
  };

  if (dirty) {
    store.transaction(() => {
      store.db.run('UPDATE mindmaps SET data_json = ? WHERE id = ?', [JSON.stringify(data), id]);
      syncRefs(store, id, data);
    });
    store.touch();
  }

  const fileInfo: Record<number, MindmapFileMeta> = {};
  for (const f of rows) {
    fileInfo[f.id] = {
      id: f.id,
      name: f.name,
      path: f.path,
      ext: f.ext,
      kind: f.kind,
      category: f.category,
      tags: f.tags,
      fields: f.fields,
      online: f.rootOnline,
      missing: false,
      thumb: f.thumb,
    };
  }

  const { nodeCount, fileCount } = countFromData(data);
  return {
    id: Number(r.id),
    name,
    description: String(r.description ?? ''),
    nodeCount,
    fileCount,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
    data,
    fileInfo,
  };
}

export function createMindmap(store: Store, name: string, description = '', fileIds: number[] = []): MindmapRecord {
  ensureMindmapSchema(store);
  const clean = cleanMapName(name);
  const now = Date.now();
  const data = createEmptyMindmapData(clean);
  store.transaction(() => {
    store.db.run(
      'INSERT INTO mindmaps (name, description, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      [clean, description.trim().slice(0, 400), JSON.stringify(data), now, now],
    );
  });
  store.touch();
  const id = store.lastId();
  if (fileIds.length) {
    addFilesToMindmap(store, id, fileIds, data.rootId);
  }
  return getMindmap(store, id)!;
}

export function saveMindmap(
  store: Store,
  id: number,
  patch: { name?: string; description?: string; data?: MindmapData },
): MindmapRecord {
  ensureMindmapSchema(store);
  const cur = store.get<Row>('SELECT * FROM mindmaps WHERE id = ?', [id]);
  if (!cur) throw new Error('思维导图不存在');
  const name = patch.name !== undefined ? cleanMapName(patch.name) : String(cur.name ?? '');
  const description = patch.description !== undefined ? patch.description.trim().slice(0, 400) : String(cur.description ?? '');
  const existing = (() => {
    try {
      return normalizeMindmapData(JSON.parse(String(cur.data_json ?? '')), name);
    } catch {
      return createEmptyMindmapData(name);
    }
  })();
  const data = patch.data !== undefined ? normalizeMindmapData(patch.data, name) : existing;
  const now = Date.now();
  store.transaction(() => {
    store.db.run(
      'UPDATE mindmaps SET name = ?, description = ?, data_json = ?, updated_at = ? WHERE id = ?',
      [name, description, JSON.stringify(data), now, id],
    );
    syncRefs(store, id, data);
  });
  store.touch();
  return getMindmap(store, id)!;
}

export function deleteMindmap(store: Store, id: number): void {
  ensureMindmapSchema(store);
  store.transaction(() => {
    store.db.run('DELETE FROM mindmap_file_refs WHERE mindmap_id = ?', [id]);
    store.db.run('DELETE FROM mindmaps WHERE id = ?', [id]);
  });
  store.touch();
}

export function addFilesToMindmap(
  store: Store,
  id: number,
  fileIds: number[],
  parentNodeId?: string,
): { added: number; nodeIds: string[]; record: MindmapRecord } {
  const rec = getMindmap(store, id);
  if (!rec) throw new Error('思维导图不存在');
  const uniqueIds = [...new Set(fileIds.map((x) => Math.trunc(Number(x))).filter((x) => x > 0))];
  if (!uniqueIds.length) return { added: 0, nodeIds: [], record: rec };

  const targetParent = parentNodeId && rec.data.nodes.some((n) => n.id === parentNodeId) ? parentNodeId : rec.data.rootId;
  const existingUnderParent = new Set(
    rec.data.nodes
      .filter((n) => n.parentId === targetParent && typeof n.fileId === 'number' && n.fileId > 0)
      .map((n) => n.fileId!),
  );
  const files = store.query({ ids: uniqueIds, allVersions: true, content: false });
  const fileMap = new Map(files.map((f) => [f.id, f]));
  let order = rec.data.nodes.filter((n) => n.parentId === targetParent).length;
  const newNodes: MindmapNode[] = [];
  for (const fid of uniqueIds) {
    if (existingUnderParent.has(fid)) continue;
    const f = fileMap.get(fid);
    if (!f) continue;
    newNodes.push({
      id: nextMindmapId('f'),
      parentId: targetParent,
      title: f.name,
      order: order++,
      fileId: f.id,
      fileName: f.name,
      filePath: f.path,
    });
  }
  if (!newNodes.length) return { added: 0, nodeIds: [], record: rec };

  const nextData: MindmapData = {
    ...rec.data,
    nodes: [...rec.data.nodes, ...newNodes],
  };
  const updated = saveMindmap(store, id, { data: nextData });
  return { added: newNodes.length, nodeIds: newNodes.map((n) => n.id), record: updated };
}

export function unlinkMindmapFiles(store: Store, fileIds: number[]): void {
  ensureMindmapSchema(store);
  const ids = new Set(fileIds.map((x) => Math.trunc(Number(x))).filter((x) => x > 0));
  if (!ids.size) return;
  const idList = [...ids];
  const ph = idList.map(() => '?').join(',');
  const affectedMaps = store.all<Row>(`SELECT DISTINCT mindmap_id FROM mindmap_file_refs WHERE file_id IN (${ph})`, idList);
  for (const row of affectedMaps) {
    const mid = Number(row.mindmap_id);
    const cur = store.get<Row>('SELECT name, data_json FROM mindmaps WHERE id = ?', [mid]);
    if (!cur) continue;
    try {
      const data = normalizeMindmapData(JSON.parse(String(cur.data_json ?? '')), String(cur.name ?? ''));
      const nextNodes = data.nodes.map((n) => (n.fileId && ids.has(n.fileId) ? { ...n, fileId: null } : n));
      const nextData = { ...data, nodes: nextNodes };
      store.db.run('UPDATE mindmaps SET data_json = ? WHERE id = ?', [JSON.stringify(nextData), mid]);
    } catch {
      /* ignore corrupt map */
    }
  }
  store.db.run(`UPDATE mindmap_file_refs SET file_id = NULL WHERE file_id IN (${ph})`, idList);
}

/**
 * Discovers real offline cross-file relations within a mind map from existing index tables:
 * 1) Shared high-signal order/contract field values (订单号, 合同号, 项目号, Order No, Contract No)
 * 2) Shared version_groups membership
 * 3) Shared active knowledge entries (optionally excluding 'personal' entries in Privacy Mode)
 */
export function detectMindmapRelations(
  store: Store,
  fileIds: number[],
  opts: { excludePersonal?: boolean } = {},
): ImplicitFileRelation[] {
  const uniqueIds = [...new Set(fileIds.map((x) => Math.trunc(Number(x))).filter((x) => x > 0))];
  if (uniqueIds.length < 2) return [];
  const ph = uniqueIds.map(() => '?').join(',');
  const out: ImplicitFileRelation[] = [];
  const seen = new Set<string>();

  const emitPairs = (fids: number[], kind: ImplicitFileRelation['kind'], label: string, detail: string) => {
    const uniq = [...new Set(fids)].sort((a, b) => a - b);
    for (let i = 0; i < uniq.length; i++) {
      for (let j = i + 1; j < uniq.length; j++) {
        if (out.length >= 60) return;
        const a = uniq[i];
        const b = uniq[j];
        const key = `${a}:${b}:${kind}:${label}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ fromFileId: a, toFileId: b, kind, label, detail });
      }
    }
  };

  // 1. Shared order / contract / project identifiers
  const fieldPh = ORDER_FIELD_NAMES.map(() => '?').join(',');
  const fieldRows = store.all<Row>(
    `SELECT fv.file_id, fd.name AS field_name, fv.value
     FROM field_values fv
     JOIN fields fd ON fd.id = fv.field_id
     WHERE fv.file_id IN (${ph}) AND fd.name IN (${fieldPh}) AND TRIM(fv.value) <> ''`,
    [...uniqueIds, ...ORDER_FIELD_NAMES],
  );
  const byFieldVal = new Map<string, { fieldName: string; value: string; fids: number[] }>();
  for (const r of fieldRows) {
    const val = String(r.value ?? '').trim();
    const fname = String(r.field_name ?? '');
    if (!val) continue;
    const key = `${fname}::${val.toLowerCase()}`;
    const entry = byFieldVal.get(key) ?? { fieldName: fname, value: val, fids: [] };
    entry.fids.push(Number(r.file_id));
    byFieldVal.set(key, entry);
  }
  for (const g of byFieldVal.values()) {
    if (g.fids.length >= 2) emitPairs(g.fids, 'order', `同${g.fieldName}：${g.value}`, `${g.fieldName} ${g.value}`);
  }

  // 2. Shared version groups
  const verRows = store.all<Row>(
    `SELECT vm.file_id, vm.group_id, vg.name AS group_name
     FROM version_members vm
     JOIN version_groups vg ON vg.id = vm.group_id
     WHERE vm.file_id IN (${ph})`,
    uniqueIds,
  );
  const byGroup = new Map<number, { name: string; fids: number[] }>();
  for (const r of verRows) {
    const gid = Number(r.group_id);
    const entry = byGroup.get(gid) ?? { name: String(r.group_name ?? ''), fids: [] };
    entry.fids.push(Number(r.file_id));
    byGroup.set(gid, entry);
  }
  for (const g of byGroup.values()) {
    if (g.fids.length >= 2) emitPairs(g.fids, 'version', `同版本组：${g.name}`, g.name);
  }

  // 3. Shared active knowledge base entries
  const ownerClause = opts.excludePersonal ? " AND ke.owner <> 'personal'" : '';
  const kbRows = store.all<Row>(
    `SELECT ks.file_id, ke.id AS entry_id, ke.question
     FROM kb_sources ks
     JOIN kb_entries ke ON ke.id = ks.entry_id
     WHERE ks.file_id IN (${ph}) AND ke.status = 'active'${ownerClause}`,
    uniqueIds,
  );
  const byEntry = new Map<number, { question: string; fids: number[] }>();
  for (const r of kbRows) {
    const eid = Number(r.entry_id);
    const entry = byEntry.get(eid) ?? { question: String(r.question ?? ''), fids: [] };
    entry.fids.push(Number(r.file_id));
    byEntry.set(eid, entry);
  }
  for (const g of byEntry.values()) {
    const shortQ = g.question.length > 20 ? `${g.question.slice(0, 20)}…` : g.question;
    if (g.fids.length >= 2) emitPairs(g.fids, 'knowledge', `同知识引用：${shortQ}`, g.question);
  }

  return out;
}

export type MindmapGenerateMode = 'category' | 'folder' | 'order' | 'project' | 'knowledge';

export interface MindmapGenerateOptions {
  mode: MindmapGenerateMode;
  name?: string;
  rootId?: number;
  projectId?: number;
  entryId?: number;
  excludePersonal?: boolean;
  maxFiles?: number;
  maxDepth?: number;
}

export interface MindmapSearchHit {
  mindmapId: number;
  mindmapName: string;
  nodeId: string;
  nodeTitle: string;
  fileId: number | null;
  matchIn: 'map' | 'node' | 'note' | 'file';
}

const BRANCH_COLORS = ['blue', 'green', 'amber', 'rose', 'violet'] as const;

export function generateMindmap(store: Store, opts: MindmapGenerateOptions): MindmapRecord {
  ensureMindmapSchema(store);
  const cap = Math.max(10, Math.min(240, Math.trunc(opts.maxFiles ?? 120)));
  const nodes: MindmapNode[] = [];
  const links: MindmapLink[] = [];
  let defaultTitle = '文件思维导图';
  let desc = '';

  const pushRoot = (rootTitle: string) => {
    nodes.push({ id: 'root', parentId: null, title: rootTitle, order: 0 });
  };

  if (opts.mode === 'category') {
    defaultTitle = '按分类自动导图';
    desc = '自动按文件分类整理的非破坏性逻辑树';
    const files = store.query({ sort: 'mtime_desc', allVersions: false, content: false, limit: cap });
    if (!files.length) throw new Error('文件库中暂无已索引文件，请先关联文件夹');

    pushRoot(cleanText(opts.name, 120) || defaultTitle);
    const groups = new Map<string, FileRow[]>();
    for (const f of files) {
      const cat = f.category ?? '';
      const arr = groups.get(cat) ?? [];
      arr.push(f);
      groups.set(cat, arr);
    }
    const sorted = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'zh-CN'));
    sorted.forEach(([cat, list], idx) => {
      const bid = nextMindmapId('b');
      nodes.push({
        id: bid,
        parentId: 'root',
        title: cat || '未分类',
        order: idx,
        color: BRANCH_COLORS[idx % BRANCH_COLORS.length],
        ...(cat ? { bindCategory: cat } : {}),
      });
      list.forEach((f, fIdx) => {
        nodes.push({
          id: nextMindmapId('f'),
          parentId: bid,
          title: f.name,
          order: fIdx,
          fileId: f.id,
          fileName: f.name,
          filePath: f.path,
        });
      });
    });
  } else if (opts.mode === 'folder') {
    const allRoots = store.listRoots();
    const targetRoots = opts.rootId
      ? allRoots.filter((r) => r.id === opts.rootId)
      : allRoots;
    if (opts.rootId && !targetRoots.length) throw new Error('未找到指定文件夹');
    if (!targetRoots.length) throw new Error('尚未关联任何文件夹');

    defaultTitle = targetRoots.length === 1 ? `${targetRoots[0].label} · 目录导图` : '按文件夹自动导图';
    desc = '自动按目录层级整理的逻辑树（仅建立索引映射）';
    const files = opts.rootId
      ? store.query({ rootId: opts.rootId, sort: 'mtime_desc', allVersions: false, content: false, limit: cap })
      : store.query({ sort: 'mtime_desc', allVersions: false, content: false, limit: cap });
    if (!files.length) throw new Error('所选文件夹下暂无已索引文件');

    pushRoot(cleanText(opts.name, 120) || defaultTitle);
    const childOrder = new Map<string, number>();
    const nextOrder = (pid: string) => {
      const n = childOrder.get(pid) ?? 0;
      childOrder.set(pid, n + 1);
      return n;
    };

    const maxDepth = Math.max(1, Math.min(6, Math.trunc(opts.maxDepth ?? 4)));

    const attachFolderFiles = (rootParentId: string, rootFiles: FileRow[]) => {
      const folderCache = new Map<string, string>();
      const hasSubdirs = rootFiles.some((f) => f.relPath.replace(/\\/g, '/').split('/').length > 1);
      let rootBucketId: string | null = null;
      let colorIdx = 0;

      for (const f of rootFiles) {
        const parts = f.relPath.replace(/\\/g, '/').split('/').slice(0, -1).filter(Boolean).slice(0, maxDepth);
        let targetParentId = rootParentId;
        if (parts.length === 0) {
          if (hasSubdirs) {
            if (!rootBucketId) {
              rootBucketId = nextMindmapId('b');
              nodes.push({
                id: rootBucketId,
                parentId: rootParentId,
                title: '根目录',
                order: nextOrder(rootParentId),
                color: BRANCH_COLORS[colorIdx++ % BRANCH_COLORS.length],
              });
            }
            targetParentId = rootBucketId;
          }
        } else {
          let pathAcc = '';
          let curParent = rootParentId;
          for (let d = 0; d < parts.length; d++) {
            pathAcc = pathAcc ? `${pathAcc}/${parts[d]}` : parts[d];
            let existingId = folderCache.get(pathAcc);
            if (!existingId) {
              existingId = nextMindmapId('b');
              folderCache.set(pathAcc, existingId);
              nodes.push({
                id: existingId,
                parentId: curParent,
                title: parts[d],
                order: nextOrder(curParent),
                ...(curParent === 'root' ? { color: BRANCH_COLORS[colorIdx++ % BRANCH_COLORS.length] } : {}),
              });
            }
            curParent = existingId;
          }
          targetParentId = curParent;
        }
        nodes.push({
          id: nextMindmapId('f'),
          parentId: targetParentId,
          title: f.name,
          order: nextOrder(targetParentId),
          fileId: f.id,
          fileName: f.name,
          filePath: f.path,
        });
      }
    };

    if (targetRoots.length === 1) {
      attachFolderFiles('root', files);
    } else {
      targetRoots.forEach((rt, rIdx) => {
        const rFiles = files.filter((f) => f.rootId === rt.id);
        if (!rFiles.length) return;
        const rNodeId = nextMindmapId('b');
        nodes.push({
          id: rNodeId,
          parentId: 'root',
          title: rt.label,
          rootId: rt.id,
          order: rIdx,
          color: BRANCH_COLORS[rIdx % BRANCH_COLORS.length],
        });
        attachFolderFiles(rNodeId, rFiles);
      });
    }
  } else if (opts.mode === 'order') {
    defaultTitle = '按订单号自动导图';
    desc = '自动按订单号 / 合同号 / 项目号聚合关联文件';
    const fieldPh = ORDER_FIELD_NAMES.map(() => '?').join(',');
    const fieldRows = store.all<Row>(
      `SELECT fv.file_id, fd.name AS field_name, fv.value
       FROM field_values fv
       JOIN fields fd ON fd.id = fv.field_id
       WHERE fd.name IN (${fieldPh}) AND TRIM(fv.value) <> ''
       ORDER BY fv.value ASC`,
      [...ORDER_FIELD_NAMES],
    );
    const groups = new Map<string, { fieldName: string; value: string; fids: Set<number> }>();
    const allFids = new Set<number>();
    for (const r of fieldRows) {
      const fid = Number(r.file_id);
      const val = String(r.value ?? '').trim();
      const fieldName = String(r.field_name ?? '');
      if (!fid || !val) continue;
      const key = `${fieldName}::${val.toLowerCase()}`;
      const g = groups.get(key) ?? { fieldName, value: val, fids: new Set<number>() };
      g.fids.add(fid);
      groups.set(key, g);
      allFids.add(fid);
    }
    if (!groups.size) {
      throw new Error('当前没有带订单号或合同号字段的文件，可改用「按分类」或「按文件夹」建图');
    }

    const fileRows = store.query({ ids: [...allFids].slice(0, cap * 2), allVersions: true, content: false });
    const fileMap = new Map(fileRows.map((f) => [f.id, f]));
    pushRoot(cleanText(opts.name, 120) || defaultTitle);

    const sortedGroups = [...groups.values()].sort(
      (a, b) => b.fids.size - a.fids.size || a.value.localeCompare(b.value, 'zh-CN'),
    );
    let attached = 0;
    let bIdx = 0;
    for (const g of sortedGroups) {
      if (attached >= cap) break;
      const matched = [...g.fids].map((fid) => fileMap.get(fid)).filter((f): f is FileRow => Boolean(f));
      if (!matched.length) continue;
      const bid = nextMindmapId('b');
      nodes.push({
        id: bid,
        parentId: 'root',
        title: g.value,
        note: `${g.fieldName}：${g.value}`,
        order: bIdx,
        color: BRANCH_COLORS[bIdx % BRANCH_COLORS.length],
      });
      bIdx++;
      matched.forEach((f, fIdx) => {
        if (attached >= cap) return;
        attached++;
        nodes.push({
          id: nextMindmapId('f'),
          parentId: bid,
          title: f.name,
          order: fIdx,
          fileId: f.id,
          fileName: f.name,
          filePath: f.path,
        });
      });
    }
  } else if (opts.mode === 'knowledge') {
    if (opts.entryId) {
      const entry = getEntry(store, opts.entryId);
      if (!entry) throw new Error('找不到指定的知识条目');
      if (opts.excludePersonal && entry.owner === 'personal') {
        throw new Error('投屏保护模式已开启，已隐藏个人知识条目');
      }
      defaultTitle = `${entry.question.slice(0, 48)} · 知识导图`;
      desc = `由知识条目「${entry.question}」展开的关联文件思维导图`;
      pushRoot(cleanText(opts.name, 120) || defaultTitle);

      let branchIdx = 0;
      const attachedFids = new Set<number>();
      const sourceFiles = entry.sources
        .map((s) => (s.fileId ? store.getFile(s.fileId) : undefined))
        .filter((f): f is FileRow => Boolean(f));
      if (sourceFiles.length) {
        const srcBranch = nextMindmapId('b');
        nodes.push({
          id: srcBranch,
          parentId: 'root',
          title: '出处文件',
          order: branchIdx++,
          color: 'blue',
        });
        sourceFiles.forEach((f, idx) => {
          attachedFids.add(f.id);
          const srcMeta = entry.sources.find((s) => s.fileId === f.id);
          nodes.push({
            id: nextMindmapId('f'),
            parentId: srcBranch,
            title: f.name,
            order: idx,
            fileId: f.id,
            fileName: f.name,
            filePath: f.path,
            ...(srcMeta?.snippet ? { note: srcMeta.snippet.slice(0, 200) } : {}),
          });
        });
      }

      if (entry.tags.length) {
        const tagCandidates = store.query({
          tags: entry.tags,
          allVersions: false,
          content: false,
          limit: Math.min(24 + attachedFids.size, 60),
        });
        const relFiles = tagCandidates.filter((f) => !attachedFids.has(f.id)).slice(0, 24);
        if (relFiles.length) {
          const relBranch = nextMindmapId('b');
          nodes.push({
            id: relBranch,
            parentId: 'root',
            title: '同标签关联文件',
            order: branchIdx++,
            color: 'green',
            bindTag: entry.tags[0],
          });
          relFiles.forEach((f, idx) => {
            attachedFids.add(f.id);
            nodes.push({
              id: nextMindmapId('f'),
              parentId: relBranch,
              title: f.name,
              order: idx,
              fileId: f.id,
              fileName: f.name,
              filePath: f.path,
            });
          });
        }
      }

      if (entry.answer.trim()) {
        const noteBranch = nextMindmapId('b');
        nodes.push({
          id: noteBranch,
          parentId: 'root',
          title: '知识要点摘要',
          note: entry.answer.trim().slice(0, 600),
          order: branchIdx++,
          color: 'amber',
        });
      }
    } else {
      const entries = listEntries(store, {
        status: 'active',
        excludePersonal: opts.excludePersonal,
      });
      if (!entries.length) throw new Error('知识库中暂无可用条目');
      defaultTitle = '知识库全景导图';
      desc = '按知识类型组织的知识条目与出处文件树';
      pushRoot(cleanText(opts.name, 120) || defaultTitle);

      const byType = new Map<string, typeof entries>();
      for (const e of entries) {
        const key = e.type || '未分类';
        const arr = byType.get(key) ?? [];
        arr.push(e);
        byType.set(key, arr);
      }
      let tIdx = 0;
      let attached = 0;
      for (const [typeName, groupEntries] of byType.entries()) {
        if (attached >= cap) break;
        const typeBid = nextMindmapId('b');
        nodes.push({
          id: typeBid,
          parentId: 'root',
          title: typeName,
          order: tIdx,
          color: BRANCH_COLORS[tIdx % BRANCH_COLORS.length],
        });
        tIdx++;
        groupEntries.forEach((e, eIdx) => {
          if (attached >= cap) return;
          const entryNid = nextMindmapId('n');
          nodes.push({
            id: entryNid,
            parentId: typeBid,
            title: e.question.slice(0, 80),
            order: eIdx,
            ...(e.answer.trim() ? { note: e.answer.trim().slice(0, 300) } : {}),
          });
          let fOrder = 0;
          for (const s of e.sources) {
            if (!s.fileId || attached >= cap) continue;
            const row = store.getFile(s.fileId);
            if (!row) continue;
            attached++;
            nodes.push({
              id: nextMindmapId('f'),
              parentId: entryNid,
              title: row.name,
              order: fOrder++,
              fileId: row.id,
              fileName: row.name,
              filePath: row.path,
            });
          }
        });
      }
    }
  } else {
    if (!opts.projectId) throw new Error('请选择有效的项目看板');
    const proj = getProject(store, opts.projectId);
    if (!proj) throw new Error('请选择有效的项目看板');
    const board = getBoard(store, opts.projectId);

    defaultTitle = `${proj.name} · 思维导图`;
    desc = proj.description ? `从项目看板导入：${proj.description}` : `从项目看板「${proj.name}」导入`;
    pushRoot(cleanText(opts.name, 120) || defaultTitle);

    const items = board.items.slice(0, cap);
    const fileItems = items.filter((it) => it.type === 'file');
    const kbItems = items.filter((it) => it.type === 'knowledge');
    const noteItems = items.filter((it) => it.type === 'note' || it.type === 'text' || it.type === 'frame');
    const itemToNodeId = new Map<string, string>();
    let branchOrder = 0;

    if (fileItems.length) {
      const bid = nextMindmapId('b');
      nodes.push({ id: bid, parentId: 'root', title: '关联文件', order: branchOrder++, color: 'blue' });
      fileItems.forEach((it, idx) => {
        const nid = nextMindmapId('f');
        itemToNodeId.set(it.id, nid);
        nodes.push({
          id: nid,
          parentId: bid,
          title: it.fileName || it.text || '文件',
          order: idx,
          ...(it.fileId !== null ? { fileId: it.fileId } : { fileId: null }),
          ...(it.fileName ? { fileName: it.fileName } : {}),
          ...(it.filePath ? { filePath: it.filePath } : {}),
          ...(it.text && it.fileName && it.text !== it.fileName ? { note: it.text } : {}),
        });
      });
    }

    if (noteItems.length) {
      const bid = nextMindmapId('b');
      nodes.push({ id: bid, parentId: 'root', title: '便签与要点', order: branchOrder++, color: 'amber' });
      noteItems.forEach((it, idx) => {
        const raw = it.text.trim();
        const firstLine = raw.split(/\r?\n/)[0]?.trim() ?? '';
        const title = firstLine ? firstLine.slice(0, 60) : '看板便签';
        const nid = nextMindmapId('n');
        itemToNodeId.set(it.id, nid);
        nodes.push({
          id: nid,
          parentId: bid,
          title,
          order: idx,
          ...(raw && (raw !== title || raw.includes('\n')) ? { note: raw } : {}),
        });
      });
    }

    if (kbItems.length) {
      const bid = nextMindmapId('b');
      nodes.push({ id: bid, parentId: 'root', title: '知识卡片', order: branchOrder++, color: 'violet' });
      kbItems.forEach((it, idx) => {
        const nid = nextMindmapId('n');
        itemToNodeId.set(it.id, nid);
        nodes.push({
          id: nid,
          parentId: bid,
          title: it.text.trim() || '知识条目',
          order: idx,
        });
      });
    }

    for (const edge of board.edges) {
      const fromId = itemToNodeId.get(edge.from);
      const toId = itemToNodeId.get(edge.to);
      if (!fromId || !toId || fromId === toId) continue;
      links.push({
        id: nextMindmapId('l'),
        fromId,
        toId,
        label: edge.label || edge.meta?.relationType || '',
        kind: edge.kind === 'synthesis' ? 'supports' : 'relates',
      });
    }
  }

  const title = cleanMapName(opts.name || defaultTitle);
  const data = normalizeMindmapData({ rootId: 'root', nodes, links, autoSyncMeta: true }, title);
  const now = Date.now();
  store.transaction(() => {
    store.db.run(
      'INSERT INTO mindmaps (name, description, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      [title, desc.slice(0, 400), JSON.stringify(data), now, now],
    );
  });
  const id = store.lastId();
  store.transaction(() => syncRefs(store, id, data));
  store.touch();
  return getMindmap(store, id)!;
}

export function formatMindmapMarkdown(rec: MindmapRecord, relations: ImplicitFileRelation[] = []): string {
  const { data } = rec;
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  const childrenMap = new Map<string, MindmapNode[]>();
  for (const n of data.nodes) {
    if (!n.parentId) continue;
    const arr = childrenMap.get(n.parentId) ?? [];
    arr.push(n);
    childrenMap.set(n.parentId, arr);
  }
  for (const arr of childrenMap.values()) arr.sort((a, b) => a.order - b.order);

  const lines: string[] = [`# ${rec.name}`, ''];
  if (rec.description) lines.push(`> ${rec.description}`, '');
  lines.push(`- 节点数：${rec.nodeCount} · 关联文件：${rec.fileCount}`, '');

  const walk = (node: MindmapNode, depth: number) => {
    const indent = '  '.repeat(depth);
    const metaTags: string[] = [];
    if (node.bindCategory) metaTags.push(`分类: ${node.bindCategory}`);
    if (node.bindTag) metaTags.push(`标签: ${node.bindTag}`);
    if (node.fileName || node.filePath) {
      const f = node.fileId ? rec.fileInfo[node.fileId] : undefined;
      if (node.fileId && f) {
        metaTags.push(`文件: \`${f.path || node.fileName}\``);
      } else {
        metaTags.push(`文件: \`${node.fileName || node.filePath}\` (已移出索引)`);
      }
    }
    const suffix = metaTags.length ? `  （${metaTags.join(' · ')}）` : '';
    const titleFmt = depth === 0 ? `**${node.title}**` : node.title;
    lines.push(`${indent}- ${titleFmt}${suffix}`);
    if (node.note) {
      for (const noteLine of node.note.split(/\r?\n/)) {
        if (noteLine.trim()) lines.push(`${indent}  > ${noteLine.trim()}`);
      }
    }
    for (const k of childrenMap.get(node.id) ?? []) {
      walk(k, depth + 1);
    }
  };

  const root = byId.get(data.rootId);
  if (root) {
    for (const child of childrenMap.get(root.id) ?? []) {
      walk(child, 0);
    }
  }

  if (data.links.length) {
    lines.push('', '## 手动跨分支关联', '');
    for (const lk of data.links) {
      const a = byId.get(lk.fromId)?.title ?? lk.fromId;
      const b = byId.get(lk.toId)?.title ?? lk.toId;
      const lbl = lk.label || lk.kind;
      lines.push(`- ${a} → ${b}（${lbl}）`);
    }
  }

  if (relations.length) {
    lines.push('', '## 自动发现的文件关联', '');
    const seen = new Set<string>();
    for (const rel of relations) {
      const f1 = rec.fileInfo[rel.fromFileId]?.name ?? `#${rel.fromFileId}`;
      const f2 = rec.fileInfo[rel.toFileId]?.name ?? `#${rel.toFileId}`;
      const line = `- ${f1} ↔ ${f2}：${rel.label}`;
      if (seen.has(line)) continue;
      seen.add(line);
      lines.push(line);
    }
  }

  lines.push('');
  return lines.join('\n');
}

export function searchMindmapNodes(store: Store, q: string, limit = 16): MindmapSearchHit[] {
  ensureMindmapSchema(store);
  const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];

  const rows = store.all<Row>('SELECT id, name, description, data_json FROM mindmaps ORDER BY updated_at DESC, id DESC');
  const out: MindmapSearchHit[] = [];

  for (const r of rows) {
    if (out.length >= limit) break;
    const mindmapId = Number(r.id);
    const mindmapName = String(r.name ?? '');
    const mapDesc = String(r.description ?? '');
    let data: MindmapData;
    try {
      data = normalizeMindmapData(JSON.parse(String(r.data_json ?? '')), mindmapName);
    } catch {
      continue;
    }

    for (const n of data.nodes) {
      if (out.length >= limit) break;
      const hay = [
        n.title,
        n.note ?? '',
        n.fileName ?? '',
        n.bindCategory ?? '',
        n.bindTag ?? '',
        n.id === data.rootId ? `${mindmapName} ${mapDesc}` : '',
      ].join(' ').toLowerCase();

      if (!terms.every((t) => hay.includes(t))) continue;

      let matchIn: MindmapSearchHit['matchIn'] = 'node';
      if (n.fileName && terms.some((t) => n.fileName!.toLowerCase().includes(t))) matchIn = 'file';
      else if (n.note && terms.some((t) => n.note!.toLowerCase().includes(t))) matchIn = 'note';
      else if (n.id === data.rootId && !terms.every((t) => n.title.toLowerCase().includes(t))) matchIn = 'map';

      out.push({
        mindmapId,
        mindmapName,
        nodeId: n.id,
        nodeTitle: n.title,
        fileId: typeof n.fileId === 'number' && n.fileId > 0 ? n.fileId : null,
        matchIn,
      });
    }
  }

  return out;
}

export function mindmapsForFile(store: Store, fileId: number): { id: number; name: string; nodeId: string }[] {
  ensureMindmapSchema(store);
  const rows = store.all<Row>(
    `SELECT r.mindmap_id, r.node_id, m.name
     FROM mindmap_file_refs r
     JOIN mindmaps m ON m.id = r.mindmap_id
     WHERE r.file_id = ?
     ORDER BY m.updated_at DESC, m.id DESC`,
    [fileId],
  );
  const seen = new Set<number>();
  const out: { id: number; name: string; nodeId: string }[] = [];
  for (const r of rows) {
    const id = Number(r.mindmap_id);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: String(r.name ?? ''), nodeId: String(r.node_id ?? '') });
  }
  return out;
}

export interface MindmapOrganizeRootPlan {
  rootId: number;
  rootLabel: string;
  rootMode: 'managed' | 'readonly';
  plan: Plan;
}

export interface MindmapOrganizePreview {
  planId: string;
  mindmapId: number;
  mindmapName: string;
  totalMoves: number;
  totalSkipped: number;
  totalUnchanged: number;
  rootPlans: MindmapOrganizeRootPlan[];
}
