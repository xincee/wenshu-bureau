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
  type MindmapLink,
  type MindmapLinkKind,
  type MindmapNode,
  type MindmapRecord,
} from '../core/mindmap';
import { api, fmtDate, type AppState, type FileRow } from './api';
import { canDrop, idsFromDrop } from './dnd';
import { useLocale } from './i18n';
import { attempt, confirmDialog, Icon, Modal, promptDialog, toast } from './ui';

const NODE_W = 208;
const H_GAP = 64;
const V_GAP = 16;
const MM_DRAG_MIME = 'application/x-mm-node';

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
  privacyMode = false,
  onPreviewFile,
  onLocateFile,
  onChanged,
}: {
  state: AppState;
  initialId?: number;
  privacyMode?: boolean;
  onPreviewFile: (id: number) => void;
  onLocateFile: (id: number, name: string) => void;
  onChanged: () => void;
}) {
  const { bi } = useLocale();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeId, setActiveId] = useState<number | null>(() => initialId ?? state.mindmaps[0]?.id ?? null);
  const [record, setRecord] = useState<MindmapRecord | null>(null);
  const [draft, setDraft] = useState<MindmapData | null>(null);
  const [past, setPast] = useState<MindmapData[]>([]);
  const [future, setFuture] = useState<MindmapData[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [linkFromId, setLinkFromId] = useState<string | null>(null);
  const [showImplicit, setShowImplicit] = useState(true);
  const [implicit, setImplicit] = useState<ImplicitFileRelation[]>([]);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [linkDialog, setLinkDialog] = useState<{ fromId: string; toId: string } | null>(null);

  const [vp, setVp] = useState({ x: 0, y: 0, scale: 1 });
  const [panning, setPanning] = useState(false);
  const panRef = useRef<{ pointerId: number; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef<{ id: number; data: MindmapData } | null>(null);

  useEffect(() => {
    if (initialId) setActiveId(initialId);
  }, [initialId]);

  useEffect(() => {
    if (activeId && state.mindmaps.some((m) => m.id === activeId)) return;
    setActiveId(state.mindmaps[0]?.id ?? null);
  }, [state.mindmaps, activeId]);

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

  const selectedNode = selectedId ? nodeMap.get(selectedId) ?? null : null;

  const createNewMap = async () => {
    const name = await promptDialog(
      bi('新建文件思维导图', 'New File Mind Map'),
      bi('导图主题名称（例如：RY26-0832 订单证据链、Q4 展品资料树）', 'Map title (e.g. Order RY26-0832 Logic Tree)'),
    );
    if (!name) return;
    await flushSave();
    const created = await attempt(() => api.mindmapCreate(name, ''), bi(`已创建「${name}」`, `Created "${name}"`));
    if (created) {
      onChanged();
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
    setSelectedId(n.id);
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
    setSelectedId(id);
    setEditingId(id);
    setEditText(title);
  }, [draft, applyData, bi]);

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
    setSelectedId(id);
    setEditingId(id);
    setEditText(title);
  }, [draft, nodeMap, applyData, addChild, bi]);

  const removeNode = useCallback((nodeId: string) => {
    if (!draft || nodeId === draft.rootId) return;
    const node = nodeMap.get(nodeId);
    const next = deleteSubtree(draft, nodeId);
    applyData(next);
    setSelectedId(node?.parentId ?? draft.rootId);
    toast(bi('已从导图移除（硬盘原文件未动）', 'Removed from mind map (disk file untouched)'), 'info');
  }, [draft, nodeMap, applyData, bi]);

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

  const moveNodeToParent = useCallback(async (nodeId: string, targetParentId: string) => {
    if (!draft || nodeId === draft.rootId || nodeId === targetParentId) return;
    const sub = collectDescendantIds(draft, nodeId);
    if (sub.has(targetParentId)) return;
    const next = reparentNode(draft, nodeId, targetParentId);
    if (next === draft) return;
    applyData(next);
    setSelectedId(nodeId);
    const movedFileIds = [...sub]
      .map((id) => nodeMap.get(id)?.fileId)
      .filter((fid): fid is number => typeof fid === 'number' && fid > 0);
    if (movedFileIds.length) {
      await syncMetadataForBranch(movedFileIds, targetParentId, next);
    }
  }, [draft, nodeMap, applyData, syncMetadataForBranch]);

  const attachFilesUnderNode = useCallback(async (fileIds: number[], targetParentId: string) => {
    if (!activeId || !draft || !fileIds.length) return;
    await flushSave();
    const res = await attempt(() => api.mindmapAddFiles(activeId, fileIds, targetParentId));
    if (!res) return;
    setRecord(res.record);
    setDraft(res.record.data);
    setPast([]);
    setFuture([]);
    if (res.nodeIds[0]) setSelectedId(res.nodeIds[0]);
    onChanged();
    if (res.added > 0) {
      await syncMetadataForBranch(fileIds, targetParentId, res.record.data);
    } else {
      toast(bi('这些文件已在该分支下', 'Files already exist under this branch'), 'info');
    }
  }, [activeId, draft, flushSave, onChanged, syncMetadataForBranch, bi]);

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
    if (!draft || editingId || attachOpen || linkDialog) return;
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
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && cur.id !== draft.rootId) {
      e.preventDefault();
      removeNode(cur.id);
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
      if (e.key === 'ArrowLeft' && cur.parentId) setSelectedId(cur.parentId);
      else if (e.key === 'ArrowRight' && children.length && !cur.collapsed) setSelectedId(children[0].id);
      else if (e.key === 'ArrowUp' && siblings.length) {
        const idx = siblings.findIndex((s) => s.id === cur.id);
        if (idx > 0) setSelectedId(siblings[idx - 1].id);
      } else if (e.key === 'ArrowDown' && siblings.length) {
        const idx = siblings.findIndex((s) => s.id === cur.id);
        if (idx >= 0 && idx < siblings.length - 1) setSelectedId(siblings[idx + 1].id);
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

  return (
    <div className="mm-shell" data-testid="mindmap-view">
      {sidebarOpen && (
        <aside className="mm-sidebar" data-testid="mm-sidebar">
          <div className="mm-side-head">
            <h3>{bi('文件思维导图', 'File Mind Maps')}</h3>
            <button type="button" className="btn btn-xs btn-primary" onClick={() => void createNewMap()} data-testid="mm-new-map">
              <Icon name="plus" size={12} /> {bi('新建', 'New')}
            </button>
          </div>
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
              <div className="spacer" />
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
            <button type="button" className="btn btn-primary" onClick={() => void createNewMap()} data-testid="mm-empty-new">
              <Icon name="plus" size={14} /> {bi('新建第一张文件思维导图', 'Create First Mind Map')}
            </button>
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
              void idsFromDrop(e).then((r) => {
                if (r.ids.length) void attachFilesUnderNode(r.ids, selectedId ?? draft.rootId);
              });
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
                    title={bi('点击选中起点，右键可移除', 'Click to jump to source')}
                    onClick={() => setSelectedId(lk.fromId)}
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
                    onClick={() => setSelectedId(arc.from.node.id)}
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

                return (
                  <div
                    key={n.id}
                    data-mm-node={n.id}
                    data-testid={`mm-node-${n.id}`}
                    data-color={n.color || ''}
                    draggable={!isRoot && !editing}
                    onDragStart={(e) => {
                      if (isRoot || editing) return;
                      e.dataTransfer.setData(MM_DRAG_MIME, n.id);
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
                        void idsFromDrop(e).then((r) => {
                          if (r.ids.length) void attachFilesUnderNode(r.ids, n.id);
                        });
                      }
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (linkFromId && linkFromId !== n.id) {
                        setLinkDialog({ fromId: linkFromId, toId: n.id });
                        setLinkFromId(null);
                        return;
                      }
                      setSelectedId(n.id);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      startEdit(n);
                    }}
                    className={[
                      'mm-node',
                      isRoot ? 'is-root' : '',
                      selectedId === n.id ? 'is-selected' : '',
                      linkFromId === n.id ? 'is-link-source' : '',
                      dropTargetId === n.id ? 'is-drop-target' : '',
                      isMissing ? 'is-missing' : '',
                    ].filter(Boolean).join(' ')}
                    style={{ left: x, top: y, width: w, height: h }}
                  >
                    <div className="mm-node-main">
                      <Icon name={n.fileId || n.fileName ? 'file' : isRoot ? 'mindmap' : 'layers'} size={14} />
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
                        {meta?.category && <span className="mm-chip">{meta.category}</span>}
                        {meta?.tags.slice(0, 1).map((t) => <span key={t} className="mm-chip">#{t}</span>)}
                        {n.bindCategory && <span className="mm-chip is-bind">{bi('同步:', 'Cat:')}{n.bindCategory}</span>}
                        {n.bindTag && <span className="mm-chip is-bind">#{n.bindTag}</span>}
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
              <span>{bi('Tab 子节点 · Enter 同级 · F2 重命名 · 拖拽改父分支（自动同步分类/标签）', 'Tab Child · Enter Sibling · F2 Rename · Drag to Re-parent & Sync')}</span>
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
                      <button type="button" className="link small" onClick={() => setSelectedId(otherId)}>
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
