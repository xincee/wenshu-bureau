import { useEffect, useState } from 'react';
import { OWNER_LABEL } from '../../core/knowledge';
import type { FindingQuote } from '../../core/lattice-evidence';
import { frameOf } from '../../core/projects';
import { api, fmtDate, type AppState, type BoardData, type BoardItem, type FileRow, type KbEntry } from '../api';
import { Folio } from '../BureauArt';
import { setDragIds, setDragKb } from '../dnd';
import { FileLabel } from '../FileLabel';
import { Thumb } from '../Grid';
import { Icon, Modal } from '../ui';
import { fieldText } from './boardGeometry';

export function QuoteList({ quotes, judgment, onPick, onClose }: {
  quotes: FindingQuote[];
  judgment: string;
  onPick: (quote: FindingQuote, trigger: HTMLButtonElement) => void;
  onClose: () => void;
}) {
  const groups = new Map<string, FindingQuote[]>();
  for (const quote of quotes) {
    const key = quote.ref + ' · ' + quote.direction + '引文';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(quote);
  }
  return <Modal title="查看引文" width={560} className="pb-quote-list" onClose={onClose}>
    <strong>{judgment}</strong>
    {Array.from(groups, ([label, rows], groupIndex) =>
      <section key={label} aria-label={label}>
        <h4>{label}（{rows.length}）</h4>
        {rows.map((q, i) => <button type="button" key={i} autoFocus={!groupIndex && !i}
          onClick={e => onPick(q, e.currentTarget)}>
          {q.quote}{q.reason && <small>{q.reason}，需核对</small>}
        </button>)}
      </section>)}
  </Modal>;
}

