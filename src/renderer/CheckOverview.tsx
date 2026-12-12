import {resultStatus,type ReviewResult,reviewBySource,reviewSourceKey,reviewTarget,reviewFileChoices,reviewCardLabels} from '../core/pin-comparison';
import {PinComparison} from './PinComparison';
import React, { useMemo, useState } from 'react';
import {evidenceDependencies,premiseMatches} from '../core/evidence-dependencies';
import {sourceLocation} from '../core/source-position';
import { QuoteContext } from './QuoteContext';
import { reviewFinding } from '../core/lattice-evidence';
import { usableJudgment } from '../core/lattice-coverage';
import { pinSource, projectChecks, type Report } from '../core/lattice';
import { CHECK_OUTCOMES, type CheckPin, type CheckRecord, type BoardItem, type BoardEdge } from '../core/projects';
import { confirmDialog, Modal } from './ui';

export function CheckOverview({ items, edges, stale:boardStale, result, saving, notices, suspended, recheck, unavailable, onToggle, onRecord, onLocate, onClose }: {
  suspended?:boolean;
  result?:ReviewResult;
  saving:string;
  recheck?:(card:string,key:string)=>void;
  unavailable?:(item:BoardItem)=>string;
  notices:import('./useRiskDeadlines').Notices;
  items: BoardItem[];
  edges: BoardEdge[];
  stale: ReadonlyMap<string, boolean>;
  onRecord?: (id: string, record?: CheckRecord) => void;
  onToggle?: (id: string) => void;
  onLocate: (id: string, returnToSource?:boolean) => void;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState<string>();
  const [filter, setFilter] = useState('全部');
  const [judgment, setJudgment] = useState('');
  const [expanded, setExpanded] = useState<string>();
  const [query, setQuery] = useState('');
  const status=useMemo(()=>result && resultStatus(result,items,boardStale,saving),[result,items,boardStale,saving]);
  const stale=useMemo(()=>result && !status?.result?new Map(boardStale).set(result.id,true):boardStale,[result,status,boardStale]);
  const tasks = useMemo(() => projectChecks(items, boardStale), [items, boardStale]);
  const [sourceKey,setKey]=useState('');
  const [choice,choose]=useState<string>();
  const setSourceKey=(key:string)=>{setKey(key);choose(undefined);};
  const groups=useMemo(()=>filter==='需复查'?reviewBySource(tasks,items,stale):[],[filter,tasks,items,stale]);
  const active=groups.find(g=>g.key===sourceKey);
  const choices=useMemo(()=>active?reviewFileChoices(active.key,active.card,items):[],[active,items]);
  const labels=useMemo(()=>choices.length?reviewCardLabels(choices,items,edges):[],[choices,items,edges]);
  const original=active && reviewTarget(active.key,active.card,items);
  const lostChoice=!!choice && !choices.some(c=>c.id===choice);
  const showPicker=choices.length>1 || (choices.length===1 && (!original?.item || lostChoice));
  const target=active && choice?reviewTarget(active.key,choice,items):original;
  const reason=target?.error || (target?.item && unavailable?.(target.item));
  const resultNotice=React.useRef<HTMLParagraphElement>(null);
  const previewButton=React.useRef<HTMLButtonElement>(null);
  const locateButton=React.useRef<HTMLButtonElement>(null);
  const picker=React.useRef<HTMLSelectElement>(null);
  const locating=React.useRef(false);
  const wasSuspended=React.useRef(false);
  React.useLayoutEffect(()=>{
    if(wasSuspended.current && !suspended){
      const target=locating.current?locateButton.current:resultNotice.current??previewButton.current;
      (target??picker.current??list.current?.querySelector<HTMLInputElement>('input[type=search]'))?.focus();
      locating.current=false;
    }
    wasSuspended.current=!!suspended;
  },[suspended]);
  const done = tasks.filter((t) => t.done).length;
  const review = tasks.filter((t) => t.warning).length;
  const recorded = tasks.filter(t => t.record).length;
  const counts = { 全部: tasks.length, 待核查: tasks.length - done, 已完成: done, 需复查: review, 已记录: recorded, ...(notices.size>0 || filter==='期限提醒' ? {期限提醒:notices.size} : {}) };
  const key = query.trim().toLowerCase();
  const visible = tasks.filter((t) => {
    if(active && !active.ids.has(t.id)) return false;
    if (filter==='期限提醒' && !notices.has(t.id)) return false;
    if (judgment && (t.record?.outcome ?? '未记录') !== judgment) return false;
    if (filter === '已记录' && !t.record) return false;
    if (filter === '需复查' && !t.warning) return false;
    if (filter === '待核查' && t.done) return false;
    if (filter === '已完成' && !t.done) return false;
    return [t.text,t.evidence?.title, t.original, t.perspective, t.record?.claim, t.record?.basis, ...t.record?.pins?.map(p=>p.context)??[], t.record?.outcome].some((s) => s?.toLowerCase().includes(key));
  });

  const returnTo = React.useRef<string | undefined>(undefined);
  const list = React.useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    if (editing || !returnTo.current) return;
    const target = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[data-edit-check]') ?? [])
      .find(button => button.dataset.editCheck === returnTo.current);
    (target ?? list.current?.querySelector<HTMLInputElement>('input[type=search]'))?.focus();
    returnTo.current = undefined;
  }, [editing]);
  const current = tasks.find(task => task.id === editing);
  if(suspended) return null;
  if (current && onRecord) return <RecordEditor key={current.id} task={current} onClose={() => setEditing(undefined)}
    onSave={record => { onRecord(current.id, record); setEditing(undefined); }} />;

  return (
    <Modal title="项目核查总览" onClose={onClose} width={760}>
      <section ref={list} className="check-overview" data-testid="check-overview">
        <div className="check-progress">
          <strong>任务进度 · 已完成 {done} / {tasks.length}</strong>
          <progress aria-label="任务完成进度" value={done} max={tasks.length || 1} />
          {!onToggle && <span>只读</span>}
        </div>
        <div className="lg-filters" role="group" aria-label="核查任务筛选">
          {Object.entries(counts).map(([label, count]) => (
            <button key={label} className="btn btn-sm" aria-pressed={filter === label}
              onClick={() => {setFilter(label);setSourceKey('');}}>{label} {count}</button>
          ))}
          <select aria-label="按人工判断筛选" value={judgment} onChange={e => setJudgment(e.target.value)}>
            <option value="">全部判断</option>
            {['未记录', ...CHECK_OUTCOMES].map(value => <option key={value}>{value}</option>)}
          </select>
          <input className="input" type="search" placeholder="搜索任务、视角或核查记录" aria-label="搜索核查任务"
            value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {!!groups.length && <section className="review-sources" data-testid="review-sources">
          <strong>按来源复查 · {review} 项任务</strong>
          <p>按全部需复查任务统计。同一任务可涉及多份资料，关联资料本身未必有变化。</p>
          <div role="group" aria-label="按来源筛选任务">
            {groups.map(g=><button key={g.key} type="button" aria-pressed={active===g}
              onClick={()=>setSourceKey(active===g?'':g.key)}>
              <b>{g.label} · {g.ids.size} 项</b>
              <span>已完成 {g.done} · 有人工判断 {g.recorded}</span>
              <span>{[g.ready?'可对照 '+g.ready:'',g.missing?'缺少同源快照 '+g.missing:'',g.unlinked?'无可定位的人工引用 '+g.unlinked:''].filter(Boolean).join(' · ')}</span>
            </button>)}
          </div>
          {active && active.key===result?.key && status &&
            <p role="status" tabIndex={-1} ref={resultNotice} data-testid="review-result">{status.message}</p>}
          {active && showPicker && <div className="review-file-choice">
            <label>选择同源文件卡
              <select ref={picker} value={target?.item?.id??''} onChange={e=>choose(e.target.value)}>
                {(!original?.item||lostChoice) && <option value="">请选择一张卡片</option>}
                {choices.map((item,i)=><option key={item.id} value={item.id}>
                  {item.id===active.card?'原卡片':'文件卡 '+(i+1)} · {labels[i]}
                </option>)}
              </select>
            </label>
            <p>{lostChoice?'所选卡片已移除或改绑，请重新选择。':!original?.item && '原卡已移除或改绑。'}这些卡片指向同一文件，卡片批注和关联资料可能不同。选择仅用于本次复查。</p>
          </div>}
          {active && <p role="status">{active.label} · 当前显示 {visible.length} 项　
            {active.missing>0 && recheck && (showPicker && !target?.item?null:reason?<span>{reason} </span>:target?.item &&
              <button type="button" className="btn btn-sm btn-primary" ref={previewButton} data-testid="review-preview"
                onClick={()=>recheck(target.item.id,active.key)}>预览重新分析</button>)}
            {target?.item && <button ref={locateButton} className="btn btn-sm" onClick={()=>{locating.current=true;onLocate(target.item.id,true);}}>定位来源卡片</button>}
            <button className="btn btn-sm" onClick={()=>setSourceKey('')}>全部来源</button></p>}
        </section>}
        {!visible.length && <p role="status">没有符合条件的核查任务　<button className="btn btn-sm"
          onClick={() => { setFilter('全部'); setSourceKey(''); setQuery(''); setJudgment(''); }}>清除筛选</button></p>}
        {visible.map((t) => (
          <article key={t.id}>
            <div>
              <small>{t.perspective}</small>
              <strong>{t.text || '未命名任务'}</strong>
              {notices.has(t.id) && <p className="lg-warning" data-testid="risk-due">{notices.get(t.id)?.label} · {notices.get(t.id)?.date}</p>}
              {t.evidence && <details className="risk-evidence" data-testid="risk-evidence">
                <summary>{t.evidence.title} · {t.risk?.over?'有来源超出设定范围':'分歧仍待核实'}</summary>
                <p>分析时的原文 · 请核对有效版本</p>
                {t.evidence.rows.map(row=><blockquote key={row.ref}>{row.ref} · {row.quote}</blockquote>)}
              </details>}
              {t.original && t.original !== t.text && <p>原始建议 · {t.original}</p>}
              <div className="check-state">
                <span>任务 · {t.done ? '已完成' : '待核查'}</span>
                <b>{t.warning ? '上次人工判断' : '人工判断'} · {t.record?.outcome ?? '未记录'}</b>
                {t.warning && <em>{t.warning}，请复查</em>}
              </div>
            </div>
            <div className="check-actions">
              {t.trace && <button className={t.warning || !onRecord ? 'btn btn-sm btn-primary' : 'btn btn-sm'} aria-expanded={expanded === t.id}
                aria-controls={'trace-' + t.id} onClick={() => setExpanded(expanded === t.id ? undefined : t.id)}>
                {expanded === t.id ? '收起依据' : '追溯依据'} · {t.trace.task.findings.length} 个视角
              </button>}
              {onRecord && <button data-edit-check={t.id} className={!t.record && !(t.warning && t.trace) ? 'btn btn-sm btn-primary' : 'btn btn-sm'}
                onClick={() => { returnTo.current = t.id; setEditing(t.id); }}>
                {t.record ? '编辑记录' : '记录核查'}
              </button>}
              {onToggle && <button className={t.record && !t.done && !t.warning ? 'btn btn-sm btn-primary' : 'btn btn-sm'} onClick={() => onToggle(t.id)}>
                {t.done ? '重新打开' : '标记完成'}
              </button>}
              <button className="btn btn-sm" onClick={() => onLocate(t.id)}>定位任务</button>
              {t.source && <button className="btn btn-sm" onClick={() => onLocate(t.source!)}>定位分析卡</button>}
            </div>
            {t.record && <section className="check-record" data-testid="check-record">
              <small>人工核查 · {t.record.outcome} · {t.originLabel}　{new Date(t.record.recordedAt).toLocaleString('zh-CN')}</small>
              {t.previous && t.record.riskSource && t.record.riskSource!==t.source &&
                <button className="lg-link" onClick={()=>onLocate(t.record!.riskSource!)}>定位记录时的分析卡</button>}
              <strong>{t.record.claim}</strong>
              <p>{t.record.basis || (!t.record.pins?.length && '未填写依据')}</p>
              <PinList latest={status?.result} selected={active?.key} pins={t.record.pins} report={t.trace?.report} compare={t.source && t.warning?{items,stale,parent:t.source}:undefined}/>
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

function TaskTrace({ trace, origin }: { origin?: string; trace: NonNullable<ReturnType<typeof projectChecks>[number]['trace']> }) {
  const { report, task } = trace;
  return <>
    <header>分析时的资料快照 · {report.question || '思维格栅'}</header>
    {task.findings.map((row, i) => origin && trace.origins[i] !== origin ? null : (
      <section key={i} className="check-finding">
        <h4>{report.models.find(m => m.id === row.model)?.name}</h4>
        <p>{row.judgment}</p>
        {row.counter && row.counter !== '未提供解释' && <p>其他解释 · {row.counter}</p>}
        {reviewFinding(row,report.sources).map(note => <p className="check-caution" key={note}>{note}</p>)}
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

export function PinList({pins,report,remove,compare,selected,latest}:{latest?:ReviewResult;selected?:string;compare?:{items:BoardItem[];stale:ReadonlyMap<string,boolean>;parent:string};pins?:CheckPin[];report?:Report;remove?:(i:number)=>void}) {
  return <>{pins?.map((pin,i)=>{
    const source=report && pinSource(report.sources,pin);
    const where=source && sourceLocation(source,pin.start,pin.text);
    return <div className="check-pin" key={JSON.stringify(pin)} data-testid="check-pin">
      <strong>{selected && source && reviewSourceKey(source)===selected && '当前来源 · '}{pin.ref} · {source?'快照第 '+(Array.from(source.text.slice(0,pin.start)).length+1)+' 字':'无法定位，请复核'}
        {where && ' · '+where}{source?.fileVersion && ' · 文件版本 '+source.fileVersion.revision}</strong>
      <p>{pin.context}</p>
      {source && <details onToggle={e=>{if(e.currentTarget.open) e.currentTarget.querySelector('mark')?.focus();}}>
        <summary>查看快照原文</summary>
        <div className="pin-source">{source.text.slice(0,pin.start)}<mark tabIndex={-1}>{pin.text}</mark>{source.text.slice(pin.start+pin.text.length)}</div>
      </details>}
      {source && compare && <PinComparison {...compare} latest={latest?.key===reviewSourceKey(source)?latest:undefined} old={source} pin={pin}/>}
      {remove && <button type="button" className="btn btn-sm" onClick={()=>remove(i)}>移除引用</button>}
    </div>;
  })}</>;
}

function BasisPicker({trace,index,pins,append}:{
  trace:NonNullable<ReturnType<typeof projectChecks>[number]['trace']>;
  index:number; pins:CheckPin[]; append:(value:CheckPin)=>void;
}) {
  const {report}=trace;
  const number=report.rows.indexOf(trace.task.findings[index])+1;
  const premises=useMemo(()=>evidenceDependencies(report).premises.filter(p=>p.rows.includes(number)),[report,number]);
  const [query,setQuery]=useState(premises[0]?.query??'');
  const [limit,setLimit]=useState(5);
  const hits=useMemo(()=>premiseMatches(report.sources,query),[report,query]);
  const search=(value:string)=>{setQuery(value);setLimit(5);};
  return <section className="basis-picker" data-testid="basis-picker">
    <details className="check-trace">
      <summary>从本次资料追加原文 · 第 {number} 条判断</summary>
      {premises.map(p=><button type="button" key={p.text} className="lg-link" onClick={()=>search(p.query)}>{p.text}</button>)}
      <label>查找原文片段<input type="search" className="input" maxLength={80} value={query}
        placeholder="输入至少两个字符" onChange={e=>search(e.target.value)}/></label>
      {query.trim().length>=2 && <small role="status">匹配 {hits.length} 处 · 仅追加到当前说法的草稿，请核对上下文后保存。</small>}
      {hits.slice(0,limit).map(hit=>{
        const source=report.sources.find(s=>s.id===hit.ref)!;
        const location=sourceLocation(source,hit.start,hit.text);
        const offset=Array.from(source.text.slice(0,hit.start)).length+1;
        const version=source.fileVersion?' · 文件版本 '+source.fileVersion.revision:'';
        const line='【快照 '+hit.ref+version+(location?' · '+location:'')+' · 命中第 '+offset+' 字】'+hit.context;
        const {ref,start,text,contextStart,context}=hit;
        const next={ref,start,text,contextStart,context};
        const reason=pins.some(p=>p.ref===ref && p.start===start && p.text===text)?'已追加':
          pins.length>=12?'已达 12 条引用上限':text.length>80?'请缩短关键词':'';
        return <blockquote key={hit.ref+':'+hit.start}>
          {hit.conditional && <strong>含条件词，请核实条件是否成立</strong>}
          <p>{line}</p>
          <button type="button" className="btn" disabled={!!reason} onClick={()=>append(next)}>{reason||'追加到核查依据'}</button>
        </blockquote>;
      })}
      {hits.length>limit && <button type="button" className="lg-link" onClick={()=>setLimit(limit+5)}>查看更多匹配</button>}
    </details>
  </section>;
}

function RecordEditor({ task, onSave, onClose }: {
  task: ReturnType<typeof projectChecks>[number];
  onSave: (record?: CheckRecord) => void;
  onClose: () => void;
}) {
  type Draft = Pick<CheckRecord, 'claim' | 'basis' | 'outcome' | 'pins'>;
  const { trace, record } = task;
  const saved = record?.origin ?? '';
  const [origin, select] = useState(saved);
  const [drafts, setDrafts] = useState(new Map<string, Draft>());
  const finding = trace?.task.findings[trace.origins.indexOf(origin)];
  const initial = (key: string): Draft => key === saved && record ? record : {
    claim: trace?.task.findings[trace.origins.indexOf(key)]?.judgment ?? '', basis: '', outcome: '仍无法判断',
  };
  const draft = drafts.get(origin) ?? initial(origin);
  const { claim, basis, outcome, pins=[] } = draft;
  const change = (patch: Partial<Draft>) => {
    const next = new Map(drafts);
    const value = { ...draft, ...patch };
    const base = initial(origin);
    if (value.claim === base.claim && value.basis === base.basis && value.outcome === base.outcome && JSON.stringify(value.pins??[])===JSON.stringify(base.pins??[])) next.delete(origin);
    else next.set(origin, value);
    setDrafts(next);
  };
  const save = async () => {
    const other = [...drafts.keys()].some(key => key !== origin);
    if (other && !await confirmDialog('只保存当前说法？', '其他说法的未保存修改将丢失。', '只保存当前说法', true)) return;
    onSave({ ...(task.evidence && task.source && {riskSource:task.source}), ...(origin ? { origin } : {}), ...(origin && pins.length && {pins}), outcome, claim: claim.trim(), basis: basis.trim(), recordedAt: Date.now() });
  };
  const cancel = async () => {
    if (!drafts.size || await confirmDialog('放弃修改？', '尚未保存的核查记录将丢失。', '放弃修改', true)) onClose();
  };
  return <Modal title="人工核查记录" onClose={cancel} width={580} footer={<>
    {task.record && <button className="btn" onClick={async () => {
      if (await confirmDialog('清除核查记录？', '保留任务进度和原始分析。', '清除记录', true)) onSave();
    }}>清除记录</button>}
    <button className="btn" onClick={cancel}>取消</button>
    <button className="btn btn-primary" disabled={!claim.trim() || (origin === saved && !drafts.has(origin) && !(task.recordWarning && task.warning===task.recordWarning && task.evidence))} onClick={save}>{task.recordWarning && task.warning===task.recordWarning?'按当前依据重新确认':'保存记录'}</button>
  </>}>
    <section className="check-editor">
      <strong>{task.text}</strong>
      {task.warning && <p role="alert">{task.warning}，请先核对最新资料。</p>}
      {task.evidence && <section className="risk-evidence">
        <strong>{task.evidence.title} · 当前分析</strong>
        {task.evidence.rows.map(row=><blockquote key={row.ref}>{row.ref} · {row.quote}</blockquote>)}
        {task.previous && task.recordWarning && <details>
          <summary>对照上次记录的依据</summary>
          {task.previous.rows.map(row=><blockquote key={row.ref}>{row.ref} · {row.quote}</blockquote>)}
        </details>}
      </section>}
      {trace && <fieldset><legend>说法来源</legend>
        <label><input type="radio" name="origin" checked={!origin} onChange={() => select('')} />手动填写</label>
        {trace.task.findings.map((row, i) => usableJudgment(row.judgment) && row.judgment.length <= 400 &&
          <label key={i}><input type="radio" name="origin" checked={origin === trace.origins[i]}
            onChange={() => select(trace.origins[i])} />{trace.report.models.find(m => m.id === row.model)?.name ?? row.model}</label>)}
      </fieldset>}
      <label>核查的说法
        <textarea className="input" rows={2} autoFocus maxLength={400} value={claim} onChange={e => change({ claim: e.target.value })}
          placeholder="例如，第二批设备款已到账" />
      </label>
      {finding && trace && <details key={origin} className="check-trace">
        <summary>核对原句和引文 · 支持 {finding.citations.length} · 反向 {finding.counterCitations?.length ?? 0}</summary>
        <TaskTrace trace={trace} origin={origin} />
      </details>}
      <fieldset><legend>证据是否支持这条说法？</legend>
        {CHECK_OUTCOMES.map(value => <label key={value}>
          <input type="radio" name="outcome" checked={outcome === value} onChange={() => change({ outcome: value })} />{value}
        </label>)}
      </fieldset>
      {finding && trace && !task.warning && <BasisPicker key={"basis:"+origin} trace={trace}
        index={trace.origins.indexOf(origin)} pins={pins} append={pin=>change({pins:[...pins,pin]})}/>}
      <PinList pins={pins} report={trace?.report} remove={i=>change({pins:pins.filter((_,j)=>i!==j)})}/>
      <label>核查依据（可选）
        <textarea className="input" maxLength={2000} rows={4} value={basis} onChange={e => change({ basis: e.target.value })}
          placeholder="记录查看过的资料、日期或尚缺的证据" />
      </label>
      <p>每项任务只保留一条记录。仅本地保存，不发送给 AI 或随项目分享。</p>
    </section>
  </Modal>;
}
