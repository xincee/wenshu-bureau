import React, { useMemo, useState } from 'react';
import { projectChecks } from '../core/lattice';
import type { BoardItem } from '../core/projects';
import { Modal } from './ui';

export function CheckOverview({ items, stale, onToggle, onLocate, onClose }: {
  items: BoardItem[];
  stale: ReadonlyMap<string, boolean>;
  onToggle?: (id: string) => void;
  onLocate: (id: string) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState('全部');
  const [query, setQuery] = useState('');
  const tasks = useMemo(() => projectChecks(items, stale), [items, stale]);
  const done = tasks.filter((t) => t.done).length;
  const review = tasks.filter((t) => t.warning).length;
  const counts = { 全部: tasks.length, 待核查: tasks.length - done, 已完成: done, 需复查: review };
  const key = query.trim().toLowerCase();
  const visible = tasks.filter((t) => {
    if (filter === '需复查' && !t.warning) return false;
    if (filter === '待核查' && t.done) return false;
    if (filter === '已完成' && !t.done) return false;
    return [t.text, t.original, t.perspective].some((s) => s?.toLowerCase().includes(key));
  });

  return (
    <Modal title="项目核查总览" onClose={onClose} width={760}>
      <section className="check-overview" data-testid="check-overview">
        <div className="check-progress">
          <strong>已完成 {done} / {tasks.length}</strong>
          <progress aria-label="任务完成进度" value={done} max={tasks.length || 1} />
          {!onToggle && <span>只读</span>}
        </div>
        <div className="lg-filters" role="group" aria-label="核查任务筛选">
          {Object.entries(counts).map(([label, count]) => (
            <button key={label} className="btn btn-sm" aria-pressed={filter === label}
              onClick={() => setFilter(label)}>{label} {count}</button>
          ))}
          <input className="input" type="search" placeholder="搜索任务、建议或视角" aria-label="搜索核查任务"
            value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {review > 0 && <p>需复查的任务仍保留原完成状态。</p>}
        {!visible.length && <p role="status">没有符合条件的核查任务</p>}
        {visible.map((t) => (
          <article key={t.id}>
            <div>
              <small>{t.done ? '已完成' : '待核查'} · {t.perspective}</small>
              <strong>{t.text || '未命名任务'}</strong>
              {t.original && t.original !== t.text && <p>原始建议 · {t.original}</p>}
              {t.warning && <span>{t.warning}，请复查</span>}
            </div>
            <div className="check-actions">
              {onToggle && <button className="btn btn-sm" onClick={() => onToggle(t.id)}>
                {t.done ? '重新打开' : '标记完成'}
              </button>}
              <button className="btn btn-sm" onClick={() => onLocate(t.id)}>定位任务</button>
              {t.source && <button className="btn btn-sm" onClick={() => onLocate(t.source!)}>定位分析卡</button>}
            </div>
          </article>
        ))}
      </section>
    </Modal>
  );
}
