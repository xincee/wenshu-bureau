import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MINDMAP_COLORS,
  MINDMAP_LINK_KINDS,
  ancestorBinding,
  collectDescendantIds,
  deleteSubtree,
  nextMindmapId,
  normalizeMindmapData,
  reparentNode,
  type ImplicitFileRelation,
  type MindmapData,
  type MindmapFileMeta,
  type MindmapGenerateMode,
  type MindmapGenerateOptions,
  type MindmapLink,
  type MindmapLinkKind,
  type MindmapNode,
  type MindmapOrganizePreview,
  type MindmapRecord,
} from '../core/mindmap';
import type { NewRule } from '../core/rules';
import { api, fmtDate, thumbUrl, type AppState, type FileRow, type KbEntry } from './api';
import { canDrop, idsFromDrop, setDragIds } from './dnd';
import { useLocale } from './i18n';
import { attempt, confirmDialog, Icon, Modal, openContextMenu, promptDialog, toast, type MenuItem } from './ui';

const NODE_W = 208;
const H_GAP = 64;
const V_GAP = 16;
const MM_DRAG_MIME = 'application/x-mm-node';
const MM_DRAG_MULTI_MIME = 'application/x-mm-nodes';

function toRelativeDisplay(rootPath: string, fullPath: string): string {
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

const SVG_NAMED_ACCENTS: Record<string, string> = {
  blue: 'royalblue',
  green: 'mediumseagreen',
  amber: 'darkorange',
  rose: 'crimson',
  violet: 'mediumpurple',
};

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function truncateSvgText(s: string, maxChars: number): string {
  return s.length > maxChars ? `${s.slice(0, maxChars - 1)}…` : s;
}

function nodeIconName(n: MindmapNode, isRoot: boolean, meta?: MindmapFileMeta): string {
  if (n.fileId || n.fileName) {
    if (meta?.kind === 'video') return 'video';
    if (meta?.kind === 'image') return 'image';
    if (meta?.kind === 'doc' || meta?.kind === 'document') return 'word';
    if (meta?.kind === 'sheet') return 'grid';
    return 'file';
  }
  return isRoot ? 'mindmap' : 'layers';
}

function buildBranchRelativePath(data: MindmapData, nodeId: string): string {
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

interface LayoutNode {
  node: MindmapNode;
  x: number;
  y: number;
  w: number;
  h: number;
}

function nodeHeight(n: MindmapNode): number {
  const hasChips = Boolean(n.fileId || n.fileName || n.bindCategory || n.bindTag || n.note);
  return hasChips ? 64 : 44;
}

function computeTreeLayout(data: MindmapData): { nodes: LayoutNode[]; width: number; height: number } {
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

export function MindMapView({
  state,
  initialId,
  initialNodeId,
  privacyMode = false,
  onPreviewFile,
  onLocateFile,
  onOpenBatches,
  onSaveToKb,
  onOpenKbEntry,
  onPackFiles,
  onChanged,
}: {
  state: AppState;
  initialId?: number;
  initialNodeId?: string;
  privacyMode?: boolean;
  onPreviewFile: (id: number) => void;
  onLocateFile: (id: number, name: string) => void;
  onOpenBatches?: () => void;
  onSaveToKb?: (mindmapId: number, nodeId: string) => void;
  onOpenKbEntry?: (entryId: number) => void;
  onPackFiles?: (fileIds: number[], defaultTitle?: string) => void;
  onChanged: () => Promise<void> | void;
}) {
  const { bi } = useLocale();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sideTab, setSideTab] = useState<'maps' | 'pool'>('maps');
  const [poolMode, setPoolMode] = useState<'inbox' | 'uncat'>('inbox');
  const [poolQ, setPoolQ] = useState('');
  const [poolFiles, setPoolFiles] = useState<FileRow[]>([]);
  const [searchQ, setSearchQ] = useState('');
  const [matchIdx, setMatchIdx] = useState(0);
  const [activeId, setActiveId] = useState<number | null>(() => initialId ?? state.mindmaps[0]?.id ?? null);
  const [record, setRecord] = useState<MindmapRecord | null>(null);
  const [draft, setDraft] = useState<MindmapData | null>(null);
  const [past, setPast] = useState<MindmapData[]>([]);
  const [future, setFuture] = useState<MindmapData[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [linkFromId, setLinkFromId] = useState<string | null>(null);
  const [showImplicit, setShowImplicit] = useState(true);
  const [implicit, setImplicit] = useState<ImplicitFileRelation[]>([]);
  const [linkedKb, setLinkedKb] = useState<KbEntry[]>([]);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [organizePreview, setOrganizePreview] = useState<MindmapOrganizePreview | null>(null);
  const [linkDialog, setLinkDialog] = useState<{ fromId: string; toId: string } | null>(null);
  const [focusNonce, setFocusNonce] = useState(0);
  const pendingFocusRef = useRef<string | null>(initialNodeId ?? null);

  const [vp, setVp] = useState({ x: 0, y: 0, scale: 1 });
  const [panning, setPanning] = useState(false);
  const panRef = useRef<{ pointerId: number; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef<{ id: number; data: MindmapData } | null>(null);

  useEffect(() => {
    if (initialId) setActiveId(initialId);
  }, [initialId]);

  useEffect(() => {
    if (initialNodeId) {
      pendingFocusRef.current = initialNodeId;
      setFocusNonce((n) => n + 1);
    }
  }, [initialNodeId, initialId]);

  useEffect(() => {
    if (activeId === null) {
      if (state.mindmaps[0]) setActiveId(state.mindmaps[0].id);
      return;
    }
    if (state.mindmaps.length && !state.mindmaps.some((m) => m.id === activeId) && record?.id !== activeId) {
      setActiveId(state.mindmaps[0]?.id ?? null);
    }
  }, [state.mindmaps, activeId, record?.id]);

  useEffect(() => {
    if (sideTab !== 'pool') return;
    let live = true;
    void api
      .query({
        view: poolMode === 'inbox' ? 'inbox' : undefined,
        category: poolMode === 'uncat' ? null : undefined,
        q: poolQ.trim() || undefined,
        sort: 'mtime_desc',
        allVersions: true,
        content: false,
        limit: 80,
      })
      .then((list) => {
        if (live) setPoolFiles(list);
      })
      .catch(() => {
        if (live) setPoolFiles([]);
      });
    return () => {
      live = false;
    };
  }, [sideTab, poolMode, poolQ, state.counts.inbox, state.counts.uncategorized, record?.updatedAt]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'f') return;
      if (attachOpen || generateOpen || organizePreview || linkDialog) return;
      e.preventDefault();
      e.stopPropagation();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [attachOpen, generateOpen, organizePreview, linkDialog]);

  const flushSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = dirtyRef.current;
    if (!pending) return;
    dirtyRef.current = null;
    try {
      const saved = await api.mindmapSave(pending.id, { data: pending.data });
      setRecord((cur) => (cur && cur.id === pending.id ? saved : cur));
      onChanged();
    } catch (e) {
      toast(String(e instanceof Error ? e.message : e), 'error');
    }
  }, [onChanged]);

  useEffect(() => () => { void flushSave(); }, [flushSave]);

  const loadMap = useCallback(async (id: number) => {
    await flushSave();
    const rec = await api.mindmapGet(id);
    setRecord(rec);
    setDraft(rec?.data ?? null);
    setPast([]);
    setFuture([]);
    setSelectedId(rec?.data.rootId ?? null);
    setSelectedIds(rec?.data.rootId ? [rec.data.rootId] : []);
    setEditingId(null);
    setLinkFromId(null);
    setVp({ x: 0, y: 0, scale: 1 });
  }, [flushSave]);

  useEffect(() => {
    if (!activeId) {
      setRecord(null);
      setDraft(null);
      return;
    }
    void loadMap(activeId);
  }, [activeId, loadMap]);

  const fileIdsKey = useMemo(() => {
    if (!draft) return '';
    return [...new Set(draft.nodes.map((n) => n.fileId).filter((x): x is number => typeof x === 'number' && x > 0))]
      .sort((a, b) => a - b)
      .join(',');
  }, [draft]);

  useEffect(() => {
    if (!fileIdsKey) {
      setImplicit([]);
      return;
    }
    const ids = fileIdsKey.split(',').map(Number);
    let active = true;
    void api.mindmapDetectRelations(ids, { excludePersonal: privacyMode })
      .then((list) => { if (active) setImplicit(list); })
      .catch(() => { if (active) setImplicit([]); });
    return () => { active = false; };
  }, [fileIdsKey, privacyMode]);

  const applyData = useCallback((nextRaw: MindmapData, pushUndo = true) => {
    if (!activeId || !draft) return;
    const next = normalizeMindmapData(nextRaw, record?.name ?? '思维导图');
    if (pushUndo) {
      setPast((p) => [...p.slice(-39), draft]);
      setFuture([]);
    }
    setDraft(next);
    dirtyRef.current = { id: activeId, data: next };
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => { void flushSave(); }, 250);
  }, [activeId, draft, record?.name, flushSave]);

  const undo = useCallback(() => {
    if (!past.length || !draft || !activeId) return;
    const prev = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [draft, ...f]);
    setDraft(prev);
    dirtyRef.current = { id: activeId, data: prev };
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => { void flushSave(); }, 200);
  }, [past, draft, activeId, flushSave]);

  const redo = useCallback(() => {
    if (!future.length || !draft || !activeId) return;
    const [next, ...rest] = future;
    setFuture(rest);
    setPast((p) => [...p, draft]);
    setDraft(next);
    dirtyRef.current = { id: activeId, data: next };
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => { void flushSave(); }, 200);
  }, [future, draft, activeId, flushSave]);

  const layout = useMemo(() => (draft ? computeTreeLayout(draft) : { nodes: [], width: 480, height: 400 }), [draft]);
  const posById = useMemo(() => new Map(layout.nodes.map((ln) => [ln.node.id, ln])), [layout]);
  const nodeMap = useMemo(() => new Map((draft?.nodes ?? []).map((n) => [n.id, n])), [draft]);
  const childCountMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of draft?.nodes ?? []) {
      if (n.parentId) m.set(n.parentId, (m.get(n.parentId) ?? 0) + 1);
    }
    return m;
  }, [draft]);

  const fileNodeCount = useMemo(() => {
    const m = new Map<number, number>();
    for (const n of draft?.nodes ?? []) {
      if (typeof n.fileId === 'number' && n.fileId > 0) {
        m.set(n.fileId, (m.get(n.fileId) ?? 0) + 1);
      }
    }
    return m;
  }, [draft]);

  const selectSingle = useCallback((id: string | null) => {
    setSelectedId(id);
    setSelectedIds(id ? [id] : []);
  }, []);

  const selectedNode = selectedId ? nodeMap.get(selectedId) ?? null : null;

  useEffect(() => {
    const fid = selectedNode?.fileId;
    if (!fid) {
      setLinkedKb([]);
      return;
    }
    let alive = true;
    void api.kbForFile(fid).then((list) => {
      if (!alive) return;
      setLinkedKb(privacyMode ? list.filter((e) => e.owner !== 'personal') : list);
    }).catch(() => {
      if (alive) setLinkedKb([]);
    });
    return () => { alive = false; };
  }, [selectedNode?.fileId, privacyMode, record?.updatedAt]);

  const matchIds = useMemo(() => {
    const term = searchQ.trim().toLowerCase();
    if (!term || !draft) return [];
    const hits: string[] = [];
    for (const n of draft.nodes) {
      const meta = n.fileId ? record?.fileInfo[n.fileId] : undefined;
      const hay = [
        n.title,
        n.note ?? '',
        n.fileName ?? '',
        n.bindCategory ?? '',
        n.bindTag ?? '',
        meta?.category ?? '',
        ...(meta?.tags ?? []),
      ]
        .join(' ')
        .toLowerCase();
      if (hay.includes(term)) hits.push(n.id);
    }
    return hits;
  }, [searchQ, draft, record?.fileInfo]);

  const matchSet = useMemo(() => new Set(matchIds), [matchIds]);
  const safeMatchIdx = matchIds.length ? ((matchIdx % matchIds.length) + matchIds.length) % matchIds.length : 0;
  const activeMatchId = matchIds[safeMatchIdx] ?? null;

  const focusSearchMatch = useCallback((nextIdx: number) => {
    if (!matchIds.length) return;
    const norm = ((nextIdx % matchIds.length) + matchIds.length) % matchIds.length;
    const targetId = matchIds[norm];
    setMatchIdx(norm);
    pendingFocusRef.current = targetId;
    setFocusNonce((v) => v + 1);
  }, [matchIds]);

  const saveBranchAsRule = useCallback(async (branchNode: MindmapNode) => {
    if (!draft) return;
    const eff = ancestorBinding(draft, branchNode.id);
    const folder = buildBranchRelativePath(draft, branchNode.id);
    const actions: NewRule['actions'] = [];
    if (eff.bindCategory) actions.push({ type: 'setCategory', category: eff.bindCategory });
    if (eff.bindTag) actions.push({ type: 'addTags', tags: [eff.bindTag] });
    if (folder) actions.push({ type: 'organize', folder, keepFolder: false });
    if (!actions.length) {
      toast(bi('请先为该分支命名或绑定分类/标签再生成规则', 'Bind a category/tag or use a subfolder branch first'), 'info');
      return;
    }
    const conditions: NewRule['conditions'] =
      branchNode.id !== draft.rootId
        ? [{ type: 'name', op: 'contains', value: branchNode.title }]
        : eff.bindCategory
          ? [{ type: 'category', op: 'is', value: eff.bindCategory }]
          : [];
    if (!conditions.length) {
      toast(bi('缺少可用匹配条件，请选择具体分支节点', 'Select a specific branch node to derive conditions'), 'info');
      return;
    }
    const defaultName = bi(`导图分支：${branchNode.title}`, `Mind Map: ${branchNode.title}`);
    const ruleName = await promptDialog(
      bi('将分支沉淀为自动规则', 'Save Branch as Auto Rule'),
      bi('规则名称（后续新文件命中关键字将自动归类并加入整理队列）', 'Rule name (auto-applied to newly indexed matching files)'),
      defaultName,
    );
    if (!ruleName) return;
    const rule: NewRule = {
      name: ruleName,
      enabled: true,
      trigger: { type: 'indexed' },
      match: 'all',
      conditions,
      actions,
    };
    const saved = await attempt(() => api.saveRule(rule), bi(`已创建自动规则「${ruleName}」`, `Created auto rule "${ruleName}"`));
    if (saved) await onChanged();
  }, [draft, bi, onChanged]);

  const createNewMap = async () => {
    const name = await promptDialog(
      bi('新建文件思维导图', 'New File Mind Map'),
      bi('导图主题名称（例如：RY26-0832 订单证据链、Q4 展品资料树）', 'Map title (e.g. Order RY26-0832 Logic Tree)'),
    );
    if (!name) return;
    await flushSave();
    const created = await attempt(() => api.mindmapCreate(name, ''), bi(`已创建「${name}」`, `Created "${name}"`));
    if (created) {
      await onChanged();
      setActiveId(created.id);
    }
  };

  const renameCurrentMap = async (id: number, currentName: string) => {
    const name = await promptDialog(bi('重命名导图', 'Rename Mind Map'), bi('新名称', 'New Name'), currentName);
    if (!name || name === currentName) return;
    await flushSave();
    const saved = await attempt(() => api.mindmapSave(id, { name }), bi('已重命名', 'Renamed'));
    if (saved) {
      if (activeId === id) {
        setRecord(saved);
        setDraft(saved.data);
      }
      onChanged();
    }
  };

  const deleteMap = async (id: number, name: string) => {
    const ok = await confirmDialog(
      bi('删除思维导图', 'Delete Mind Map'),
      bi(`确定删除导图「${name}」？导图中的节点移除不会删除硬盘上的任何原文件。`, `Delete "${name}"? Original files on disk are never touched.`),
      bi('删除导图', 'Delete'),
      true,
    );
    if (!ok) return;
    dirtyRef.current = null;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    await attempt(() => api.mindmapDelete(id), bi('已删除导图', 'Mind map deleted'));
    onChanged();
    if (activeId === id) setActiveId(state.mindmaps.find((m) => m.id !== id)?.id ?? null);
  };

  const startEdit = (n: MindmapNode) => {
    selectSingle(n.id);
    setEditingId(n.id);
    setEditText(n.title);
  };

  const commitRename = () => {
    if (!editingId || !draft) return;
    const clean = editText.trim();
    const targetId = editingId;
    setEditingId(null);
    if (!clean) return;
    const cur = nodeMap.get(targetId);
    if (!cur || cur.title === clean) return;
    applyData({
      ...draft,
      nodes: draft.nodes.map((n) => (n.id === targetId ? { ...n, title: clean } : n)),
    });
  };

  const addChild = useCallback((parentId: string) => {
    if (!draft) return;
    const id = nextMindmapId('n');
    const siblings = draft.nodes.filter((n) => n.parentId === parentId);
    const title = bi('新分支节点', 'New Node');
    const nextNodes = draft.nodes.map((n) => (n.id === parentId && n.collapsed ? { ...n, collapsed: false } : n));
    nextNodes.push({ id, parentId, title, order: siblings.length });
    applyData({ ...draft, nodes: nextNodes });
    selectSingle(id);
    setEditingId(id);
    setEditText(title);
  }, [draft, applyData, selectSingle, bi]);

  const addSibling = useCallback((nodeId: string) => {
    if (!draft) return;
    const target = nodeMap.get(nodeId);
    if (!target) return;
    if (!target.parentId) {
      addChild(target.id);
      return;
    }
    const parentId = target.parentId;
    const siblings = draft.nodes.filter((n) => n.parentId === parentId).sort((a, b) => a.order - b.order);
    const idx = siblings.findIndex((s) => s.id === nodeId);
    const id = nextMindmapId('n');
    const title = bi('同级节点', 'Sibling Node');
    const inserted: MindmapNode = { id, parentId, title, order: idx + 1 };
    const updatedSiblings = [...siblings.slice(0, idx + 1), inserted, ...siblings.slice(idx + 1)].map((n, i) => ({ ...n, order: i }));
    const sibMap = new Map(updatedSiblings.map((n) => [n.id, n]));
    const nextNodes = draft.nodes.map((n) => sibMap.get(n.id) ?? n);
    nextNodes.push(inserted);
    applyData({ ...draft, nodes: nextNodes });
    selectSingle(id);
    setEditingId(id);
    setEditText(title);
  }, [draft, nodeMap, applyData, addChild, selectSingle, bi]);

  const removeNode = useCallback((nodeId: string) => {
    if (!draft || nodeId === draft.rootId) return;
    const node = nodeMap.get(nodeId);
    const next = deleteSubtree(draft, nodeId);
    applyData(next);
    selectSingle(node?.parentId ?? draft.rootId);
    toast(bi('已从导图移除（硬盘原文件未动）', 'Removed from mind map (disk file untouched)'), 'info');
  }, [draft, nodeMap, applyData, selectSingle, bi]);

  const removeSelectedNodes = useCallback((ids: string[]) => {
    if (!draft) return;
    const unique = [...new Set(ids.filter((id) => id !== draft.rootId && nodeMap.has(id)))];
    if (!unique.length) return;
    if (unique.length === 1) {
      removeNode(unique[0]);
      return;
    }
    let next = draft;
    for (const id of unique) {
      if (next.nodes.some((n) => n.id === id)) {
        next = deleteSubtree(next, id);
      }
    }
    applyData(next);
    selectSingle(draft.rootId);
    toast(bi(`已移除 ${unique.length} 个分支（硬盘原文件未动）`, `Removed ${unique.length} branch(es) (disk files untouched)`), 'info');
  }, [draft, nodeMap, removeNode, applyData, selectSingle, bi]);

  const syncMetadataForBranch = useCallback(async (fileIds: number[], branchNodeId: string, dataSnap: MindmapData) => {
    const cleanIds = [...new Set(fileIds.filter((x) => x > 0))];
    if (!cleanIds.length || dataSnap.autoSyncMeta === false || !activeId) return;
    const { bindCategory, bindTag } = ancestorBinding(dataSnap, branchNodeId);
    if (!bindCategory && !bindTag) return;
    const parts: string[] = [];
    if (bindCategory) {
      await api.setCategory(cleanIds, bindCategory);
      parts.push(`${bi('分类', 'Category')}: ${bindCategory}`);
    }
    if (bindTag) {
      await api.addTags(cleanIds, [bindTag]);
      parts.push(`${bi('标签', 'Tag')}: ${bindTag}`);
    }
    const fresh = await api.mindmapGet(activeId);
    if (fresh) setRecord(fresh);
    onChanged();
    toast(bi(`已按分支同步 ${cleanIds.length} 个文件的${parts.join('、')}`, `Synced ${parts.join(', ')} for ${cleanIds.length} file(s)`), 'ok');
  }, [activeId, bi, onChanged]);

  const moveNodesToParent = useCallback(async (nodeIds: string[], targetParentId: string) => {
    if (!draft) return;
    const selectedSet = new Set(nodeIds.filter((id) => id !== draft.rootId && id !== targetParentId && nodeMap.has(id)));
    if (!selectedSet.size) return;

    // Only move top-most selected nodes (skip nodes whose ancestor is also selected)
    const rootsToMove: string[] = [];
    for (const id of selectedSet) {
      let cur = nodeMap.get(id)?.parentId ?? null;
      let ancestorSelected = false;
      const seen = new Set<string>();
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        if (selectedSet.has(cur)) {
          ancestorSelected = true;
          break;
        }
        cur = nodeMap.get(cur)?.parentId ?? null;
      }
      if (!ancestorSelected) rootsToMove.push(id);
    }

    let next = draft;
    const movedTopIds: string[] = [];
    const movedFileIds: number[] = [];
    for (const id of rootsToMove) {
      const sub = collectDescendantIds(next, id);
      if (sub.has(targetParentId)) continue;
      const updated = reparentNode(next, id, targetParentId);
      if (updated === next) continue;
      next = updated;
      movedTopIds.push(id);
      for (const sid of sub) {
        const fid = nodeMap.get(sid)?.fileId;
        if (typeof fid === 'number' && fid > 0) movedFileIds.push(fid);
      }
    }
    if (!movedTopIds.length) return;
    applyData(next);
    setSelectedId(movedTopIds[0]);
    setSelectedIds(movedTopIds);
    if (movedFileIds.length) {
      await syncMetadataForBranch(movedFileIds, targetParentId, next);
    }
  }, [draft, nodeMap, applyData, syncMetadataForBranch]);

  const moveNodeToParent = useCallback(async (nodeId: string, targetParentId: string) => {
    await moveNodesToParent([nodeId], targetParentId);
  }, [moveNodesToParent]);

  const attachFilesUnderNode = useCallback(async (fileIds: number[], targetParentId: string) => {
    if (!activeId || !draft || !fileIds.length) return;
    await flushSave();
    const res = await attempt(() => api.mindmapAddFiles(activeId, fileIds, targetParentId));
    if (!res) return;
    setRecord(res.record);
    setDraft(res.record.data);
    setPast([]);
    setFuture([]);
    if (res.nodeIds[0]) {
      setSelectedId(res.nodeIds[0]);
      setSelectedIds(res.nodeIds);
    }
    onChanged();
    if (res.added > 0) {
      await syncMetadataForBranch(fileIds, targetParentId, res.record.data);
    } else {
      toast(bi('这些文件已在该分支下', 'Files already exist under this branch'), 'info');
    }
  }, [activeId, draft, flushSave, onChanged, syncMetadataForBranch, bi]);

  const handleFileDrop = useCallback((e: React.DragEvent, targetParentId: string) => {
    void idsFromDrop(e, { expandFolders: true }).then((r) => {
      if (r.missing.length) {
        toast(
          bi(
            `${r.missing.length} 个拖入项未在 Vektor 索引中，已跳过（请先在设置中关联对应文件夹）`,
            `${r.missing.length} dropped item(s) are not indexed in Vektor and were skipped`,
          ),
          'info',
        );
      }
      if (r.ids.length) void attachFilesUnderNode(r.ids, targetParentId);
    });
  }, [attachFilesUnderNode, bi]);

  const fitCanvas = useCallback(() => {
    const el = viewportRef.current;
    if (!el || !layout.nodes.length) return;
    const rect = el.getBoundingClientRect();
    const pad = 40;
    const xs = layout.nodes.map((n) => n.x);
    const ys = layout.nodes.map((n) => n.y);
    const x2s = layout.nodes.map((n) => n.x + n.w);
    const y2s = layout.nodes.map((n) => n.y + n.h);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...x2s);
    const maxY = Math.max(...y2s);
    const cw = Math.max(200, maxX - minX);
    const ch = Math.max(150, maxY - minY);
    const scale = Math.max(0.4, Math.min(1.25, Math.min((rect.width - pad * 2) / cw, (rect.height - pad * 2) / ch)));
    setVp({
      scale,
      x: (rect.width - cw * scale) / 2 - minX * scale,
      y: (rect.height - ch * scale) / 2 - minY * scale,
    });
  }, [layout]);

  const onViewportKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!draft || editingId || attachOpen || linkDialog || generateOpen || organizePreview) return;
    const tgt = e.target as HTMLElement;
    if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    const curId = selectedId ?? draft.rootId;
    const cur = nodeMap.get(curId);
    if (!cur) return;

    if (e.key === 'Tab') {
      e.preventDefault();
      addChild(cur.id);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      addSibling(cur.id);
    } else if (e.key === 'F2') {
      e.preventDefault();
      startEdit(cur);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && (selectedIds.some((id) => id !== draft.rootId) || cur.id !== draft.rootId)) {
      e.preventDefault();
      const targets = selectedIds.filter((id) => id !== draft.rootId);
      if (targets.length) removeSelectedNodes(targets);
      else removeNode(cur.id);
    } else if (e.key === ' ' && cur.fileId) {
      e.preventDefault();
      onPreviewFile(cur.fileId);
    } else if (e.key === 'Escape' && linkFromId) {
      e.preventDefault();
      setLinkFromId(null);
    } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const children = draft.nodes.filter((n) => n.parentId === cur.id).sort((a, b) => a.order - b.order);
      const siblings = cur.parentId ? draft.nodes.filter((n) => n.parentId === cur.parentId).sort((a, b) => a.order - b.order) : [];
      if (e.key === 'ArrowLeft' && cur.parentId) selectSingle(cur.parentId);
      else if (e.key === 'ArrowRight' && children.length && !cur.collapsed) selectSingle(children[0].id);
      else if (e.key === 'ArrowUp' && siblings.length) {
        const idx = siblings.findIndex((s) => s.id === cur.id);
        if (idx > 0) selectSingle(siblings[idx - 1].id);
      } else if (e.key === 'ArrowDown' && siblings.length) {
        const idx = siblings.findIndex((s) => s.id === cur.id);
        if (idx >= 0 && idx < siblings.length - 1) selectSingle(siblings[idx + 1].id);
      }
    }
  };

  // Precompute cross-branch implicit arcs connecting layout nodes
  const implicitArcs = useMemo(() => {
    if (!showImplicit || !draft || !implicit.length) return [];
    const nodesByFile = new Map<number, LayoutNode[]>();
    for (const ln of layout.nodes) {
      if (!ln.node.fileId) continue;
      const arr = nodesByFile.get(ln.node.fileId) ?? [];
      arr.push(ln);
      nodesByFile.set(ln.node.fileId, arr);
    }
    const arcs: { key: string; from: LayoutNode; to: LayoutNode; rel: ImplicitFileRelation }[] = [];
    for (const rel of implicit) {
      const a = nodesByFile.get(rel.fromFileId)?.[0];
      const b = nodesByFile.get(rel.toFileId)?.[0];
      if (!a || !b || a.node.id === b.node.id) continue;
      arcs.push({ key: `${rel.fromFileId}-${rel.toFileId}-${rel.kind}-${rel.label}`, from: a, to: b, rel });
    }
    return arcs;
  }, [showImplicit, draft, implicit, layout.nodes]);

  const linkKindLabel = (k: MindmapLinkKind) => {
    switch (k) {
      case 'depends': return bi('前置依赖', 'Depends On');
      case 'supports': return bi('支撑证据', 'Supports');
      case 'conflicts': return bi('矛盾冲突', 'Conflicts');
      case 'next': return bi('下一步', 'Next Step');
      default: return bi('逻辑关联', 'Relates');
    }
  };

  const selectedFileMeta = selectedNode?.fileId ? record?.fileInfo[selectedNode.fileId] : undefined;
  const possibleParents = useMemo(() => {
    if (!draft || !selectedNode || selectedNode.id === draft.rootId) return [];
    const forbidden = collectDescendantIds(draft, selectedNode.id);
    return draft.nodes.filter((n) => !forbidden.has(n.id));
  }, [draft, selectedNode]);

  // Center & expand ancestors whenever jumping directly to a searched node
  useEffect(() => {
    const targetId = pendingFocusRef.current;
    if (!targetId || !draft || !record || record.id !== activeId) return;
    if (!nodeMap.has(targetId)) {
      pendingFocusRef.current = null;
      return;
    }
    const collapsedAncestors = new Set<string>();
    let cur = nodeMap.get(targetId)?.parentId ?? null;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const anc = nodeMap.get(cur);
      if (!anc) break;
      if (anc.collapsed) collapsedAncestors.add(anc.id);
      cur = anc.parentId;
    }
    if (collapsedAncestors.size) {
      setDraft((prev) => (prev
        ? { ...prev, nodes: prev.nodes.map((n) => (collapsedAncestors.has(n.id) ? { ...n, collapsed: false } : n)) }
        : prev));
      return;
    }
    const ln = posById.get(targetId);
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!ln || !rect || rect.width < 10) return;
    selectSingle(targetId);
    setVp((curVp) => {
      const scale = Math.max(0.85, Math.min(1.15, curVp.scale));
      return {
        scale,
        x: Math.round(rect.width / 2 - (ln.x + ln.w / 2) * scale),
        y: Math.round(rect.height / 2 - (ln.y + ln.h / 2) * scale),
      };
    });
    pendingFocusRef.current = null;
  }, [draft, record, activeId, nodeMap, posById, focusNonce]);

  const buildStandaloneSvg = useCallback((): string => {
    if (!draft || !layout.nodes.length) throw new Error(bi('当前导图为空', 'Mind map is empty'));
    const cs = viewportRef.current ? getComputedStyle(viewportRef.current) : null;
    const cssVar = (prop: string, fallback: string) => cs?.getPropertyValue(prop).trim() || fallback;
    const bgCol = cssVar('--bg', 'white');
    const panelCol = cssVar('--raised', cssVar('--panel', 'whitesmoke'));
    const textCol = cssVar('--text', 'black');
    const mutedCol = cssVar('--muted', 'dimgray');
    const lineCol = cssVar('--line', 'silver');
    const primaryCol = cssVar('--primary', 'steelblue');
    const primarySoft = cssVar('--primary-soft', 'aliceblue');
    const warnCol = cssVar('--warn', 'crimson');

    const pad = 48;
    const minX = Math.min(...layout.nodes.map((n) => n.x)) - pad;
    const minY = Math.min(...layout.nodes.map((n) => n.y)) - pad - 24;
    const maxX = Math.max(...layout.nodes.map((n) => n.x + n.w)) + pad;
    const maxY = Math.max(...layout.nodes.map((n) => n.y + n.h)) + pad + (implicitArcs.length ? 48 : 0);
    const w = Math.max(400, Math.round(maxX - minX));
    const h = Math.max(260, Math.round(maxY - minY));
    const parts: string[] = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${Math.round(minX)} ${Math.round(minY)} ${w} ${h}">`,
      `<rect x="${Math.round(minX)}" y="${Math.round(minY)}" width="${w}" height="${h}" fill="${escapeXml(bgCol)}" />`,
      `<text x="${Math.round(minX + 18)}" y="${Math.round(minY + 26)}" fill="${escapeXml(mutedCol)}" font-size="12" font-family="system-ui, sans-serif">${escapeXml(record?.name ?? draft.nodes[0]?.title ?? 'Vektor')} · ${escapeXml(bi('Vektor 文件思维导图', 'Vektor File Mind Map'))}</text>`,
    ];

    for (const ln of layout.nodes) {
      if (!ln.node.parentId) continue;
      const p = posById.get(ln.node.parentId);
      if (!p) continue;
      const x1 = p.x + p.w;
      const y1 = p.y + p.h / 2;
      const x2 = ln.x;
      const y2 = ln.y + ln.h / 2;
      const cx = (x1 + x2) / 2;
      parts.push(`<path d="M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}" fill="none" stroke="${escapeXml(mutedCol)}" stroke-opacity="0.55" stroke-width="2" />`);
    }

    for (const lk of draft.links) {
      const a = posById.get(lk.fromId);
      const b = posById.get(lk.toId);
      if (!a || !b) continue;
      const x1 = a.x + a.w / 2;
      const y1 = a.y + (a.y <= b.y ? a.h : 0);
      const x2 = b.x + b.w / 2;
      const y2 = b.y + (b.y >= a.y ? 0 : b.h);
      const arch = Math.min(140, 48 + Math.abs(x2 - x1) * 0.18);
      const cy = Math.min(y1, y2) - arch;
      const mx = 0.25 * x1 + 0.5 * ((x1 + x2) / 2) + 0.25 * x2;
      const my = 0.25 * y1 + 0.5 * cy + 0.25 * y2;
      const stroke = lk.kind === 'conflicts' ? warnCol : lk.kind === 'depends' ? 'deepskyblue' : primaryCol;
      parts.push(`<path d="M ${x1} ${y1} Q ${(x1 + x2) / 2} ${cy}, ${x2} ${y2}" fill="none" stroke="${escapeXml(stroke)}" stroke-width="2" stroke-dasharray="6 4" />`);
      parts.push(`<text x="${Math.round(mx)}" y="${Math.round(my)}" text-anchor="middle" fill="${escapeXml(textCol)}" font-size="11" font-family="system-ui, sans-serif">${escapeXml(lk.label || linkKindLabel(lk.kind))}</text>`);
    }

    for (const arc of implicitArcs) {
      const x1 = arc.from.x + arc.from.w / 2;
      const y1 = arc.from.y + arc.from.h;
      const x2 = arc.to.x + arc.to.w / 2;
      const y2 = arc.to.y + arc.to.h;
      const cy = Math.max(y1, y2) + 56;
      const mx = 0.25 * x1 + 0.5 * ((x1 + x2) / 2) + 0.25 * x2;
      const my = 0.25 * y1 + 0.5 * cy + 0.25 * y2;
      const stroke = arc.rel.kind === 'order' ? 'deepskyblue' : arc.rel.kind === 'version' ? 'mediumpurple' : 'darkorange';
      parts.push(`<path d="M ${x1} ${y1} Q ${(x1 + x2) / 2} ${cy}, ${x2} ${y2}" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-dasharray="3 4" opacity="0.8" />`);
      parts.push(`<text x="${Math.round(mx)}" y="${Math.round(my + 4)}" text-anchor="middle" fill="${escapeXml(mutedCol)}" font-size="10.5" font-family="system-ui, sans-serif">${escapeXml(arc.rel.label)}</text>`);
    }

    for (const ln of layout.nodes) {
      const n = ln.node;
      const isRoot = n.id === draft.rootId;
      const fill = isRoot ? primarySoft : panelCol;
      const stroke = isRoot ? primaryCol : lineCol;
      const metaBits: string[] = [];
      if (n.fileName) metaBits.push(n.fileId ? 'FILE' : 'MISSING');
      if (n.bindCategory) metaBits.push(n.bindCategory);
      if (n.bindTag) metaBits.push(`#${n.bindTag}`);
      parts.push(`<rect x="${ln.x}" y="${ln.y}" width="${ln.w}" height="${ln.h}" rx="10" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="1.5" />`);
      if (n.color && SVG_NAMED_ACCENTS[n.color]) {
        parts.push(`<rect x="${ln.x}" y="${ln.y + 4}" width="4" height="${ln.h - 8}" rx="2" fill="${SVG_NAMED_ACCENTS[n.color]}" />`);
      }
      const titleY = metaBits.length ? ln.y + 22 : ln.y + ln.h / 2 + 4;
      parts.push(`<text x="${ln.x + 12}" y="${titleY}" fill="${escapeXml(textCol)}" font-size="13" font-weight="${isRoot ? 700 : 500}" font-family="system-ui, sans-serif">${escapeXml(truncateSvgText(n.title, 22))}</text>`);
      if (metaBits.length) {
        parts.push(`<text x="${ln.x + 12}" y="${ln.y + 44}" fill="${escapeXml(mutedCol)}" font-size="10.5" font-family="system-ui, sans-serif">${escapeXml(truncateSvgText(metaBits.join(' · '), 28))}</text>`);
      }
    }
    parts.push('</svg>');
    return parts.join('\n');
  }, [draft, layout, record?.name, implicitArcs, posById, linkKindLabel, bi]);

  const exportMarkdown = async () => {
    if (!activeId) return;
    await flushSave();
    const res = await attempt(() => api.mindmapExportMd(activeId, { excludePersonal: privacyMode }));
    if (res?.file) toast(bi(`已导出大纲：${res.file}`, `Exported outline: ${res.file}`), 'ok');
  };

  const exportSvg = async () => {
    if (!activeId) return;
    await flushSave();
    const res = await attempt(() => api.mindmapExportSvg(activeId, buildStandaloneSvg()));
    if (res?.file) toast(bi(`已导出 SVG：${res.file}`, `Exported SVG: ${res.file}`), 'ok');
  };

  const openOrganizeFolders = async () => {
    if (!activeId) return;
    await flushSave();
    const prev = await attempt(() => api.mindmapPlanOrganize(activeId));
    if (prev) setOrganizePreview(prev);
  };

  return (
    <div className="mm-shell" data-testid="mindmap-view">
      {sidebarOpen && (
        <aside className="mm-sidebar" data-testid="mm-sidebar">
          <div className="mm-side-head">
            <h3>{bi('文件思维导图', 'File Mind Maps')}</h3>
            <div className="mm-side-btns">
              <button type="button" className="btn btn-xs" onClick={() => setGenerateOpen(true)} data-testid="mm-auto-build" title={bi('按分类 / 文件夹 / 订单 / 看板一键生成', 'Auto-build mind map')}>
                <Icon name="wand" size={12} /> {bi('自动', 'Auto')}
              </button>
              <button type="button" className="btn btn-xs btn-primary" onClick={() => void createNewMap()} data-testid="mm-new-map">
                <Icon name="plus" size={12} /> {bi('新建', 'New')}
              </button>
            </div>
          </div>
          <div className="mm-side-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={sideTab === 'maps'}
              className={`mm-side-tab ${sideTab === 'maps' ? 'on' : ''}`}
              onClick={() => setSideTab('maps')}
              data-testid="mm-side-tab-maps"
            >
              {bi('导图列表', 'Maps')} ({state.mindmaps.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sideTab === 'pool'}
              className={`mm-side-tab ${sideTab === 'pool' ? 'on' : ''}`}
              onClick={() => setSideTab('pool')}
              data-testid="mm-side-tab-pool"
            >
              {bi('待整理池', 'Pending Pool')} ({state.counts.inbox + state.counts.uncategorized})
            </button>
          </div>
          {sideTab === 'maps' ? (
            <div className="mm-side-list">
              {!state.mindmaps.length ? (
                <div className="muted small" style={{ padding: '12px 6px' }}>
                  {bi('新建一张导图，按业务或项目逻辑把相关文件串成树。', 'Create a mind map to connect related files visually.')}
                </div>
              ) : (
                state.mindmaps.map((m) => (
                  <div key={m.id} className={`mm-map-row ${activeId === m.id ? 'on' : ''}`} data-testid={`mm-map-${m.id}`}>
                    <button type="button" className="mm-map-btn" onClick={() => setActiveId(m.id)}>
                      <b>{m.name}</b>
                      <small>{bi(`${m.nodeCount} 节点 · ${m.fileCount} 文件`, `${m.nodeCount} nodes · ${m.fileCount} files`)}</small>
                    </button>
                    <div className="mm-map-actions">
                      <button type="button" className="icon-btn" title={bi('重命名', 'Rename')} onClick={() => void renameCurrentMap(m.id, m.name)}>
                        <Icon name="text" size={12} />
                      </button>
                      <button type="button" className="icon-btn" title={bi('删除导图', 'Delete')} onClick={() => void deleteMap(m.id, m.name)}>
                        <Icon name="x" size={12} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="mm-pool" data-testid="mm-pool-pane">
              <div className="mm-pool-filters">
                <button
                  type="button"
                  className={`btn btn-xs ${poolMode === 'inbox' ? 'btn-primary' : ''}`}
                  onClick={() => setPoolMode('inbox')}
                  data-testid="mm-pool-scope-inbox"
                >
                  {bi(`收件箱 (${state.counts.inbox})`, `Inbox (${state.counts.inbox})`)}
                </button>
                <button
                  type="button"
                  className={`btn btn-xs ${poolMode === 'uncat' ? 'btn-primary' : ''}`}
                  onClick={() => setPoolMode('uncat')}
                  data-testid="mm-pool-scope-uncat"
                >
                  {bi(`未分类 (${state.counts.uncategorized})`, `Uncat (${state.counts.uncategorized})`)}
                </button>
              </div>
              <input
                className="input input-sm"
                value={poolQ}
                onChange={(e) => setPoolQ(e.target.value)}
                placeholder={bi('筛选待整理文件名…', 'Filter pending files…')}
                data-testid="mm-pool-search"
              />
              <div className="mm-pool-list">
                {!poolFiles.length ? (
                  <div className="muted small" style={{ padding: '10px 4px' }}>
                    {bi('当前范围内暂无待整理文件。', 'No pending files match.')}
                  </div>
                ) : (
                  poolFiles.map((f) => {
                    const inMap = fileNodeCount.has(f.id);
                    return (
                      <div
                        key={f.id}
                        className="mm-pool-item"
                        draggable
                        onDragStart={(e) => setDragIds(e, [f.id])}
                        title={`${f.path}\n${bi('可拖拽到导图分支节点，或点右侧 + 挂接', 'Drag onto any branch or click + to attach')}`}
                        data-testid={`mm-pool-item-${f.id}`}
                      >
                        <div className="mm-pool-info" onDoubleClick={() => onPreviewFile(f.id)}>
                          <b>{f.name}</b>
                          <small>{inMap ? bi('已在导图', 'In map') : (f.category || bi('待分类', 'Uncategorized'))}</small>
                        </div>
                        <button
                          type="button"
                          className="btn btn-xs"
                          disabled={!draft}
                          onClick={() => draft && void attachFilesUnderNode([f.id], selectedId ?? draft.rootId)}
                          title={bi('挂接到当前选中节点', 'Attach under selected node')}
                          data-testid={`mm-pool-add-${f.id}`}
                        >
                          <Icon name="plus" size={11} />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </aside>
      )}

      <div className="mm-stage">
        <div className="mm-toolbar" data-testid="mm-toolbar">
          <button type="button" className="btn btn-sm" onClick={() => setSidebarOpen((v) => !v)} title={bi('切换导图列表', 'Toggle map list')}>
            <Icon name="list" size={14} />
          </button>
          {draft && (
            <>
              <button type="button" className="btn btn-sm" disabled={!selectedNode} onClick={() => selectedNode && addChild(selectedNode.id)} data-testid="mm-add-child" title="Tab">
                <Icon name="plus" size={13} /> {bi('子节点', 'Child')}
              </button>
              <button type="button" className="btn btn-sm" disabled={!selectedNode} onClick={() => selectedNode && addSibling(selectedNode.id)} data-testid="mm-add-sibling" title="Enter">
                <Icon name="plus" size={13} /> {bi('同级', 'Sibling')}
              </button>
              <button type="button" className="btn btn-sm" disabled={!selectedNode} onClick={() => setAttachOpen(true)} data-testid="mm-attach-files">
                <Icon name="folderPlus" size={13} /> {bi('挂接文件', 'Attach Files')}
              </button>
              <button
                type="button"
                className={`btn btn-sm ${linkFromId ? 'is-active' : ''}`}
                disabled={!selectedNode}
                onClick={() => setLinkFromId((cur) => (cur ? null : (selectedNode?.id ?? draft.rootId)))}
                data-testid="mm-link-mode"
              >
                <Icon name="link" size={13} /> {linkFromId ? bi('点目标节点…', 'Pick Target…') : bi('跨分支连线', 'Cross Link')}
              </button>
              <button
                type="button"
                className={`btn btn-sm ${showImplicit ? 'is-active' : ''}`}
                onClick={() => setShowImplicit((v) => !v)}
                data-testid="mm-implicit-toggle"
              >
                <Icon name="layers" size={13} /> {bi(`隐含关联 (${implicitArcs.length})`, `Auto Links (${implicitArcs.length})`)}
              </button>
              <span className="sep" />
              <button type="button" className="btn btn-sm" disabled={!past.length} onClick={undo} title="Ctrl+Z" data-testid="mm-undo">
                <Icon name="undoArrow" size={13} />
              </button>
              <button type="button" className="btn btn-sm" disabled={!future.length} onClick={redo} title="Ctrl+Y" data-testid="mm-redo">
                <Icon name="redo" size={13} />
              </button>
              <div className="mm-search-box">
                <Icon name="search" size={13} />
                <input
                  ref={searchInputRef}
                  className="mm-search-input"
                  value={searchQ}
                  onChange={(e) => { setSearchQ(e.target.value); setMatchIdx(0); }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && matchIds.length) {
                      e.preventDefault();
                      focusSearchMatch(safeMatchIdx + (e.shiftKey ? -1 : 1));
                    } else if (e.key === 'Escape') {
                      setSearchQ('');
                    }
                  }}
                  placeholder={bi('搜导图节点 (Ctrl+F)', 'Find in map (Ctrl+F)')}
                  data-testid="mm-search-input"
                />
                {searchQ.trim() && (
                  <>
                    <span className="mm-search-count" data-testid="mm-search-count">
                      {matchIds.length ? `${safeMatchIdx + 1}/${matchIds.length}` : '0/0'}
                    </span>
                    <button type="button" className="icon-btn" disabled={!matchIds.length} onClick={() => focusSearchMatch(safeMatchIdx - 1)} data-testid="mm-search-prev" title={bi('上一个', 'Previous')}>
                      ↑
                    </button>
                    <button type="button" className="icon-btn" disabled={!matchIds.length} onClick={() => focusSearchMatch(safeMatchIdx + 1)} data-testid="mm-search-next" title={bi('下一个', 'Next')}>
                      ↓
                    </button>
                    <button type="button" className="icon-btn" onClick={() => setSearchQ('')} title={bi('清空', 'Clear')}>
                      <Icon name="x" size={11} />
                    </button>
                  </>
                )}
              </div>
              <div className="spacer" />
              <button type="button" className="btn btn-sm" onClick={() => void openOrganizeFolders()} data-testid="mm-organize-btn" title={bi('按导图分支结构将托管目录文件移动归位（先预览，可一键撤销）', 'Organize managed folder files by mind map branches (preview & undoable)')}>
                <Icon name="wand" size={13} /> {bi('整理文件夹', 'Organize Folders')}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void exportMarkdown()} data-testid="mm-export-md" title={bi('导出 Markdown 逻辑大纲', 'Export Markdown Outline')}>
                <Icon name="word" size={13} /> {bi('导出 MD', 'Export MD')}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void exportSvg()} data-testid="mm-export-svg" title={bi('导出独立 SVG 矢量图', 'Export SVG Vector Diagram')}>
                <Icon name="image" size={13} /> {bi('导出 SVG', 'Export SVG')}
              </button>
              <span className="sep" />
              <button type="button" className="btn btn-sm" onClick={() => setVp((v) => ({ ...v, scale: Math.max(0.35, +(v.scale - 0.15).toFixed(2)) }))}>
                <Icon name="zoomOut" size={13} />
              </button>
              <span className="muted small" style={{ minWidth: 38, textAlign: 'center' }}>{Math.round(vp.scale * 100)}%</span>
              <button type="button" className="btn btn-sm" onClick={() => setVp((v) => ({ ...v, scale: Math.min(1.85, +(v.scale + 0.15).toFixed(2)) }))}>
                <Icon name="zoomIn" size={13} />
              </button>
              <button type="button" className="btn btn-sm" onClick={fitCanvas} data-testid="mm-fit">
                <Icon name="fit" size={13} /> {bi('适应', 'Fit')}
              </button>
            </>
          )}
        </div>

        {linkFromId && (
          <div className="mm-banner">
            <span>
              {bi(
                `正在从「${nodeMap.get(linkFromId)?.title ?? ''}」建立跨分支连线，请点击目标节点（按 Esc 取消）`,
                `Linking from "${nodeMap.get(linkFromId)?.title ?? ''}" — click target node (Esc to cancel)`,
              )}
            </span>
            <button type="button" className="btn btn-xs" onClick={() => setLinkFromId(null)}>{bi('取消', 'Cancel')}</button>
          </div>
        )}

        {!draft ? (
          <div className="empty-state" style={{ margin: 'auto' }}>
            <Icon name="mindmap" size={34} />
            <h3>{bi('按思维导图组织有关联的文件', 'Organize Connected Files by Mind Map')}</h3>
            <p>{bi('建一棵逻辑树把合同、报价、图纸或交付记录挂到对应分支，绝不移动或删除硬盘原文件。', 'Build a logic tree linking contracts, quotes, and assets without moving or deleting disk files.')}</p>
            <div className="mm-empty-actions">
              <button type="button" className="btn btn-primary" onClick={() => void createNewMap()} data-testid="mm-empty-new">
                <Icon name="plus" size={14} /> {bi('新建第一张文件思维导图', 'Create First Mind Map')}
              </button>
              <button type="button" className="btn" onClick={() => setGenerateOpen(true)} data-testid="mm-empty-auto">
                <Icon name="wand" size={14} /> {bi('一键自动生成', 'Auto Build')}
              </button>
            </div>
          </div>
        ) : (
          <div
            ref={viewportRef}
            className={`mm-viewport ${panning ? 'is-panning' : ''}`}
            tabIndex={0}
            onKeyDown={onViewportKeyDown}
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest('.mm-node, .mm-hud, .mm-edge-pill, .mm-collapse')) return;
              viewportRef.current?.focus();
              setEditingId(null);
              panRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, origX: vp.x, origY: vp.y };
              e.currentTarget.setPointerCapture(e.pointerId);
              setPanning(true);
            }}
            onPointerMove={(e) => {
              const p = panRef.current;
              if (!p || p.pointerId !== e.pointerId) return;
              setVp((cur) => ({ ...cur, x: p.origX + (e.clientX - p.startX), y: p.origY + (e.clientY - p.startY) }));
            }}
            onPointerUp={(e) => {
              if (panRef.current?.pointerId === e.pointerId) {
                panRef.current = null;
                setPanning(false);
              }
            }}
            onPointerCancel={() => {
              panRef.current = null;
              setPanning(false);
            }}
            onWheel={(e) => {
              if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                const factor = e.deltaY < 0 ? 1.1 : 0.9;
                setVp((cur) => ({ ...cur, scale: Math.max(0.35, Math.min(1.85, +(cur.scale * factor).toFixed(3))) }));
              } else {
                setVp((cur) => ({ ...cur, x: cur.x - e.deltaX, y: cur.y - e.deltaY }));
              }
            }}
            onDragOver={(e) => { if (canDrop(e)) e.preventDefault(); }}
            onDrop={(e) => {
              if (!canDrop(e)) return;
              e.preventDefault();
              e.stopPropagation();
              handleFileDrop(e, selectedId ?? draft.rootId);
            }}
          >
            <div className="mm-world" style={{ width: layout.width, height: layout.height, transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.scale})` }}>
              <svg className="mm-svg" width={layout.width} height={layout.height}>
                <defs>
                  <marker id="mm-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="currentColor" />
                  </marker>
                </defs>
                {/* Parent -> Child tree curves */}
                {layout.nodes.map((ln) => {
                  if (!ln.node.parentId) return null;
                  const parent = posById.get(ln.node.parentId);
                  if (!parent) return null;
                  const x1 = parent.x + parent.w;
                  const y1 = parent.y + parent.h / 2;
                  const x2 = ln.x;
                  const y2 = ln.y + ln.h / 2;
                  const cx = (x1 + x2) / 2;
                  return <path key={`tree-${ln.node.id}`} className="mm-edge-tree" d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`} />;
                })}
                {/* Manual cross-branch relation curves */}
                {draft.links.map((lk) => {
                  const a = posById.get(lk.fromId);
                  const b = posById.get(lk.toId);
                  if (!a || !b) return null;
                  const x1 = a.x + a.w / 2;
                  const y1 = a.y + (a.y <= b.y ? a.h : 0);
                  const x2 = b.x + b.w / 2;
                  const y2 = b.y + (b.y >= a.y ? 0 : b.h);
                  const arch = Math.min(140, 48 + Math.abs(x2 - x1) * 0.18);
                  const cy = Math.min(y1, y2) - arch;
                  return (
                    <path
                      key={lk.id}
                      className={`mm-edge-manual kind-${lk.kind}`}
                      d={`M ${x1} ${y1} Q ${(x1 + x2) / 2} ${cy}, ${x2} ${y2}`}
                      markerEnd="url(#mm-arrow)"
                    />
                  );
                })}
                {/* Auto-discovered cross-branch implicit file relations */}
                {implicitArcs.map((arc) => {
                  const x1 = arc.from.x + arc.from.w / 2;
                  const y1 = arc.from.y + arc.from.h;
                  const x2 = arc.to.x + arc.to.w / 2;
                  const y2 = arc.to.y + arc.to.h;
                  const cy = Math.max(y1, y2) + 56;
                  return (
                    <path
                      key={arc.key}
                      className={`mm-edge-implicit kind-${arc.rel.kind}`}
                      d={`M ${x1} ${y1} Q ${(x1 + x2) / 2} ${cy}, ${x2} ${y2}`}
                    />
                  );
                })}
              </svg>

              {/* Manual link label pills */}
              {draft.links.map((lk) => {
                const a = posById.get(lk.fromId);
                const b = posById.get(lk.toId);
                if (!a || !b) return null;
                const x1 = a.x + a.w / 2;
                const y1 = a.y + (a.y <= b.y ? a.h : 0);
                const x2 = b.x + b.w / 2;
                const y2 = b.y + (b.y >= a.y ? 0 : b.h);
                const arch = Math.min(140, 48 + Math.abs(x2 - x1) * 0.18);
                const cy = Math.min(y1, y2) - arch;
                const mx = 0.25 * x1 + 0.5 * ((x1 + x2) / 2) + 0.25 * x2;
                const my = 0.25 * y1 + 0.5 * cy + 0.25 * y2;
                return (
                  <button
                    key={`pill-${lk.id}`}
                    type="button"
                    className="mm-edge-pill"
                    style={{ left: mx, top: my }}
                    title={bi('点击选中起点，右键可移除', 'Click for source, right-click to remove')}
                    onClick={() => selectSingle(lk.fromId)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      openContextMenu(e, [
                        { label: bi('定位起点节点', 'Focus Source Node'), onClick: () => selectSingle(lk.fromId) },
                        { label: bi('定位终点节点', 'Focus Target Node'), onClick: () => selectSingle(lk.toId) },
                        { label: '', sep: true, onClick: () => {} },
                        {
                          label: bi('删除此连线', 'Remove Link'),
                          testid: 'mm-ctx-remove-link',
                          onClick: () => applyData({ ...draft, links: draft.links.filter((x) => x.id !== lk.id) }),
                        },
                      ]);
                    }}
                    data-testid={`mm-link-pill-${lk.id}`}
                  >
                    {lk.label || linkKindLabel(lk.kind)}
                  </button>
                );
              })}

              {/* Implicit relation label pills */}
              {implicitArcs.map((arc) => {
                const x1 = arc.from.x + arc.from.w / 2;
                const y1 = arc.from.y + arc.from.h;
                const x2 = arc.to.x + arc.to.w / 2;
                const y2 = arc.to.y + arc.to.h;
                const cy = Math.max(y1, y2) + 56;
                const mx = 0.25 * x1 + 0.5 * ((x1 + x2) / 2) + 0.25 * x2;
                const my = 0.25 * y1 + 0.5 * cy + 0.25 * y2;
                return (
                  <button
                    key={`ipill-${arc.key}`}
                    type="button"
                    className="mm-edge-pill is-implicit"
                    style={{ left: mx, top: my }}
                    title={arc.rel.detail}
                    onClick={() => selectSingle(arc.from.node.id)}
                    data-testid={`mm-implicit-pill-${arc.rel.kind}`}
                  >
                    {arc.rel.label}
                  </button>
                );
              })}

              {/* Nodes */}
              {layout.nodes.map(({ node: n, x, y, w, h }) => {
                const isRoot = n.id === draft.rootId;
                const meta = n.fileId ? record?.fileInfo[n.fileId] : undefined;
                const isMissing = Boolean((n.fileId === null || (n.fileId && !meta)) && (n.fileName || n.filePath));
                const isOffline = Boolean(meta && !meta.online);
                const childCount = childCountMap.get(n.id) ?? 0;
                const editing = editingId === n.id;
                const dupCount = n.fileId ? (fileNodeCount.get(n.fileId) ?? 0) : 0;
                const isSelected = selectedId === n.id || selectedIds.includes(n.id);

                return (
                  <div
                    key={n.id}
                    data-mm-node={n.id}
                    data-testid={`mm-node-${n.id}`}
                    data-color={n.color || ''}
                    draggable={!isRoot && !editing}
                    onDragStart={(e) => {
                      if (isRoot || editing) return;
                      const dragBatch = selectedIds.includes(n.id) && selectedIds.length > 1
                        ? selectedIds.filter((id) => id !== draft.rootId)
                        : [n.id];
                      e.dataTransfer.setData(MM_DRAG_MIME, n.id);
                      e.dataTransfer.setData(MM_DRAG_MULTI_MIME, JSON.stringify(dragBatch));
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onDragOver={(e) => {
                      const types = [...(e.dataTransfer?.types ?? [])];
                      if (types.includes(MM_DRAG_MIME) || canDrop(e)) {
                        e.preventDefault();
                        e.stopPropagation();
                        setDropTargetId(n.id);
                      }
                    }}
                    onDragLeave={() => setDropTargetId((cur) => (cur === n.id ? null : cur))}
                    onDrop={(e) => {
                      setDropTargetId(null);
                      const multiRaw = e.dataTransfer?.getData(MM_DRAG_MULTI_MIME);
                      if (multiRaw) {
                        try {
                          const ids = JSON.parse(multiRaw) as unknown;
                          if (Array.isArray(ids) && ids.length) {
                            e.preventDefault();
                            e.stopPropagation();
                            void moveNodesToParent(ids.map(String), n.id);
                            return;
                          }
                        } catch { /* fall back to single */ }
                      }
                      const draggedNodeId = e.dataTransfer?.getData(MM_DRAG_MIME);
                      if (draggedNodeId) {
                        e.preventDefault();
                        e.stopPropagation();
                        void moveNodeToParent(draggedNodeId, n.id);
                        return;
                      }
                      if (canDrop(e)) {
                        e.preventDefault();
                        e.stopPropagation();
                        handleFileDrop(e, n.id);
                      }
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (linkFromId && linkFromId !== n.id) {
                        setLinkDialog({ fromId: linkFromId, toId: n.id });
                        setLinkFromId(null);
                        return;
                      }
                      if (e.ctrlKey || e.metaKey) {
                        setSelectedIds((prev) => {
                          const base = prev.length ? prev : (selectedId ? [selectedId] : []);
                          const exists = base.includes(n.id);
                          const nextList = exists ? base.filter((id) => id !== n.id) : [...base, n.id];
                          const finalList = nextList.length ? nextList : [n.id];
                          setSelectedId(finalList[finalList.length - 1]);
                          return finalList;
                        });
                        return;
                      }
                      selectSingle(n.id);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (meta) onPreviewFile(meta.id);
                      else startEdit(n);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const curGroup = selectedIds.includes(n.id) && selectedIds.length > 1
                        ? selectedIds.filter((id) => id !== draft.rootId)
                        : (isRoot ? [] : [n.id]);
                      if (!selectedIds.includes(n.id)) selectSingle(n.id);
                      const items: MenuItem[] = [
                        { label: bi('新建子节点 (Tab)', 'Add Child (Tab)'), onClick: () => addChild(n.id) },
                        { label: bi('新建同级节点 (Enter)', 'Add Sibling (Enter)'), onClick: () => addSibling(n.id) },
                        {
                          label: bi('挂接文件到此分支…', 'Attach Files…'),
                          onClick: () => { selectSingle(n.id); setAttachOpen(true); },
                        },
                        { label: bi('设为跨分支连线起点', 'Start Cross-Branch Link'), onClick: () => setLinkFromId(n.id) },
                        { label: bi('重命名 (F2)', 'Rename (F2)'), onClick: () => startEdit(n) },
                      ];
                      if (childCount > 0) {
                        items.push({
                          label: n.collapsed ? bi('展开子节点', 'Expand Branch') : bi('折叠子节点', 'Collapse Branch'),
                          onClick: () => applyData({
                            ...draft,
                            nodes: draft.nodes.map((x) => (x.id === n.id ? { ...x, collapsed: !x.collapsed } : x)),
                          }),
                        });
                      }
                      if (meta) {
                        items.push(
                          { label: '', sep: true, onClick: () => {} },
                          { label: bi('预览原件 (Space)', 'Quick Look (Space)'), onClick: () => onPreviewFile(meta.id) },
                          {
                            label: bi('系统打开原件', 'Open Disk File'),
                            disabled: !meta.online,
                            onClick: () => void attempt(() => api.openFile(meta.id)),
                          },
                          { label: bi('在文件库中定位', 'Reveal in Library'), onClick: () => onLocateFile(meta.id, meta.name) },
                        );
                      }
                      if (curGroup.length) {
                        items.push(
                          { label: '', sep: true, onClick: () => {} },
                          {
                            label: curGroup.length > 1
                              ? bi(`从导图批量移除所选 (${curGroup.length})`, `Remove Selected (${curGroup.length})`)
                              : bi('从导图移除此节点', 'Remove Node'),
                            testid: 'mm-ctx-remove-node',
                            onClick: () => removeSelectedNodes(curGroup),
                          },
                        );
                      }
                      openContextMenu(e, items);
                    }}
                    className={[
                      'mm-node',
                      isRoot ? 'is-root' : '',
                      isSelected ? 'is-selected' : '',
                      linkFromId === n.id ? 'is-link-source' : '',
                      dropTargetId === n.id ? 'is-drop-target' : '',
                      isMissing ? 'is-missing' : '',
                      matchSet.has(n.id) ? 'is-match' : '',
                      activeMatchId === n.id ? 'is-match-active' : '',
                      searchQ.trim() && !matchSet.has(n.id) ? 'is-dimmed' : '',
                    ].filter(Boolean).join(' ')}
                    style={{ left: x, top: y, width: w, height: h }}
                  >
                    <div className="mm-node-main">
                      {meta?.kind === 'image' && meta.online && meta.thumb === 'ok' ? (
                        <img className="mm-node-thumb" src={thumbUrl(meta.id)} alt="" loading="lazy" />
                      ) : (
                        <Icon name={nodeIconName(n, isRoot, meta)} size={14} />
                      )}
                      {editing ? (
                        <input
                          className="mm-inline-input"
                          value={editText}
                          autoFocus
                          onChange={(e) => setEditText(e.target.value)}
                          onMouseDown={(e) => e.stopPropagation()}
                          onBlur={commitRename}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                              commitRename();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              e.stopPropagation();
                              setEditingId(null);
                            }
                          }}
                          data-testid="mm-inline-input"
                        />
                      ) : (
                        <span className="mm-node-title" title={n.title}>{n.title}</span>
                      )}
                    </div>
                    {(n.fileId || n.fileName || n.bindCategory || n.bindTag || n.note) && (
                      <div className="mm-node-meta">
                        {isMissing && <span className="mm-chip is-warn">{bi('已移出索引', 'Missing')}</span>}
                        {isOffline && <span className="mm-chip is-warn">{bi('离线', 'Offline')}</span>}
                        {dupCount > 1 && (
                          <span
                            className="mm-chip is-warn"
                            title={bi(`同一文件在导图中出现 ${dupCount} 次`, `File appears ${dupCount} times in this mind map`)}
                          >
                            ×{dupCount}
                          </span>
                        )}
                        {meta?.category && <span className="mm-chip">{meta.category}</span>}
                        {meta?.tags.slice(0, 1).map((t) => <span key={t} className="mm-chip">#{t}</span>)}
                        {n.bindCategory && <span className="mm-chip is-bind">{bi('同步:', 'Cat:')}{n.bindCategory}</span>}
                        {n.bindTag && <span className="mm-chip is-bind">#{n.bindTag}</span>}
                        {n.note && <span className="mm-chip is-note" title={n.note}>{bi('备注', 'Note')}</span>}
                      </div>
                    )}
                    {childCount > 0 && (
                      <button
                        type="button"
                        className="mm-collapse"
                        onClick={(e) => {
                          e.stopPropagation();
                          applyData({
                            ...draft,
                            nodes: draft.nodes.map((x) => (x.id === n.id ? { ...x, collapsed: !x.collapsed } : x)),
                          });
                        }}
                        title={n.collapsed ? bi('展开子节点', 'Expand') : bi('折叠子节点', 'Collapse')}
                      >
                        {n.collapsed ? `+${childCount}` : '−'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mm-hud">
              <span>{bi('双击文件预览 · F2 重命名 · Ctrl+F 导图内搜 · Ctrl+点选多节点拖拽 · 右键菜单', 'Double-click File Preview · F2 Rename · Ctrl+F Search · Ctrl+Click Multi-select · Right-click Menu')}</span>
              {showImplicit && (
                <>
                  <span><i className="mm-legend-dot" data-kind="order" />{bi('同订单', 'Order')}</span>
                  <span><i className="mm-legend-dot" data-kind="version" />{bi('同版本', 'Version')}</span>
                  <span><i className="mm-legend-dot" data-kind="knowledge" />{bi('同知识', 'Knowledge')}</span>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {draft && selectedNode && (
        <aside className="mm-inspector" data-testid="mm-inspector">
          {selectedIds.length > 1 && (
            <div className="mm-multi-banner" data-testid="mm-multi-banner">
              <span>{bi(`已多选 ${selectedIds.length} 个节点（可拖拽整体迁移或按 Delete 移除）`, `${selectedIds.length} nodes selected (drag to move batch)`)}</span>
              <button type="button" className="btn btn-xs" onClick={() => selectSingle(selectedNode.id)}>{bi('单选', 'Single')}</button>
            </div>
          )}
          <div>
            <h4>{bi('节点属性', 'Node Details')}</h4>
            <label>
              <span>{bi('标题', 'Title')}</span>
              <input
                className="input input-sm"
                value={selectedNode.title}
                onChange={(e) => {
                  const title = e.target.value;
                  applyData({ ...draft, nodes: draft.nodes.map((n) => (n.id === selectedNode.id ? { ...n, title } : n)) });
                }}
                data-testid="mm-inspector-title"
              />
            </label>
          </div>

          <label>
            <span>{bi('逻辑说明 / 备注', 'Logic Note')}</span>
            <textarea
              className="input input-sm"
              rows={2}
              value={selectedNode.note ?? ''}
              placeholder={bi('记录分支筛选原则或逻辑原因…', 'Note branch criteria or reasoning…')}
              onChange={(e) => {
                const note = e.target.value;
                applyData({ ...draft, nodes: draft.nodes.map((n) => (n.id === selectedNode.id ? { ...n, note } : n)) });
              }}
            />
          </label>

          <div>
            <h4>{bi('分支颜色', 'Accent Color')}</h4>
            <div className="mm-colors">
              {MINDMAP_COLORS.map((c) => (
                <button
                  key={c || 'default'}
                  type="button"
                  className={`mm-color-dot ${(selectedNode.color ?? '') === c ? 'on' : ''}`}
                  data-color={c}
                  onClick={() => applyData({ ...draft, nodes: draft.nodes.map((n) => (n.id === selectedNode.id ? { ...n, color: c } : n)) })}
                  title={c || bi('默认', 'Default')}
                />
              ))}
            </div>
          </div>

          {!selectedNode.fileId && !selectedNode.fileName && (
            <div>
              <h4>{bi('拖入文件自动同步元数据', 'Branch Auto-Sync Metadata')}</h4>
              <div style={{ display: 'grid', gap: 8 }}>
                <label>
                  <span>{bi('绑定分类（拖入或挂接时自动设为）', 'Bind Category')}</span>
                  <select
                    className="input input-sm"
                    value={selectedNode.bindCategory ?? ''}
                    onChange={(e) => {
                      const bindCategory = e.target.value;
                      applyData({ ...draft, nodes: draft.nodes.map((n) => (n.id === selectedNode.id ? { ...n, bindCategory } : n)) });
                    }}
                    data-testid="mm-bind-category"
                  >
                    <option value="">{bi('不自动设置', 'None')}</option>
                    {state.categories.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
                  </select>
                </label>
                <label>
                  <span>{bi('绑定标签（拖入或挂接时自动打标）', 'Bind Tag')}</span>
                  <input
                    className="input input-sm"
                    list="tag-list"
                    value={selectedNode.bindTag ?? ''}
                    placeholder={bi('例：重点客户 或 中东 > 沙特', 'e.g. Priority or Region > City')}
                    onChange={(e) => {
                      const bindTag = e.target.value;
                      applyData({ ...draft, nodes: draft.nodes.map((n) => (n.id === selectedNode.id ? { ...n, bindTag } : n)) });
                    }}
                    data-testid="mm-bind-tag"
                  />
                </label>
                {(() => {
                  const eff = ancestorBinding(draft, selectedNode.id);
                  const branchFids = [...new Set(
                    [...collectDescendantIds(draft, selectedNode.id)]
                      .map((id) => nodeMap.get(id)?.fileId)
                      .filter((fid): fid is number => typeof fid === 'number' && fid > 0),
                  )];
                  const canRule = selectedNode.id !== draft.rootId || Boolean(eff.bindCategory || eff.bindTag);
                  return (
                    <div className="mm-branch-ops">
                      <button
                        type="button"
                        className="btn btn-xs"
                        disabled={!branchFids.length || (!eff.bindCategory && !eff.bindTag)}
                        onClick={() => void syncMetadataForBranch(branchFids, selectedNode.id, draft)}
                        data-testid="mm-apply-branch-meta"
                      >
                        <Icon name="check" size={11} /> {bi(`应用到已有文件 (${branchFids.length})`, `Apply to Files (${branchFids.length})`)}
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs"
                        disabled={!canRule}
                        onClick={() => void saveBranchAsRule(selectedNode)}
                        data-testid="mm-save-branch-rule"
                      >
                        <Icon name="wand" size={11} /> {bi('沉淀为自动规则', 'Save as Rule')}
                      </button>
                      {onSaveToKb && activeId && (
                        <button
                          type="button"
                          className="btn btn-xs"
                          onClick={() => onSaveToKb(activeId, selectedNode.id)}
                          data-testid="mindmap-to-kb"
                        >
                          <Icon name="book" size={11} /> {bi('沉淀为知识条目', 'Save to KB')}
                        </button>
                      )}
                      {onPackFiles && (
                        <button
                          type="button"
                          className="btn btn-xs"
                          disabled={!branchFids.length}
                          onClick={() => onPackFiles(branchFids, selectedNode.title)}
                          data-testid="mm-pack-branch"
                        >
                          <Icon name="archive" size={11} /> {bi('打包外发', 'Delivery Pack')}
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          {selectedNode.id !== draft.rootId && (
            <label>
              <span>{bi('移动到其他分支（等价拖拽）', 'Move Under Branch')}</span>
              <select
                className="input input-sm"
                value={selectedNode.parentId ?? draft.rootId}
                onChange={(e) => void moveNodeToParent(selectedNode.id, e.target.value)}
                data-testid="mm-move-parent"
              >
                {possibleParents.map((p) => (
                  <option key={p.id} value={p.id}>{p.title}</option>
                ))}
              </select>
            </label>
          )}

          {(selectedNode.fileId || selectedNode.fileName) && (
            <div>
              <h4>{bi('关联原文件（不改硬盘位置）', 'Linked File (Safe Ref)')}</h4>
              {selectedFileMeta?.kind === 'image' && selectedFileMeta.online && selectedFileMeta.thumb === 'ok' && (
                <img className="mm-inspector-thumb" src={thumbUrl(selectedFileMeta.id)} alt={selectedFileMeta.name} />
              )}
              <div className="muted small" style={{ wordBreak: 'break-all', marginBottom: 8 }}>
                {selectedFileMeta
                  ? `${bi('分类', 'Category')}: ${selectedFileMeta.category || bi('未分类', 'None')} · ${bi('标签', 'Tags')}: ${selectedFileMeta.tags.join('、') || bi('无', 'None')}`
                  : bi('原文件已移出索引（保留最后记录名称与路径）', 'File removed from index (reference kept)')}
              </div>
              <div className="row gap wrap">
                {selectedFileMeta && (
                  <>
                    <button type="button" className="btn btn-xs" onClick={() => onPreviewFile(selectedFileMeta.id)} data-testid="mm-preview-file">
                      <Icon name="eye" size={12} /> {bi('空格预览', 'Quick Look')}
                    </button>
                    <button type="button" className="btn btn-xs" onClick={() => void attempt(() => api.openFile(selectedFileMeta.id))} disabled={!selectedFileMeta.online}>
                      <Icon name="open" size={12} /> {bi('打开原件', 'Open')}
                    </button>
                    <button type="button" className="btn btn-xs" onClick={() => onLocateFile(selectedFileMeta.id, selectedFileMeta.name)}>
                      <Icon name="folder" size={12} /> {bi('在文件库定位', 'Locate')}
                    </button>
                  </>
                )}
              </div>
              {linkedKb.length > 0 && (
                <div style={{ marginTop: 8, display: 'grid', gap: 4 }} data-testid="mm-linked-kb">
                  <div className="muted small">{bi(`关联知识库条目 (${linkedKb.length})`, `Linked KB Entries (${linkedKb.length})`)}</div>
                  {linkedKb.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      className="link small"
                      style={{ textAlign: 'left' }}
                      onClick={() => onOpenKbEntry?.(entry.id)}
                    >
                      {entry.question}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div>
            <h4>{bi('跨分支逻辑与隐含关联', 'Cross-Branch Relations')}</h4>
            <div style={{ display: 'grid', gap: 6 }}>
              {draft.links
                .filter((lk) => lk.fromId === selectedNode.id || lk.toId === selectedNode.id)
                .map((lk) => {
                  const otherId = lk.fromId === selectedNode.id ? lk.toId : lk.fromId;
                  const other = nodeMap.get(otherId);
                  return (
                    <div key={lk.id} className="mm-rel-item">
                      <button type="button" className="link small" onClick={() => selectSingle(otherId)}>
                        {linkKindLabel(lk.kind)}{lk.label ? `·${lk.label}` : ''} → {other?.title}
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => applyData({ ...draft, links: draft.links.filter((x) => x.id !== lk.id) })}
                        title={bi('删除连线', 'Remove link')}
                      >
                        <Icon name="x" size={12} />
                      </button>
                    </div>
                  );
                })}
              {selectedNode.fileId && implicitArcs
                .filter((arc) => arc.from.node.id === selectedNode.id || arc.to.node.id === selectedNode.id)
                .map((arc) => {
                  const partner = arc.from.node.id === selectedNode.id ? arc.to.node : arc.from.node;
                  return (
                    <div key={arc.key} className="mm-rel-item">
                      <button type="button" className="link small" onClick={() => setSelectedId(partner.id)} title={arc.rel.detail}>
                        {arc.rel.label} ↔ {partner.title}
                      </button>
                    </div>
                  );
                })}
              {!draft.links.some((lk) => lk.fromId === selectedNode.id || lk.toId === selectedNode.id) &&
                !(selectedNode.fileId && implicitArcs.some((arc) => arc.from.node.id === selectedNode.id || arc.to.node.id === selectedNode.id)) && (
                  <span className="muted small">{bi('暂无跨分支连线。点工具栏「跨分支连线」可建立逻辑线。', 'No cross-branch links yet.')}</span>
                )}
            </div>
          </div>

          {selectedNode.id !== draft.rootId && (
            <button type="button" className="btn btn-sm" onClick={() => removeNode(selectedNode.id)} data-testid="mm-remove-node">
              <Icon name="x" size={13} /> {bi('从导图移除节点（不删原件）', 'Remove Node (Safe)')}
            </button>
          )}
        </aside>
      )}

      {attachOpen && draft && (
        <FileAttachModal
          targetTitle={selectedNode?.title ?? ''}
          onClose={() => setAttachOpen(false)}
          onAttach={(ids) => {
            setAttachOpen(false);
            void attachFilesUnderNode(ids, selectedNode?.id ?? draft.rootId);
          }}
        />
      )}

      {generateOpen && (
        <AutoGenerateModal
          state={state}
          onClose={() => setGenerateOpen(false)}
          onGenerated={async (opts) => {
            await flushSave();
            const created = await attempt(() => api.mindmapGenerate(opts));
            if (created) {
              setGenerateOpen(false);
              await onChanged();
              setActiveId(created.id);
              toast(
                bi(
                  `已生成导图「${created.name}」（${created.nodeCount} 节点 · ${created.fileCount} 文件）`,
                  `Generated "${created.name}" (${created.nodeCount} nodes · ${created.fileCount} files)`,
                ),
                'ok',
              );
            }
          }}
        />
      )}

      {organizePreview && activeId && (
        <OrganizePreviewModal
          preview={organizePreview}
          onClose={() => setOrganizePreview(null)}
          onExecute={async (excludedFileIds) => {
            const res = await attempt(() => api.mindmapExecuteOrganize(activeId, organizePreview.planId, excludedFileIds));
            if (res) {
              setOrganizePreview(null);
              if (res.record) {
                setRecord(res.record);
                setDraft(res.record.data);
              }
              await onChanged();
              toast(
                bi(`已按导图整理 ${res.moved} 个文件（可随时一键撤销）`, `Organized ${res.moved} file(s) by Mind Map (undoable)`),
                'ok',
                res.batchIds.length && onOpenBatches
                  ? { label: bi('查看/撤销记录', 'View / Undo'), onClick: onOpenBatches }
                  : undefined,
              );
            }
          }}
        />
      )}

      {linkDialog && draft && (
        <LinkModal
          fromTitle={nodeMap.get(linkDialog.fromId)?.title ?? ''}
          toTitle={nodeMap.get(linkDialog.toId)?.title ?? ''}
          onClose={() => setLinkDialog(null)}
          onCreate={(kind, label) => {
            const lk: MindmapLink = { id: nextMindmapId('l'), fromId: linkDialog.fromId, toId: linkDialog.toId, kind, label };
            applyData({ ...draft, links: [...draft.links, lk] });
            setLinkDialog(null);
          }}
        />
      )}
    </div>
  );
}

function FileAttachModal({
  targetTitle,
  onClose,
  onAttach,
}: {
  targetTitle: string;
  onClose: () => void;
  onAttach: (ids: number[]) => void;
}) {
  const { bi } = useLocale();
  const [q, setQ] = useState('');
  const [files, setFiles] = useState<FileRow[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());

  useEffect(() => {
    let active = true;
    void api.query({ q: q.trim() || undefined, limit: 120, allVersions: false, content: false })
      .then((res) => { if (active) setFiles(res); });
    return () => { active = false; };
  }, [q]);

  const toggle = (id: number) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <Modal
      title={<><Icon name="folderPlus" /> {bi(`挂接文件到「${targetTitle}」`, `Attach Files to "${targetTitle}"`)}</>}
      onClose={onClose}
      width={620}
      footer={
        <>
          <button type="button" className="btn btn-sm" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button type="button" className="btn btn-sm btn-primary" disabled={!picked.size} onClick={() => onAttach([...picked])} data-testid="mm-attach-confirm">
            {bi(`确认挂接 (${picked.size})`, `Attach (${picked.size})`)}
          </button>
        </>
      }
    >
      <input
        className="input"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={bi('搜索文件名、路径、类别、标签…', 'Search filename, path, category, tags…')}
        autoFocus
        data-testid="mm-attach-search"
      />
      <div className="mm-picker-list">
        {!files.length ? (
          <div className="muted small" style={{ padding: 12 }}>{bi('未找到已索引的文件。先在文件中心关联文件夹。', 'No indexed files matched.')}</div>
        ) : (
          files.map((f) => (
            <label key={f.id} className="mm-picker-row">
              <input type="checkbox" checked={picked.has(f.id)} onChange={() => toggle(f.id)} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</div>
                <div className="muted small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {[f.category, f.tags.slice(0, 2).join('/'), fmtDate(f.mtime)].filter(Boolean).join(' · ')}
                </div>
              </div>
            </label>
          ))
        )}
      </div>
    </Modal>
  );
}

function LinkModal({
  fromTitle,
  toTitle,
  onClose,
  onCreate,
}: {
  fromTitle: string;
  toTitle: string;
  onClose: () => void;
  onCreate: (kind: MindmapLinkKind, label: string) => void;
}) {
  const { bi } = useLocale();
  const [kind, setKind] = useState<MindmapLinkKind>('relates');
  const [label, setLabel] = useState('');

  const kindText = (k: MindmapLinkKind) => {
    switch (k) {
      case 'depends': return bi('前置依赖（先有前者才有后者）', 'Depends On');
      case 'supports': return bi('支撑证据', 'Supports');
      case 'conflicts': return bi('矛盾冲突（需核对）', 'Conflicts');
      case 'next': return bi('下一步流转', 'Next Step');
      default: return bi('普通关联', 'Relates');
    }
  };

  return (
    <Modal
      title={<><Icon name="link" /> {bi('创建跨分支逻辑连线', 'Create Cross-Branch Link')}</>}
      onClose={onClose}
      width={460}
      footer={
        <>
          <button type="button" className="btn btn-sm" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => onCreate(kind, label.trim())} data-testid="mm-link-save">
            {bi('添加连线', 'Add Link')}
          </button>
        </>
      }
    >
      <div style={{ display: 'grid', gap: 10 }}>
        <div className="muted small">{fromTitle} → {toTitle}</div>
        <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
          <span>{bi('关系类型', 'Relation Type')}</span>
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as MindmapLinkKind)} data-testid="mm-link-kind">
            {MINDMAP_LINK_KINDS.map((k) => <option key={k} value={k}>{kindText(k)}</option>)}
          </select>
        </label>
        <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
          <span>{bi('连线说明（可选）', 'Label (Optional)')}</span>
          <input
            className="input"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={bi('例：同批次报价依据 / 违约金冲突', 'e.g. Same quote batch / Term conflict')}
            autoFocus
            data-testid="mm-link-label"
          />
        </label>
      </div>
    </Modal>
  );
}

function AutoGenerateModal({
  state,
  onClose,
  onGenerated,
}: {
  state: AppState;
  onClose: () => void;
  onGenerated: (opts: MindmapGenerateOptions) => Promise<void>;
}) {
  const { bi } = useLocale();
  const [mode, setMode] = useState<MindmapGenerateMode>('category');
  const [name, setName] = useState('');
  const [rootId, setRootId] = useState<number>(0);
  const [projectId, setProjectId] = useState<number>(() => state.projects[0]?.id ?? 0);
  const [busy, setBusy] = useState(false);

  const modes: { id: MindmapGenerateMode; icon: string; title: string; desc: string }[] = [
    {
      id: 'category',
      icon: 'tag',
      title: bi('按文件分类', 'By Category'),
      desc: bi('以分类为一级分支并绑定分类同步，归类最省心', 'Group by category with auto branch category sync'),
    },
    {
      id: 'folder',
      icon: 'folder',
      title: bi('按文件夹结构', 'By Folder Tree'),
      desc: bi('映射真实目录层级关系，不移动硬盘原文件', 'Mirror folder hierarchy with zero disk changes'),
    },
    {
      id: 'order',
      icon: 'layers',
      title: bi('按订单 / 合同号', 'By Order / Contract No.'),
      desc: bi('按订单号、合同号或项目号聚合同一单据全套材料', 'Cluster files sharing order, contract, or project IDs'),
    },
    {
      id: 'project',
      icon: 'board',
      title: bi('从项目看板导入', 'From Project Board'),
      desc: bi('将画布文件、便签要点、知识卡和连线导入导图', 'Convert canvas files, notes, KB cards, and links'),
    },
    {
      id: 'knowledge',
      icon: 'book',
      title: bi('从知识库全景展开', 'From Knowledge Base'),
      desc: bi('按知识类型聚合条目与出处文件成树', 'Build tree of KB entries and cited source files'),
    },
  ];

  const canSubmit = !busy && (mode !== 'project' || Boolean(projectId));

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    try {
      await onGenerated({
        mode,
        name: name.trim() || undefined,
        ...(mode === 'folder' && rootId ? { rootId } : {}),
        ...(mode === 'project' && projectId ? { projectId } : {}),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={<><Icon name="wand" /> {bi('一键自动生成文件思维导图', 'Auto-Build File Mind Map')}</>}
      onClose={onClose}
      width={560}
      footer={
        <>
          <button type="button" className="btn btn-sm" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button type="button" className="btn btn-sm btn-primary" disabled={!canSubmit} onClick={() => void submit()} data-testid="mm-gen-submit">
            <Icon name="wand" size={13} /> {busy ? bi('生成中…', 'Building…') : bi('立即生成导图', 'Generate Mind Map')}
          </button>
        </>
      }
    >
      <div style={{ display: 'grid', gap: 12 }} data-testid="mm-generate-modal">
        <div className="mm-gen-modes">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`mm-gen-mode ${mode === m.id ? 'on' : ''}`}
              onClick={() => setMode(m.id)}
              data-testid={`mm-gen-mode-${m.id}`}
            >
              <div className="mm-gen-mode-head">
                <Icon name={m.icon} size={15} />
                <b>{m.title}</b>
              </div>
              <span>{m.desc}</span>
            </button>
          ))}
        </div>

        {mode === 'folder' && (
          <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
            <span>{bi('选择来源文件夹', 'Source Folder')}</span>
            <select className="input" value={rootId} onChange={(e) => setRootId(Number(e.target.value))} data-testid="mm-gen-root">
              <option value={0}>{bi('全部已关联文件夹', 'All Linked Folders')}</option>
              {state.roots.map((r) => (
                <option key={r.id} value={r.id}>{r.label} ({r.fileCount})</option>
              ))}
            </select>
          </label>
        )}

        {mode === 'project' && (
          <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
            <span>{bi('选择来源项目看板', 'Source Project Board')}</span>
            <select className="input" value={projectId} onChange={(e) => setProjectId(Number(e.target.value))} data-testid="mm-gen-project">
              {!state.projects.length ? (
                <option value={0}>{bi('暂无可用项目看板', 'No project boards available')}</option>
              ) : (
                state.projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} ({p.itemCount})</option>
                ))
              )}
            </select>
          </label>
        )}

        <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
          <span>{bi('导图名称（留空则自动命名）', 'Map Title (Optional)')}</span>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={modes.find((m) => m.id === mode)?.title ?? ''}
            data-testid="mm-gen-name"
          />
        </label>
      </div>
    </Modal>
  );
}

function OrganizePreviewModal({
  preview,
  onClose,
  onExecute,
}: {
  preview: MindmapOrganizePreview;
  onClose: () => void;
  onExecute: (excludedFileIds: number[]) => Promise<void>;
}) {
  const { bi } = useLocale();
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'moves' | 'dirs' | 'skipped'>('moves');
  const [excluded, setExcluded] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    setExcluded(new Set());
    setTab(preview.totalMoves > 0 ? 'moves' : preview.totalSkipped > 0 ? 'skipped' : 'dirs');
  }, [preview.planId, preview.totalMoves, preview.totalSkipped]);

  const allMoveIds = useMemo(
    () => preview.rootPlans.flatMap((rp) => rp.plan.moves.map((m) => m.fileId)),
    [preview],
  );
  const totalDirs = useMemo(
    () => preview.rootPlans.reduce((sum, rp) => sum + rp.plan.dirsToCreate.length, 0),
    [preview],
  );
  const activeCount = allMoveIds.filter((fid) => !excluded.has(fid)).length;

  const toggleFile = (fileId: number) => {
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(fileId)) next.delete(fileId);
      else next.add(fileId);
      return next;
    });
  };

  const toggleAllMoves = () => {
    if (activeCount === allMoveIds.length) {
      setExcluded(new Set(allMoveIds));
    } else {
      setExcluded(new Set());
    }
  };

  const run = async () => {
    if (!activeCount || busy) return;
    setBusy(true);
    try {
      await onExecute([...excluded]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={<><Icon name="wand" /> {bi(`按导图整理文件夹：${preview.mindmapName}`, `Organize Folders by "${preview.mindmapName}"`)}</>}
      onClose={onClose}
      width={720}
      footer={
        <>
          <button type="button" className="btn btn-sm" onClick={onClose}>{bi('取消', 'Cancel')}</button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={!activeCount || busy}
            onClick={() => void run()}
            data-testid="mm-organize-confirm"
          >
            <Icon name="check" size={13} /> {busy ? bi('正在移动…', 'Organizing…') : bi(`确认移动 (${activeCount})`, `Apply Moves (${activeCount})`)}
          </button>
        </>
      }
    >
      <div style={{ display: 'grid', gap: 10 }} data-testid="mm-organize-modal">
        <div className="mm-org-summary">
          <span>{bi(`将移动 ${activeCount}/${preview.totalMoves} 个文件`, `${activeCount}/${preview.totalMoves} move(s)`)}</span>
          <span>{bi(`新建目录 ${totalDirs} 个`, `${totalDirs} dir(s)`)}</span>
          <span>{bi(`跳过 ${preview.totalSkipped} 个`, `${preview.totalSkipped} skipped`)}</span>
          <span>{bi(`已在目标位置 ${preview.totalUnchanged} 个`, `${preview.totalUnchanged} unchanged`)}</span>
        </div>
        <div className="muted small">
          {bi(
            '安全保障：仅移动「托管文件夹」内的文件，按快照执行绝不删除或覆盖；可取消勾选单个文件暂不移动；执行后可在「整理记录」一键撤销。',
            'Safety: Moves files only inside Managed folders from this snapshot (never deletes or overwrites). Uncheck any file to exclude. Undoable in History.',
          )}
        </div>
        <div className="mm-org-tabs" role="tablist">
          <button
            type="button"
            className={`mm-org-tab ${tab === 'moves' ? 'on' : ''}`}
            onClick={() => setTab('moves')}
            data-testid="mm-org-tab-moves"
          >
            {bi(`移动列表 (${preview.totalMoves})`, `Moves (${preview.totalMoves})`)}
          </button>
          <button
            type="button"
            className={`mm-org-tab ${tab === 'dirs' ? 'on' : ''}`}
            onClick={() => setTab('dirs')}
            data-testid="mm-org-tab-dirs"
          >
            {bi(`新建目录 (${totalDirs})`, `New Folders (${totalDirs})`)}
          </button>
          <button
            type="button"
            className={`mm-org-tab ${tab === 'skipped' ? 'on' : ''}`}
            onClick={() => setTab('skipped')}
            data-testid="mm-org-tab-skipped"
          >
            {bi(`已跳过 (${preview.totalSkipped})`, `Skipped (${preview.totalSkipped})`)}
          </button>
          {tab === 'moves' && allMoveIds.length > 0 && (
            <button type="button" className="btn btn-xs" style={{ marginLeft: 'auto' }} onClick={toggleAllMoves} data-testid="mm-org-toggle-all">
              {activeCount === allMoveIds.length ? bi('全部取消', 'Deselect All') : bi('全选', 'Select All')}
            </button>
          )}
        </div>
        <div className="mm-org-list">
          {preview.rootPlans.map((rp) => {
            if (tab === 'moves' && !rp.plan.moves.length) return null;
            if (tab === 'dirs' && !rp.plan.dirsToCreate.length) return null;
            if (tab === 'skipped' && !rp.plan.skipped.length) return null;
            return (
              <div key={rp.rootId} className="mm-org-group">
                <div className="mm-org-group-head">
                  <b>{rp.rootLabel}</b>
                  <span className="mm-chip">{rp.rootMode === 'managed' ? bi('托管', 'Managed') : bi('只读（跳过移动）', 'Read-only')}</span>
                </div>
                {tab === 'moves' && rp.plan.moves.map((m) => {
                  const checked = !excluded.has(m.fileId);
                  return (
                    <label key={`mv-${m.fileId}`} className={`mm-org-row ${checked ? '' : 'is-excluded'}`} data-testid="mm-org-move-row">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleFile(m.fileId)}
                        data-testid={`mm-org-check-${m.fileId}`}
                      />
                      <span className="mm-org-badge is-move">{bi('移动', 'MOVE')}</span>
                      <div className="mm-org-path">
                        <div>{toRelativeDisplay(rp.plan.rootPath, m.from)}</div>
                        <div className="muted small">→ {toRelativeDisplay(rp.plan.rootPath, m.to)}</div>
                      </div>
                    </label>
                  );
                })}
                {tab === 'dirs' && rp.plan.dirsToCreate.map((d) => (
                  <div key={`dir-${d}`} className="mm-org-row" data-testid="mm-org-dir-row">
                    <span className="mm-org-badge is-move">{bi('新建', 'DIR')}</span>
                    <div className="mm-org-path">{toRelativeDisplay(rp.plan.rootPath, d)}</div>
                  </div>
                ))}
                {tab === 'skipped' && rp.plan.skipped.map((s) => (
                  <div key={`sk-${s.fileId}-${s.reason}`} className="mm-org-row" data-testid="mm-org-skip-row">
                    <span className="mm-org-badge is-skip">{bi('跳过', 'SKIP')}</span>
                    <div className="mm-org-path">
                      <div>{toRelativeDisplay(rp.plan.rootPath, s.path)}</div>
                      <div className="muted small">{s.reason}</div>
                    </div>
                  </div>
                ))}
              </div>
            );
          })}
          {tab === 'moves' && !preview.totalMoves && (
            <div className="muted small">{bi('当前所有文件均无需移动或位于跳过状态。', 'No files need moving.')}</div>
          )}
          {tab === 'dirs' && !totalDirs && (
            <div className="muted small">{bi('目标目录均已存在，无需新建文件夹。', 'All destination folders already exist.')}</div>
          )}
          {tab === 'skipped' && !preview.totalSkipped && (
            <div className="muted small">{bi('没有被跳过的文件。', 'No skipped files.')}</div>
          )}
        </div>
      </div>
    </Modal>
  );
}
