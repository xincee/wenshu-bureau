import React, {useState} from 'react';
import {priorities, type sourceImpacts} from '../core/lattice-impact';

export function ImpactList({items,projectId,jump}:{
  items:ReturnType<typeof sourceImpacts>; projectId:number; jump:(ref:string,trigger:HTMLButtonElement)=>void;
}) {
  const key = 'lattice-priorities-'+projectId;
  const [enabled,setEnabled] = useState(()=>priorities.filter((_,i)=>localStorage.getItem(key)?.[i]!=='0'));
  if (!items.length) return null;
  const groups = items.map(item=>({...item,rows:item.rows.map(row=>({...row,active:row.tags.filter(t=>enabled.includes(t))}))}));
  const count = new Set(groups.flatMap(g=>g.rows.map(r=>r.index))).size;
  const flagged = new Set(groups.flatMap(g=>g.rows.filter(r=>r.active.length).map(r=>r.index))).size;
  return <details className="lg-impact" data-testid="source-impact">
    <summary>来源复核 · {count} 条相关判断{flagged>0 && ' · '+flagged+' 条重点关注'}</summary>
    <p>按历史引文列出可能受影响的判断。重点标签来自原有内容，尚未确认具体变化。</p>
    <fieldset><legend>本机此项目的重点关注项</legend>
      {priorities.map(t=><label key={t}><input type="checkbox" checked={enabled.includes(t)} onChange={()=>{
        const next = enabled.includes(t) ? enabled.filter(x=>x!==t) : [...enabled,t];
        localStorage.setItem(key,priorities.map(x=>next.includes(x)?1:0).join(''));
        setEnabled(next);
      }}/>{t}</label>)}
    </fieldset>
    {groups.map(group=><section key={group.ref}>
      <button type="button" className="lg-link" onClick={e=>jump(group.ref,e.currentTarget)}>{group.ref} · {group.reason} · 查看历史原文</button>
      {!group.rows.length && <p>未找到可核实的直接引文。</p>}
      {group.rows.map(row=><p key={row.index}><strong>{row.active.join(' · ')}</strong> {row.direction} · {row.judgment}</p>)}
    </section>)}
  </details>;
}
