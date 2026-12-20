import {materialScope} from '../core/material-scope';
import { metricOverview, metricExcerpt, metricHints, type MetricLocation, type MetricPoint } from '../core/analysis-metrics';
import React, { useState } from 'react';
import { type Report } from '../core/lattice';
import { citationKey } from '../core/lattice-evidence';

type Jump = (ref:string, trigger:HTMLButtonElement, location?:MetricLocation)=>void;

function MetricChart({group,points,report,jump,stale}:{
  group:string; points:MetricPoint[]; report:Report; jump:Jump; stale?:boolean;
}) {
  const [selection,setChosen] = useState<MetricPoint[]>([]);
  const chosen = React.useMemo(()=>selection.filter(point=>points.includes(point)),[points,selection]);
  const panel = React.useRef<HTMLDivElement>(null);
  const first = React.useRef<HTMLInputElement>(null);
  const max = Math.max(...points.map(p=>p.value)) || 1;
  const context = React.useMemo(()=>new Map(points.map(point=>[point,metricExcerpt(report,point)])),[points,report]);
  const hints = metricHints([...context.values()]);
  const excerpts = chosen.map(point=>context.get(point));
  const [a,b] = excerpts;
  const differentTerms = a && b && JSON.stringify(a.terms) !== JSON.stringify(b.terms);
  const pending = !!(a?.pendingTerms.length || b?.pendingTerms.length);
  const shared = a && b && (a.source.id === b.source.id ||
    (!!a.source.card && a.source.card === b.source.card) || (!!a.source.entry && a.source.entry === b.source.entry));
  React.useLayoutEffect(()=>{
    if (chosen.length === 2) {
      panel.current?.focus({preventScroll:true});
      panel.current?.scrollIntoView({block:'nearest'});
    }
  },[chosen]);
  return <details open data-testid="metric-chart">
    <summary>原文数值对照 · {group}</summary>
    <div className="am-compare-head">
      <span role="status">{chosen.length === 2 ? '取消一项可更换' : '勾选两项核对原文'} · {chosen.length}/2</span>
      {!!chosen.length && <button type="button" className="lg-link" onClick={()=>{setChosen([]);requestAnimationFrame(()=>first.current?.focus());}}>清空选择</button>}
    </div>
    {hints.common && <small className="am-hint">全部数值 · {hints.common}</small>}
    {points.map((p,i)=>{
      const index = chosen.indexOf(p);
      const caption = p.caption.before + p.caption.amount + p.caption.after;
      const hint = hints.rows[i];
      return <div className="am-option" key={p.ref+':'+p.location.start} data-chosen={index>=0}>
        <label>
          <input ref={i===0 ? first : undefined} type="checkbox" checked={index>=0}
            aria-label={'对照第'+(i+1)+'项 · '+p.ref+' · '+caption+(hint ? '，'+hint : '')}
            disabled={index<0 && chosen.length===2}
            onChange={()=>setChosen(index<0 ? [...chosen,p] : chosen.filter(other=>other!==p))}/>
        </label>
        <button type="button" aria-label={p.ref+' · '+caption+(hint ? '，'+hint : '')} data-metric={p.ref + ':' + p.location.start} className="am-bar am-value" onClick={e => jump(p.ref, e.currentTarget, p.location)}>
          <span title={p.quote}>{p.ref} · {p.caption.before}<b className="metric-amount">{p.caption.amount}</b>{p.caption.after}
            {hint && !hints.common && <small className="am-hint">{hint}</small>}
          </span>
          <span aria-hidden="true"><i style={{ width: p.value / max * 100 + '%' }} /></span>
        </button>
      </div>;
    })}
    {chosen.length===2 && <div ref={panel} tabIndex={-1} role="group" aria-label={group+' · 两项原文'} className="am-compare" data-testid="metric-pair">
      {stale && <div className="lg-warning">历史片段 · 来源资料需复核</div>}
      {a && b ? <>
        <b>{shared ? '同一来源的两处记录' : '不同资料编号，独立性待核实'}</b>
        {(differentTerms || pending) && <div className="lg-warning">
          {differentTerms && '数值所在分句的限定词不同，请核对统计口径。'}
          {pending && '部分条件的适用范围不明确，请核对原文。'}
        </div>}
        <div className="am-excerpts">
          {excerpts.map((excerpt,i)=>excerpt && <section key={i}>
            <b>第 {points.indexOf(chosen[i])+1} 项 · {excerpt.source.id}</b>
            <p>{excerpt.before}<mark className="metric-amount">{chosen[i].location.text}</mark>{excerpt.after}</p>
            {(differentTerms || excerpt.terms.length>0) && <div className="am-terms">
              同一分句 · {excerpt.terms.join('、') || '未识别到限定词'}
            </div>}
            {excerpt.pendingTerms.length > 0 && <div className="am-terms warn-text">
              归属待核对 · {excerpt.pendingTerms.join('、')}
            </div>}
            <small>{materialScope(excerpt.source).label || (excerpt.source.layer === '选中' ? '起始卡片' : excerpt.source.layer)}
              {excerpt.partial && !materialScope(excerpt.source).partial && ' · 仅核对所示片段'}</small>
            <button type="button" className="lg-link" onClick={e=>jump(chosen[i].ref,e.currentTarget,chosen[i].location)}>
              定位第 {points.indexOf(chosen[i])+1} 项原文
            </button>
          </section>)}
        </div>
      </> : <p>无法唯一定位两项原文，请核对资料。</p>}
    </div>}
    <p className="lg-caption">同名同单位的数值仍需核对时间、对象和统计口径。</p>
  </details>;
}

