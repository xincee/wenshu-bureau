import type { SqlValue } from 'sql.js';
import type { Store } from './store';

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
