import type { DateChange } from '../core/date-change';
import { limitScope } from '../core/budget-limit';
import {deadlineScope} from '../core/budget-limit';
import { ProjectLimit } from './ProjectLimit';
import { changeCharts, type MetricChange } from '../core/analysis-metrics';
import { api } from './api';
import React, {useState} from 'react';
import {priorities, type sourceImpacts} from '../core/lattice-impact';

export function ImpactList({items,projectId,jump,expanded,reportKey}:{
  reportKey:string; expanded:boolean; items:ReturnType<typeof sourceImpacts>; projectId:number; jump:(ref:string,trigger:HTMLButtonElement)=>void;
}) {
  const key = 'lattice-priorities-'+projectId;
  const [enabled,setEnabled] = useState(()=>priorities.filter((_,i)=>localStorage.getItem(key)?.[i]!=='0'));
  if (!items.length) return null;
  const groups = items.map(item=>({...item,rows:item.rows.map(row=>({...row,active:row.tags.filter(t=>enabled.includes(t))}))}));
  const count = new Set(groups.flatMap(g=>g.rows.map(r=>r.index))).size;
  const flagged = new Set(groups.flatMap(g=>g.rows.filter(r=>r.active.length).map(r=>r.index))).size;
  return <details open={expanded} className="lg-impact" data-testid="source-impact">
    <summary>来源复核 · {count} 条相关判断{flagged>0 && ' · '+flagged+' 条重点关注'}</summary>
    <p>重点标签来自历史判断。原句仍在时，也请核对上下文。</p>
    <fieldset><legend>本机此项目的重点关注项</legend>
      {priorities.map(t=><label key={t}><input type="checkbox" checked={enabled.includes(t)} onChange={()=>{
        const next = enabled.includes(t) ? enabled.filter(x=>x!==t) : [...enabled,t];
        localStorage.setItem(key,priorities.map(x=>next.includes(x)?1:0).join(''));
        setEnabled(next);
      }}/>{t}</label>)}
    </fieldset>
    {groups.map(group=><ImpactGroup
      key={JSON.stringify([projectId,reportKey,group.ref,group.fileReview,group.comparison?.version])}
      projectId={projectId} reportKey={reportKey} group={group} jump={jump} />)}
  </details>;
}

