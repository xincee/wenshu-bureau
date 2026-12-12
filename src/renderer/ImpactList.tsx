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
  const [busy,setBusy] = useState(false);
  const {ref,fileReview:file,comparison,rows} = group;
  const needsConsent = comparison?.sensitive && !confirmed;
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
      {file.unavailable ? <p>{file.unavailable}</p> :
        <button type="button" className="lg-link" aria-disabled={busy || !!result} onClick={check}>
          {busy ? '正在比对…' : result ? ref+' 已在本机比对' : '允许本次在本机比对 '+ref+' 文件正文'}
        </button>}
      <div role="status">
        {result===null && '无法确认索引版本，请刷新文件状态后重试。'}
        {result && '仅核对已提取的文字，可能未覆盖全文。'}
      </div>
    </div>}
    {comparison?.sensitive && !!rows.length && <div>
      <button type="button" className="lg-link" aria-disabled={confirmed} onClick={()=>setConfirmed(true)}>
        {confirmed ? ref+' 已在本机比对' : '允许本次在本机比对 '+ref+' 敏感便签'}
      </button>
    </div>}
    {rows.map((row,i)=><div key={row.index} className="lg-impact-row">
      <p>{row.active.length>0 && <strong>{row.active.join(' · ')} · </strong>}{row.judgment}</p>
      {row.evidence.map(({quote,direction},j)=>{
        const status = comparison && !needsConsent ? comparison.check(quote) : result?.[i]?.[j];
        const change = status==='当前未找到原句' && !needsConsent ? comparison?.change(quote) : undefined;
        const same = quote===row.judgment;
        return <div className="lg-impact-proof" key={quote}>
          <span>{direction}{same && !status && ' · 与判断相同'}</span>{!same && quote}
          {change ? <div className="lg-metric-change" data-testid="metric-change">
            <span>原值 {change.before}</span><b>现值 {change.after}</b><span>变化 {change.difference}</span>
          </div> : status && <div className="lg-quote-status"  data-inline={same}>{status}</div>}
        </div>;
      })}
    </div>)}
  </section>;
}
