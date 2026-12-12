import React, {useState} from 'react';
import {priorities, type sourceImpacts} from '../core/lattice-impact';

export function ImpactList({items,projectId,jump,expanded}:{
  expanded:boolean; items:ReturnType<typeof sourceImpacts>; projectId:number; jump:(ref:string,trigger:HTMLButtonElement)=>void;
}) {
  const key = 'lattice-priorities-'+projectId;
  const [enabled,setEnabled] = useState(()=>priorities.filter((_,i)=>localStorage.getItem(key)?.[i]!=='0'));
  const [confirmed,setConfirmed] = useState<Record<string,string>>({});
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
     {groups.map(group=>{
      const comparison = group.comparison;
      const needsConsent = comparison?.sensitive && confirmed[group.ref]!==comparison.version;
      return <section key={group.ref}>
      <button type="button" className="lg-link" onClick={e=>jump(group.ref,e.currentTarget)}>{group.ref} · {group.reason} · 查看历史原文</button>
      {!group.rows.length && <p>未找到可核实的直接引文。</p>}
      {comparison && needsConsent && group.rows.length>0 && <div>
        <button type="button" className="lg-link" onClick={()=>setConfirmed({...confirmed,[group.ref]:comparison.version})}>
          允许本次在本机比对 {group.ref} 敏感便签
        </button>
      </div>}
      {group.rows.map(row=><div key={row.index}>
        <p><strong>{row.active.join(' · ')}</strong> {row.direction} · {row.judgment}</p>
        {comparison && !needsConsent && row.quotes.map(quote=><div className="lg-quote-status" key={quote}>
          {comparison.check(quote)}{(row.quotes.length>1 || quote!==row.judgment) && ' · '+quote}
        </div>)}
      </div>)}
    </section>;})}
  </details>;
}
