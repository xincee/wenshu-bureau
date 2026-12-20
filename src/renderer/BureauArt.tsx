import React from 'react';
import {Icon} from './ui';

export function Folio() {
  return <img className="ws-folio" src="theme/folio.png" width="144" height="96" alt="" />;
}

const paths: Record<string,string> = {
  attendance:'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 15l3 3 5-5',
  payroll:'M3 5h18v14H3zM7 9h1m8 6h1M10 9l2 3 2-3m-4 4h4m-2 0v3',
  admin:'M3 8h18v12H3zM9 8V4h6v4M3 12l9 2 9-2M12 13v3',
  projects:'M3 4h7v7H3zM14 4h7v11h-7zM3 15h7v5H3zM14 19h7',
  'seal-studio':'M5 21h14M4 17v-3l6-2V9a4 4 0 1 1 4 0v3l6 2v3z',
  worklog:'M5 3h14v18H5zM3 8h4m-4 8h4m3-8h6m-6 4h6m-6 4h3',
};
export function OfficeIcon({id, fallback}:{id:string;fallback:string}) {
  return paths[id] ? <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round"><path d={paths[id]}/></svg>
    : <Icon name={fallback} size={18}/>;
}

export function ModeMap({cross=false}:{cross?:boolean}) {
  return <svg aria-hidden="true" className="ws-map" viewBox="0 0 100 48" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
    <path d="M3 10h14l7 7v21H3zM17 10v8h7M8 24h11M8 30h7"/>
    {cross ? <>
      <path opacity=".65" d="M24 24L46 6 74 24 46 42 24 24H74M46 6v36M74 24h12"/>
      {[6,24,42].map(y=><circle key={y} cx="46" cy={y} r="5" fill="currentColor"/>)}
      <path d="M86 24l6-6 6 6-6 6z" fill="currentColor"/>
    </> : <path d="M24 24h25m-6-6 6 6-6 6M62 11h33M62 24h26M62 37h20"/>}
  </svg>;
}

export function TemplatePreview({categories}:{categories:readonly string[]}) {
  const shown=categories;
  if(!shown.length) return null;
  return <div className="ws-preview">
    <Icon name="folder" size={17}/>
    <div>{shown.map((category,i)=><span key={i} title={category}>{category}</span>)}</div>
  </div>;
}

export function EvidenceMark({label}:{label:string}) {
  const shape=/冲突|分歧/.test(label)?'M2 3l12 10M2 13L14 3'
    : /部分匹配|不足|未核实|待|缺失|不完整/.test(label)?'M8 5v3m0 3v.2M8 1l7 13H1z'
    : /^(原文匹配|已核实|已确认)$/.test(label)?'M2 8l4 4 8-9':'M2 8h12';
  return <svg className="ws-mark" aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" fill="none"><path d={shape}/></svg>;
}