type Group = ReturnType<typeof sourceImpacts>[number];
function ImpactGroup({projectId,reportKey,group,jump}:{
  projectId:number; reportKey:string; jump:(ref:string,trigger:HTMLButtonElement)=>void;
  group:Omit<Group,'rows'> & {rows:Array<Group['rows'][number] & {active:string[]}>};
}) {
  const [confirmed,setConfirmed] = useState(false);
  const [result,setResult] = useState<string[][]|null>();
  const [values,setValues] = useState<(MetricChange|null)[][]|null>();
  const [dates,setDates] = useState<(DateChange|null)[][]|null>();
  const [reading,setReading] = useState<'dates'|'values'>();
  const [busy,setBusy] = useState(false);
  const {ref,fileReview:file,comparison,rows} = group;
  const needsConsent = comparison?.sensitive && !confirmed;
  const rowNodes = React.useRef(new Map<number,HTMLDivElement>());
  const blocked = !!file && (!!file.unavailable || result===null || values===null || dates===null);
  const preview = React.useMemo(()=>{
    if (blocked) return;
    if ((!comparison || needsConsent) && !values) return;
    const entries = rows.flatMap((row,i)=>row.evidence.flatMap(({quote},j)=>{
      const change = values ? values[i][j] : comparison?.change(quote);
      return change ? [{row:row.index,j,change}] : [];
    }));
    const charts = changeCharts(entries);
    const locations = new Map(entries.map(e=>[e.row+':'+e.j,e.change.start]));
    const first = new Map<number,string>();
    for (const [key,start] of locations) if (!first.has(start)) first.set(start,key);
    return {charts,locations,first};
  },[blocked,comparison,needsConsent,rows,values]);
  const locate = (index:number)=>{
    const el = rowNodes.current.get(index);
    el?.focus({preventScroll:true});
    el?.scrollIntoView({block:'nearest'});
  };
  const compare = async(kind:'dates'|'values')=>{
    if (reading || !file?.revision || !result) return;
    if (kind==='dates' && dates) { setDates(undefined); return; }
    if (kind==='values' && values) { setValues(undefined); return; }
    const aligned = <T,>(next:T[][]|null)=>next && next.length===rows.length &&
      next.every((list,i)=>list.length===rows[i].evidence.length) ? next : null;
    setReading(kind);
    try {
      if (kind==='dates' && file.canCompareDates)
        setDates(aligned(await api.latticeFileDates(projectId,reportKey,ref,file.revision)));
      if (kind==='values' && file.canCompareValues)
        setValues(aligned(await api.latticeFileValues(projectId,reportKey,ref,file.revision)));
    } catch { if (kind==='dates') setDates(null); else setValues(null); }
    finally { setReading(undefined); }
  };
  const [recovering,setRecovering] = useState(false);
  const [recovery,setRecovery] = useState<Awaited<ReturnType<typeof api.latticeFileRecovery>>>();
  React.useEffect(()=>{
    if (!blocked) { setRecovery(undefined); return; }
    let current = true;
    api.latticeFileRecovery(projectId,reportKey,ref,file?.revision ?? 0).then(info=>{
      if (current) setRecovery(info);
    }).catch(()=>{ if (current) setRecovery({message:'暂时无法检查文件，请重试。'}); });
    return ()=>{current=false;};
  },[blocked,projectId,reportKey,ref,file?.revision]);
  const recover = async()=>{
    if (recovering || !recovery) return;
    setRecovering(true);
    try {
      const info = await api.latticeFileRecovery(projectId,reportKey,ref,file?.revision ?? 0,recovery.action);
      if (recovery.action==='refresh' && info.action==='refresh') {
        setResult(undefined);
        setValues(undefined);
        setDates(undefined);
      }
      setRecovery(info);
    } catch { setRecovery({message:'文件状态更新失败，请重新检查。'}); }
    finally { setRecovering(false); }
  };
  const check = async()=>{
    if (!file?.revision || busy || result) return;
    setBusy(true);
    try {
      const matches = await api.latticeFileCheck(projectId,reportKey,ref,file.revision);
      setResult(matches && matches.length===rows.length &&
        matches.every((list,i)=>list.length===rows[i].evidence.length) ? matches : null);
    } catch { setResult(null); }
    finally { setBusy(false); }
  };
  return <section data-testid={file ? 'file-quote-review' : undefined}>
    <button type="button" className="lg-link" onClick={e=>jump(ref,e.currentTarget)}>{ref} · {group.reason} · 查看历史原文</button>
    {!rows.length && <p>未找到可核实的直接引文。</p>}
    {!!rows.length && file && <div>
      {blocked ? <div data-testid="file-recovery" className="lg-warning">
        <div role="status">{recovery?.message ?? '正在检查原件和索引状态…'}</div>
        {recovery && <button className="lg-link" type="button" disabled={recovering} onClick={recover}>
          {recovering ? '更新中…' : recovery.action ? {update:'更新此文件索引',retry:'重新提取正文',refresh:'刷新文件状态'}[recovery.action] : '重新检查状态'}
        </button>}
      </div> :
        <button type="button" className="lg-link" aria-disabled={busy || !!result} onClick={check}>
          {busy ? '正在比对…' : result ? ref+' 已在本机比对' : '允许本次在本机比对 '+ref+' 文件正文'}
        </button>}
      <div role="status">
        {result && '仅核对已提取的文字，可能未覆盖全文。'}
      </div>
      {!blocked && result && file.canCompareDates && <div className="lg-file-values">
        <button type="button" className="lg-link" aria-pressed={!!dates} aria-disabled={!!reading} onClick={()=>compare('dates')}>
          {reading==='dates' ? '正在核对日期…' : dates ? '撤销本次日期授权 '+ref : '允许本次在本机读取 '+ref+' 的排期日期'}
        </button>
        <div role="status">
          {dates && !dates.some(list=>list.some(Boolean)) ? '未找到能可靠对照的日期变化，请核对原件。' :
           !dates ? '仅返回所引排期的新旧日期和自然日差，关闭后清除。' : null}
        </div>
      </div>}
      {!blocked && result && file.canCompareValues && <div className="lg-file-values">
        <button type="button" className="lg-link" aria-pressed={!!values} aria-disabled={!!reading} onClick={()=>compare('values')}>
          {reading==='values' ? '正在核对数值…' : values ? '撤销本次数值授权 '+ref : '允许本次在本机读取 '+ref+' 的可比数值'}
        </button>
        <div role="status">
          {values && !preview?.charts.size ? '未找到能可靠对照的数值变化，请核对原件。' :
           !values ? '仅返回已引用指标的可比数值，关闭后清除。' : null}
        </div>
      </div>}
    </div>}
    {comparison?.sensitive && !!rows.length && <div>
      <button type="button" className="lg-link" aria-pressed={confirmed} onClick={()=>setConfirmed(!confirmed)}>
        {confirmed ? '撤销本次比对 '+ref : '允许本次在本机比对 '+ref+' 敏感便签'}
      </button>
    </div>}
    {!!preview?.charts.size && <p className="lg-change-summary" role="status">
      当前预览 · {preview.charts.size} 项数值变化，仅含 {ref} 可比引文。历史报告保留原值。
    </p>}
    {rows.map((row,i)=><div key={row.index} className="lg-impact-row" tabIndex={-1}
      ref={el=>{if(el) rowNodes.current.set(row.index,el); else rowNodes.current.delete(row.index);}}>
      <p>{row.active.length>0 && <strong>{row.active.join(' · ')} · </strong>}<ReviewText text={row.judgment}/></p>
      {row.evidence.map(({quote,direction},j)=>{
        const status = comparison && !needsConsent ? comparison.check(quote) : blocked ? undefined : result?.[i]?.[j];
        const key = row.index+':'+j;
        const start = preview?.locations.get(key);
        const chart = start===undefined ? undefined : preview?.charts.get(start);
        const date = blocked || chart || needsConsent ? undefined : dates?.[i]?.[j] ??
          (status==='当前未找到原句' ? comparison?.dateChange(quote) : undefined);
        const deadline=date && group.cardId && deadlineScope(group.cardId,quote);
        const same = quote===row.judgment;
        return <div className="lg-impact-proof" key={quote}>
          <span>{direction}{same && !status && ' · 与判断相同'}</span>{!same && <ReviewText text={quote}/>}
          {chart ? (preview?.first.get(chart.change.start)===key ?
            <ChangeChart projectId={projectId} card={group.cardId} change={chart.change} max={chart.max} rows={[...chart.rows]} locate={locate}/> :
            <button type="button" className="lg-link" onClick={()=>locate([...chart.rows][0])}>
              查看同一引文的变化图
            </button>) : date ? <div className="lg-date-change" data-testid="date-change">
              <b>{date.days>0?'推迟':'提前'} {Math.abs(date.days)} 个自然日</b>
              <div><span>原日期</span> <time>{date.before}</time></div>
              <div><span>现日期</span> <time>{date.after}</time></div>
              {deadline && <ProjectLimit key={deadline} projectId={projectId} scope={deadline} date={date}/>}
            </div> : status && <div className="lg-quote-status"  data-inline={same}>{status}</div>}
        </div>;
      })}
    </div>)}
  </section>;
}

