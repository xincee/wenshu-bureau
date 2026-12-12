import React,{useMemo,useState} from 'react';
import {comparePin,comparisonSources} from '../core/pin-comparison';
import {sourceLocation} from '../core/source-position';
import type {BoardItem,CheckPin} from '../core/projects';
import type {Material} from '../core/lattice';

type Props={items:BoardItem[];stale:ReadonlyMap<string,boolean>;parent:string;old:Material;pin:CheckPin};
export function PinComparison(props:Props){
  const [open,setOpen]=useState(false);
  return <details data-testid="pin-comparison" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>对照其他已保存的快照</summary>
    {open && <Compare {...props}/>}
  </details>;
}
function Compare({items,stale,parent,old,pin}:Props){
  const options=useMemo(()=>comparisonSources(items,stale,parent,old),[items,stale,parent,old]);
  const [key,select]=useState('');
  const [limit,setLimit]=useState(5);
  const id=(o:typeof options[number])=>o.id+':'+o.source.id;
  const source=options.find(o=>id(o)===key)?.source;
  const hits=useMemo(()=>source?comparePin(old,pin,source):[],[old,pin,source]);
  if(!options.length) return <p>没有可对照的同源快照。请重新分析这份资料并保存到看板。</p>;
  return <>
    <label>选择同源快照<select className="input" value={source?key:''} onChange={e=>{select(e.target.value);setLimit(5);}}>
      <option value="">请选择</option>
      {options.map((o,i)=><option key={id(o)} value={id(o)}>{i+1} · {o.title.slice(0,35)} · {o.source.id}
        {o.source.fileVersion && ' · 文件版本 '+o.source.fileVersion.revision}{o.source.sensitive?' · 敏感资料':''}</option>)}
    </select></label>
    {source && <>
      <p role="status">{hits.length>1?'发现多处候选，请逐条核对':hits.length?'找到一处候选':'快照内未找到对应原句，可能未收录或已改写'}。仅供对照，原记录保持不变。</p>
      {hits.slice(0,limit).map(h=><blockquote key={h.start}>
        <strong>{h.changes.join('、')}</strong> · {sourceLocation(source,h.start,h.text)??'快照第 '+(Array.from(source.text.slice(0,h.start)).length+1)+' 字'}
        <p>{h.text}</p>
      </blockquote>)}
      {hits.length>limit && <button className="lg-link" onClick={()=>setLimit(limit+5)}>查看更多候选</button>}
    </>}
  </>;
}
