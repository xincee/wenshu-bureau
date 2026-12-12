import React, { useMemo, useState } from 'react';
import { QuoteContext } from './QuoteContext';
import { reviewFinding } from '../core/lattice-evidence';
import { projectChecks } from '../core/lattice';
import { CHECK_OUTCOMES, type CheckRecord, type BoardItem } from '../core/projects';
import { confirmDialog, Modal } from './ui';

export function CheckOverview({ items, stale, onToggle, onRecord, onLocate, onClose }: {
  items: BoardItem[];
  stale: ReadonlyMap<string, boolean>;
  onRecord?: (id: string, record?: CheckRecord) => void;
  onToggle?: (id: string) => void;
  onLocate: (id: string) => void;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState<string>();
  const [filter, setFilter] = useState('全部');
  const [expanded, setExpanded] = useState<string>();
  const [query, setQuery] = useState('');
  const tasks = useMemo(() => projectChecks(items, stale), [items, stale]);
  const done = tasks.filter((t) => t.done).length;
  const review = tasks.filter((t) => t.warning).length;
  const recorded = tasks.filter(t => t.record).length;
  const counts = { 已记录: recorded, 全部: tasks.length, 待核查: tasks.length - done, 已完成: done, 需复查: review };
  const key = query.trim().toLowerCase();
  const visible = tasks.filter((t) => {
    if (filter === '已记录' && !t.record) return false;
    if (filter === '需复查' && !t.warning) return false;
    if (filter === '待核查' && t.done) return false;
    if (filter === '已完成' && !t.done) return false;
    return [t.text, t.original, t.perspective, t.record?.claim, t.record?.basis, t.record?.outcome].some((s) => s?.toLowerCase().includes(key));
  });

  const current = tasks.find(task => task.id === editing);
  if (current && onRecord) return <RecordEditor key={current.id} task={current} onClose={() => setEditing(undefined)}
    onSave={record => { onRecord(current.id, record); setEditing(undefined); }} />;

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
          <input className="input" type="search" placeholder="搜索任务、视角或核查记录" aria-label="搜索核查任务"
            value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <p>完成状态只记录核查进度。事实是否成立仍需对照证据判断。</p>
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
              {t.trace && <button className="btn btn-sm" aria-expanded={expanded === t.id}
                aria-controls={'trace-' + t.id} onClick={() => setExpanded(expanded === t.id ? undefined : t.id)}>
                {expanded === t.id ? '收起依据' : '追溯依据'} · {t.trace.task.findings.length} 个视角
              </button>}
              {onRecord && <button className="btn btn-sm" onClick={() => setEditing(t.id)}>
                {t.record ? '编辑记录' : '记录核查'}
              </button>}
              {onToggle && <button className="btn btn-sm" onClick={() => onToggle(t.id)}>
                {t.done ? '重新打开' : '标记完成'}
              </button>}
              <button className="btn btn-sm" onClick={() => onLocate(t.id)}>定位任务</button>
              {t.source && <button className="btn btn-sm" onClick={() => onLocate(t.source!)}>定位分析卡</button>}
            </div>
            {t.record && <section className="check-record" data-testid="check-record">
              <small>人工核查 · {t.record.outcome}　{new Date(t.record.recordedAt).toLocaleString('zh-CN')}</small>
              <strong>{t.record.claim}</strong>
              <p>{t.record.basis || '未填写依据'}</p>
            </section>}
            {t.trace && <section className="check-trace" id={'trace-' + t.id} hidden={expanded !== t.id}>
              {expanded === t.id && <TaskTrace trace={t.trace} />}
            </section>}
          </article>
        ))}
      </section>
    </Modal>
  );
}

function TaskTrace({ trace }: { trace: NonNullable<ReturnType<typeof projectChecks>[number]['trace']> }) {
  const { report, task } = trace;
  return <>
    <header>分析时的资料快照 · {report.question || '思维格栅'}</header>
    {task.findings.map((row, i) => (
      <section key={i} className="check-finding">
        <h4>{report.models.find(m => m.id === row.model)?.name}</h4>
        <p>{row.judgment}</p>
        {row.counter && row.counter !== '未提供解释' && <p>其他解释 · {row.counter}</p>}
        {reviewFinding(row).map(note => <p className="check-caution" key={note}>{note}</p>)}
        {[row.citations, row.counterCitations ?? []].map((citations, side) => (
          <div key={side}>
            {citations.map((citation, index) => (
              <blockquote key={index} data-direction={side ? '反向' : '支持'}>
                <b>{side ? '反向' : '支持'}引文 · {citation.ref}</b>
                <p>{citation.quote}</p>
                <QuoteContext report={report} citation={citation} />
              </blockquote>
            ))}
            {side === 1 && !citations.length && <p>无可核对的反向引文</p>}
          </div>
        ))}
      </section>
    ))}
  </>;
}

function RecordEditor({ task, onSave, onClose }: {
  task: ReturnType<typeof projectChecks>[number];
  onSave: (record?: CheckRecord) => void;
  onClose: () => void;
}) {
  const [claim, setClaim] = useState(task.record?.claim ?? '');
  const [basis, setBasis] = useState(task.record?.basis ?? '');
  const [outcome, setOutcome] = useState<CheckRecord['outcome']>(task.record?.outcome ?? '仍无法判断');
  const dirty = claim !== (task.record?.claim ?? '') || basis !== (task.record?.basis ?? '') ||
    outcome !== (task.record?.outcome ?? '仍无法判断');
  const cancel = async () => {
    if (!dirty || await confirmDialog('放弃修改？', '尚未保存的核查记录将丢失。', '放弃修改', true)) onClose();
  };
  return <Modal title="人工核查记录" onClose={cancel} width={580} footer={<>
    {task.record && <button className="btn" onClick={async () => {
      if (await confirmDialog('清除核查记录？', '保留任务进度和原始分析。', '清除记录', true)) onSave();
    }}>清除记录</button>}
    <button className="btn" onClick={cancel}>取消</button>
    <button className="btn btn-primary" disabled={!claim.trim() || !dirty} onClick={() =>
      onSave({ outcome, claim: claim.trim(), basis: basis.trim(), recordedAt: Date.now() })}>保存记录</button>
  </>}>
    <section className="check-editor">
      <strong>{task.text}</strong>
      {task.warning && <p role="alert">{task.warning}，请先核对最新资料。</p>}
      <label>核查的说法
        <input className="input" autoFocus maxLength={400} value={claim} onChange={e => setClaim(e.target.value)}
          placeholder="例如，第二批设备款已到账" />
      </label>
      <fieldset><legend>现有依据对这条说法的判断</legend>
        {CHECK_OUTCOMES.map(value => <label key={value}>
          <input type="radio" name="outcome" checked={outcome === value} onChange={() => setOutcome(value)} />{value}
        </label>)}
      </fieldset>
      <label>核查依据（可选）
        <textarea className="input" maxLength={2000} rows={4} value={basis} onChange={e => setBasis(e.target.value)}
          placeholder="记录查看过的资料、日期或尚缺的证据" />
      </label>
      <p>记录保存在本地项目中，不改变任务进度和原始判断，不随 AI 分析或项目分享发送。</p>
    </section>
  </Modal>;
}
