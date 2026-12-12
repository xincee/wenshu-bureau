import {SnapshotSearch} from './SnapshotSearch';
import React,{useMemo,useState} from 'react';
import {comparePin,comparisonSources,pinDifference,pinReview,type PinFilter} from '../core/pin-comparison';
import {sourceLocation} from '../core/source-position';
import type {BoardItem,CheckPin} from '../core/projects';
import type {Material} from '../core/lattice';

type Props={latest?:import('../core/pin-comparison').ReviewResult;items:BoardItem[];stale:ReadonlyMap<string,boolean>;parent:string;old:Material;pin:CheckPin};
export function PinComparison(props:Props){
  const [open,setOpen]=useState(false);
  return <details className="pin-comparison" data-testid="pin-comparison" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>对照其他已保存的快照{props.latest && ' · 含本次分析'}</summary>
    {open && <Compare {...props}/>}
  </details>;
}
function Compare({items,stale,parent,old,pin,latest}:Props){
  const options=useMemo(()=>comparisonSources(items,stale,parent,old),[items,stale,parent,old]);
  const recent=options.filter(o=>o.id===latest?.id && o.source.card===latest.card && o.source.layer==='选中');
  const [key,select]=useState(()=>recent.length===1 && !recent[0].source.sensitive?recent[0].id+':'+recent[0].source.id:'');
  const [limit,setLimit]=useState(5);
  const [filter,setFilter]=useState<PinFilter>('全部');
  const [originalOrder,setOriginalOrder]=useState(false);
  const id=(o:typeof options[number])=>o.id+':'+o.source.id;
  const source=options.find(o=>id(o)===key)?.source;
  const hits=useMemo(()=>source?comparePin(old,pin,source):[],[old,pin,source]);
  const {counts,visible,overlap}=useMemo(()=>pinReview(hits,filter,originalOrder),[hits,filter,originalOrder]);
  if(!options.length) return <p>没有可对照的同源快照。请重新分析这份资料并保存到看板。</p>;
  return <>
    <label>选择同源快照<select className="input" value={source?key:''} onChange={e=>{select(e.target.value);setLimit(5);setFilter('全部');setOriginalOrder(false);}}>
      <option value="">请选择</option>
      {[...recent,...options.filter(o=>!recent.includes(o))].map((o,i)=><option key={id(o)} value={id(o)}>{recent.includes(o)?'本次分析 · ':''}{i+1} · {o.title.slice(0,35)} · {o.source.id}
        {o.source.fileVersion && ' · 文件版本 '+o.source.fileVersion.revision}{o.source.sensitive?' · 敏感资料':''}</option>)}
    </select></label>
    {source && <>
      {hits.length>1 && <div className="pin-filters" role="group" aria-label="按变化筛选">
        {(Object.keys(counts) as PinFilter[]).filter(tag=>counts[tag]>0).map(tag=>
          <button key={tag} type="button" className="btn btn-sm" aria-pressed={filter===tag}
            onClick={()=>{setFilter(tag);setLimit(5);}}>{tag} {counts[tag]}</button>)}
        <label><input type="checkbox" checked={originalOrder} onChange={e=>{setOriginalOrder(e.target.checked);setLimit(5);}}/>按原文顺序</label>
      </div>}
      <p role="status">{hits.length?<>共 {hits.length} 处候选{hits.length>1 && <> · {originalOrder?'原文顺序':'重点变化优先'} · 显示 {Math.min(limit,visible.length)} / {visible.length}</>}。
        {overlap && '同一处可有多类变化，总数只计一次。'}</>:'快照内未找到对应原句，可能未收录或已改写。'}仅供对照，原记录保持不变。</p>
      <SnapshotSearch key={key} source={source} unmatched={!hits.length}/>
      {visible.slice(0,limit).map(({hit:h,number})=><blockquote key={key+":"+h.start}>
        {hits.length>1 && <small>原文候选 {number} · </small>}
        <strong>{h.changes.join('、')}</strong> · {sourceLocation(source,h.start,h.text)??'快照第 '+(Array.from(source.text.slice(0,h.start)).length+1)+' 字'}
        <div className="pin-pair">
          {pinDifference(pin.context,h.text).map((parts,i)=><div key={i}>
            <b>{i?'对照快照':'核查时'}</b>
            <p>{parts.map((part,j)=>!part.changed?part.text:i?<ins key={j}>{part.text}</ins>:<del key={j}>{part.text}</del>)}</p>
          </div>)}
        </div>
        <details onToggle={e=>{if(e.currentTarget.open)e.currentTarget.querySelector('mark')?.focus();}}>
          <summary>查看候选上下文</summary>
          <div className="pin-source">{source.text.slice(Math.max(0,h.start-240),h.start)}<mark tabIndex={-1}>{h.text}</mark>{source.text.slice(h.start+h.text.length,h.start+h.text.length+240)}</div>
        </details>
      </blockquote>)}
      {visible.length>limit && <button className="lg-link" onClick={()=>setLimit(limit+5)}>查看更多候选</button>}
    </>}
  </>;
}