function ReviewText({text}:{text:string}) {
  return <>{text.split(/(\d{4}年\d{1,2}月\d{1,2}日|\d{4}-\d{2}-\d{2})/u).map((part,index)=>
    index%2 ? <time key={index} className="lg-review-date">{part}</time> : part)}</>;
}

function ChangeChart({projectId,card,change,max,rows,locate}:{
  projectId:number;card?:string;
  change:MetricChange;max:number;rows:number[];locate:(index:number)=>void;
}) {
  const scope = card && limitScope(card,change);
  return <figure className="lg-metric-change"  data-testid="metric-change">
    <figcaption>{change.group}<b>变化 {change.difference}</b></figcaption>
    {([['原值',change.before,change.oldValue],['现值',change.after,change.newValue]] as const).map(([label,text,value])=>
      <div key={label} data-current={label==='现值'}>
        <span>{label}</span>
        <span aria-hidden="true"><i style={{width:(max ? value/max*100 : 0)+'%'}} /></span>
        <b>{text}</b>
      </div>)}
    {scope && <ProjectLimit key={scope} projectId={projectId} scope={scope} change={change}/>}
    {rows.length>1 && <footer>同一引文还用于{rows.slice(1).map(index=>
      <button key={index} type="button" className="lg-link" onClick={()=>locate(index)}>判断 {index+1}</button>)}</footer>}
  </figure>;
}
