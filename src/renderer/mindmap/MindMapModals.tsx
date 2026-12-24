import { useEffect, useMemo, useState } from 'react';
import {
  MINDMAP_LINK_KINDS,
  type MindmapGenerateMode,
  type MindmapGenerateOptions,
  type MindmapLinkKind,
  type MindmapOrganizePreview,
} from '../../core/mindmap';
import { api, fmtDate, type AppState, type FileRow } from '../api';
import { useLocale } from '../i18n';
import { Icon, Modal } from '../ui';
import { toRelativeDisplay } from './layout';

export function FileAttachModal({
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

export function LinkModal({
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

export function AutoGenerateModal({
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

export function OrganizePreviewModal({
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
