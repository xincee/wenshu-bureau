import React,{useMemo,useState} from 'react';
import type {Material} from '../core/lattice';
import {searchSnapshot,snapshotScope} from '../core/snapshot-search';
import {sourceLocation} from '../core/source-position';

export function SnapshotSearch({source,unmatched,preview=false}:{source:Material;unmatched:boolean;preview?:boolean}){
  const [query,setQuery]=useState('');
  const [limit,setLimit]=useState(5);
  const hits=useMemo(()=>searchSnapshot(source,query),[source,query]);
  const scope=snapshotScope(source);
  const raw=source.text;
  const value=query.trim();
  const terms=new Set(value.split(/\s+/u));
  const message=!value?'':terms.size>6?'最多输入六个关键词。':[...terms].join('').length<2?'请至少输入两个字符。':
    hits.length?'找到 '+hits.length+' 句，仅供人工核对。':scope.partial?'已收录片段中未找到，请扩大资料范围后再分析。':'未找到同句匹配，可减少关键词或换用其他表述。';
  if(!scope.available) return <p>{scope.label}。请更新资料后再核对。</p>;
  return <details className="snapshot-search" open={unmatched} data-testid="snapshot-search">
    <summary>{preview?'在本次正文预览中查找':'在这份快照中查找'}</summary>
    <p>{scope.label}{scope.partial?' · 覆盖范围有限，未找到不代表原文不存在。':preview?' · 仅搜索当前预览，关键词不会填入分析问题。':' · 仅搜索已保存的内容。'}</p>
    <label>关键词
      <input className="input" type="search" value={query} maxLength={100} placeholder="例如，预算 审批"
        onChange={e=>{setQuery(e.target.value);setLimit(5);}}/>
    </label>
    <p>用空格分隔，同一句须包含全部关键词。请核对否定词和适用条件。</p>
    <p role="status">{message}</p>
    {hits.slice(0,limit).map(hit=>{
      const first=hit.matches[0];
      const last=hit.matches[hit.matches.length-1];
      const previousGap=raw.lastIndexOf('【中间省略】',first.start);
      const left=Math.max(scope.start,first.start-140,previousGap<0?0:previousGap+'【中间省略】'.length);
      const gap=raw.indexOf('【中间省略】',last.start);
      const right=Math.min(gap<0?raw.length:gap,last.start+last.text.length+140);
      return <details key={query+':'+hit.start} onToggle={e=>{if(e.currentTarget.open)e.currentTarget.querySelector('mark')?.focus();}}>
        <summary>{sourceLocation(source,first.start,first.text)??(preview?'预览第 ':'快照第 ')+(Array.from(raw.slice(0,first.start)).length+1)+' 字'} · {raw.slice(Math.max(hit.start,first.start-20),Math.min(hit.end,first.start+first.text.length+30))}</summary>
        <div className="pin-source">{raw.slice(left,first.start)}{hit.matches.map((m,i)=><React.Fragment key={m.start}>
          <mark tabIndex={-1}>{m.text}</mark>{raw.slice(m.start+m.text.length,hit.matches[i+1]?.start??right)}
        </React.Fragment>)}</div>
      </details>;
    })}
    {hits.length>limit && <button className="lg-link" type="button" onClick={()=>setLimit(limit+5)}>查看更多匹配</button>}
  </details>;
}