export function LibraryDrawer({ state, onClose, onAdd, onSelect }: { state: AppState; onClose: () => void; onAdd: (ids: number[]) => void; onSelect: (id: number) => void }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<FileRow[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  useEffect(() => {
    const t = setTimeout(() => void api.query({ q, sort: 'mtime_desc', limit: 80 }).then(setRows), q ? 180 : 0);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="pb-drawer" onMouseDown={(e) => e.stopPropagation()} data-testid="board-drawer">
      <div className="row center gap" style={{ marginBottom: 6 }}>
        <b>素材库</b>
        <span className="muted small">拖到画布上，或选中后点「加到画布」</span>
        <span className="spacer" />
        <button className="icon-btn" onClick={onClose}><Icon name="x" size={14} /></button>
      </div>
      <input className="input input-sm" placeholder="搜索文件…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="drawer-search" style={{ width: '100%' }} />
      <div className="pb-drawer-list">
        {rows.map((f) => (
          <div
            key={f.id}
            className={`pb-drawer-row ${picked.has(f.id) ? 'on' : ''}`}
            draggable
            onDragStart={(e) => setDragIds(e, picked.has(f.id) ? [...picked] : [f.id])}
            onClick={(e) => {
              const n = new Set(e.ctrlKey || e.shiftKey ? picked : []);
              if (n.has(f.id)) n.delete(f.id);
              else n.add(f.id);
              setPicked(n);
            }}
            onDoubleClick={() => onSelect(f.id)}
            title={f.path}
            data-testid="drawer-row"
          >
            <div className="pb-drawer-thumb"><Thumb f={f} hover={false} /></div>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="pb-fname"><FileLabel name={f.name} /></div>
              <div className="muted small">{f.category ?? '未分类'} · {fmtDate(f.mtime)}</div>
            </div>
          </div>
        ))}
        {!rows.length && <div className="muted small pad-s">没有找到文件。</div>}
      </div>
      <button className="btn btn-sm btn-primary" disabled={!picked.size} onClick={() => { onAdd([...picked]); setPicked(new Set()); }} data-testid="drawer-add">加到画布{picked.size ? `（${picked.size}）` : ''}</button>
      <div className="muted small" style={{ marginTop: 4 }}>{state.counts.all} 个文件可选 · 按住 Ctrl 多选</div>
    </div>
  );
}

/** 「添加知识」: knowledge entries to drag onto the canvas (or pick and add). */
export function KnowledgeDrawer({ onBoard, dataVersion, onClose, onAdd, onOpen }: { onBoard: Set<number>; dataVersion: number; onClose: () => void; onAdd: (ids: number[]) => void; onOpen: (id: number) => void }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<KbEntry[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  useEffect(() => {
    const t = setTimeout(() => void api.kbList({ q, sort: 'updated_desc' }).then((r) => setRows(r.entries.slice(0, 80))), q ? 180 : 0);
    return () => clearTimeout(t);
  }, [q, dataVersion]);
  return (
    <div className="pb-drawer" onMouseDown={(e) => e.stopPropagation()} data-testid="board-kb-drawer">
      <div className="row center gap" style={{ marginBottom: 6 }}>
        <b style={{ whiteSpace: 'nowrap' }}>知识库</b>
        <span className="muted small">拖到画布，或选中后点下方按钮</span>
        <span className="spacer" />
        <button className="icon-btn" onClick={onClose}><Icon name="x" size={14} /></button>
      </div>
      <input className="input input-sm" placeholder="搜索知识…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="kb-drawer-search" style={{ width: '100%' }} />
      <div className="pb-drawer-list">
        {rows.map((e) => (
          <div
            key={e.id}
            className={`pb-drawer-row pb-kb-row ${picked.has(e.id) ? 'on' : ''}`}
            draggable
            onDragStart={(ev) => setDragKb(ev, picked.has(e.id) ? [...picked] : [e.id])}
            onClick={(ev) => {
              const n = new Set(ev.ctrlKey || ev.shiftKey ? picked : []);
              if (n.has(e.id)) n.delete(e.id);
              else n.add(e.id);
              setPicked(n);
            }}
            onDoubleClick={() => onOpen(e.id)}
            title={e.question}
            data-testid="kb-drawer-row"
          >
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="pb-fname">{e.question}</div>
              <div className="muted small">{e.type || '未分类型'} · {OWNER_LABEL[e.owner]}{e.stale ? ' · 可能过期' : ''}{onBoard.has(e.id) ? ' · 已在画布上' : ''}</div>
            </div>
          </div>
        ))}
        {!rows.length && <div className="muted small pad-s">{q ? '没有找到知识。' : '知识库里还没有条目。'}</div>}
      </div>
      <button className="btn btn-sm btn-primary" disabled={!picked.size} onClick={() => { onAdd([...picked]); setPicked(new Set()); }} data-testid="kb-drawer-add">放到画布{picked.size ? `（${picked.size}）` : ''}</button>
      <div className="muted small" style={{ marginTop: 4 }}>卡片只是指向知识库里的条目，不会复制内容 · 按住 Ctrl 多选</div>
    </div>
  );
}

// ================================================================================================ file list

export function ProjectFiles({ projectId, state, onSelect }: { projectId: number; state: AppState; onSelect: (id: number) => void }) {
  const [b, setB] = useState<BoardData | null>(null);
  const [noteFiles, setNoteFiles] = useState<FileRow[]>([]);
  useEffect(() => {
    void api.getBoard(projectId).then(setB);
    void api.noteFiles(projectId).then(setNoteFiles);
  }, [projectId]);
  if (!b) return <div className="page muted">加载中…</div>;
  const files = new Map(b.files.map((f) => [f.id, f]));
  const frames = b.items.filter((i) => i.type === 'frame');
  const cards = b.items.filter((i) => i.type === 'file');
  const groups = new Map<string, BoardItem[]>();
  for (const c of cards) {
    const fr = frameOf(c, frames);
    const f = c.fileId !== null ? files.get(c.fileId) : undefined;
    const key = fr ? `分组「${fr.text || '未命名'}」` : `${f?.category ?? (f ? '未分类' : '已不在文枢')}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(c);
  }
  const extra = noteFiles.filter((f) => !cards.some((c) => c.fileId === f.id));
  return (
    <div className="page" data-testid="project-files">
      {!cards.length && !extra.length && <div className="empty-state"><Folio/><p>画布上还没有文件。</p></div>}
      {[...groups.entries()].map(([g, list]) => (
        <div key={g} className="rem-group">
          <h3>{g}（{list.length}）</h3>
          <table className="plan-table">
            <thead><tr><th style={{ width: '28%' }}>文件</th><th>位置</th><th>类别</th><th>字段</th><th>标签</th></tr></thead>
            <tbody>
              {list.map((c) => {
                const f = c.fileId !== null ? files.get(c.fileId) : undefined;
                return (
                  <tr key={c.id} onClick={() => f && onSelect(f.id)} style={{ cursor: f ? 'pointer' : 'default' }}>
                    <td>{f?.name ?? c.fileName}{!f && <span className="mini-badge off">已不在文枢</span>}{f && b.fileState[f.id] === 'offline' && <span className="mini-badge off">离线</span>}</td>
                    <td className="muted small path">{f?.path ?? c.filePath}</td>
                    <td>{f?.category ?? ''}</td>
                    <td className="small">{f ? state.fields.filter((fd) => f.fields[String(fd.id)]).map((fd) => `${fd.name}：${fieldText(f.fields[String(fd.id)])}`).join('；') : ''}</td>
                    <td className="small">{f?.tags.join('、')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
      {extra.length > 0 && (
        <div className="rem-group">
          <h3>只在笔记里提到（{extra.length}）</h3>
          {extra.map((f) => <div key={f.id} className="dupe-link" onClick={() => onSelect(f.id)}>{f.name} <span className="muted small">{f.path}</span></div>)}
        </div>
      )}
    </div>
  );
}