export function AnalysisMap({ report, jump, jumpQuote, stale,reviews }: {
  reviews?:import('../core/projects').FindingReview[];
  stale?:boolean;
  report: Report;
  jumpQuote: (ref: string, quote: string, trigger: HTMLButtonElement, start?: number) => void;
  jump: Jump;
}) {
  const [active, setActive] = useState(0);
  const { charts: metrics, notes } = React.useMemo(() => metricOverview(report), [report]);
  const rows = report.rows;
  const decision=(i:number)=>reviews?.find(e=>e.index===i);
  const title=(i:number)=>{
    const entry=decision(i);
    return !entry?rows[i].judgment:entry.action==='修改'?'人工修订 · '+entry.text:
      (entry.action==='驳回'?'已驳回 · ':'已采纳 · ')+rows[i].judgment;
  };
  const links = rows.map(row => [
    ...row.citations.map(c => ({ ...c, opposing: false })),
    ...(row.counterCitations ?? []).map(c => ({ ...c, opposing: true })),
  ]);
  const sources = report.sources.filter(s => s.layer !== '问题').map(s => {
    const refs = links.map(group => group.filter(c => c.ref === s.id && citationKey(c.quote) &&
      citationKey(s.text).includes(citationKey(c.quote))));
    return { ...s, refs, count: refs.filter(group => group.length).length };
  });
  const name = (i: number) => report.models.find(m => m.id === rows[i].model)?.name ?? '要点';
  const related = metrics.flatMap(([metric, points]) => {
    const current = points.filter(p => p.indices.includes(active));
    return points.filter(p => current.some(c => c.ref !== p.ref))
      .flatMap(p => p.indices.filter(index => index !== active).map(index => ({ ...p, index, metric })));
  });
  const linked = sources.filter(s => s.refs[active]?.length);
  if (!rows.length) return null;
  return <section className="am" data-testid="analysis-map">
    <h4>重要信息 · {rows.length} 条</h4>
    <div className="am-list">
      {rows.map((r, i) => <button type="button" key={i} aria-pressed={active === i} onClick={() => setActive(i)}>
        <b>{i + 1} · {name(i)}</b><span>{title(i)}</span>
      </button>)}
    </div>
    {metrics.map(([key,points])=><MetricChart key={report.key+':'+key} group={key} points={points}
      report={report} stale={stale} jump={jump}/> )}
    {!!notes.length && <details data-testid="metric-notes">
      <summary>仅列原文 · {notes.length} 项未绘图</summary>
      {notes.map((note, i) => <p key={i}>
        <button type="button" className="lg-link" onClick={e => jump(note.ref, e.currentTarget, note.location)}>{note.ref}</button>
        {' '}<b>{note.reason}</b>　{note.quote}
      </p>)}
    </details>}
    <details open>
      <summary>内容连线 · 第 {active + 1} 条关联 {linked.length} 份资料</summary>
      <div className="am-tree">
        <strong>{title(active)}</strong>
        {decision(active)?.action==='修改' && <p>以下连线对应 AI 原稿，人工修订需重新核对依据。</p>}
        {linked.map(s => <div key={s.id} className="am-node">
          <button type="button" className="lg-link" onClick={e => jump(s.id, e.currentTarget)}>查看原文 · {s.id}</button>
          {s.refs[active].map((c, i) => <p key={i}><b className={c.opposing ? 'warn-text' : ''}>{c.opposing ? '反向' : '支持'}引文　</b>{c.quote}
            {(s.compareAt || c.start!==undefined) && <button type="button" className="lg-link" onClick={e => jumpQuote(c.ref, c.quote, e.currentTarget, c.start)}>定位引文</button>}
          </p>)}
          {s.refs.map((refs, i) => i !== active && !!refs.length &&
            <button type="button" className="am-peer" key={i} onClick={() => setActive(i)}>
              共用 {s.id} · 第 {i + 1} 条　{title(i)}
            </button>)}
        </div>)}
        {related.map((p, i) => <button key={i} type="button" className="am-peer" onClick={() => setActive(p.index)}>
          同指标 · {p.metric} · {p.ref} · 第 {p.index + 1} 条　{title(p.index)}
        </button>)}
        {!linked.length && <p>暂无匹配原文，不能建立资料连线。</p>}
      </div>
      <p className="lg-caption">连线表示引用、共用资料或同名指标，不能据此推断因果。请核对原文是否支持判断。</p>
      <p>下一步 · {rows[active].check}</p>
    </details>
    <details>
      <summary>资料引用分布 · {sources.length} 份资料</summary>
      <p className="lg-caption">每份资料被几条信息引用，含反向引文。共用资料不代表因果或独立佐证。</p>
      {sources.map(s => <button key={s.id} type="button" className="am-bar" onClick={e => jump(s.id, e.currentTarget)}>
        <span>{s.id} · {s.text.slice(0, 32)}</span>
        <span aria-hidden="true"><i style={{ width: s.count / rows.length * 100 + '%' }} /></span>
        <b>{s.count} 条</b>
      </button>)}
    </details>
  </section>;
}
