import {searchSnapshots} from "../core/snapshot-search";
import type {MetricLocation} from "../core/analysis-metrics";
import React, { useMemo, useEffect, useRef, useState } from 'react';
import { evidenceGrid } from '../core/lattice-evidence';
import type { Report } from '../core/lattice';

export function EvidenceGrid({ report, jump, grid }: { grid:ReturnType<typeof evidenceGrid>; report: Report; jump: (id: string, trigger: HTMLButtonElement) => void }) {
  const [selected, setSelected] = useState<{ id: string; column: number }>();
  const [filter, setFilter] = useState('全部');
  const inspector = useRef<HTMLTableCellElement>(null);
  useEffect(() => {
    if (selected) inspector.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);
  const visible = grid.materials.filter((m) => {
    if (filter === '多视角共用') return m.used > 1;
    if (filter === '含反向引文') return m.cells.some((c) => c.counter.length);
    if (filter === '未引用') return m.role === '未引用';
    if (filter === '需复核') return m.invalid;
    return true;
  });
  const name = (id: string) => report.models.find((m) => m.id === id)?.name ?? id;
  if (!grid.materials.length) return null;
  return (
    <details className="lg-grid">
      <summary>证据分布 · {grid.materials.length} 个资料编号 · {grid.shared} 个多视角共用 · {grid.unused} 个未引用</summary>
      <p>点击色块查看引文。方向对应各自的判断，引用次数不代表可信度。</p>
      {!!grid.unsupported.length && <p>缺少支持引文 · {grid.unsupported.map(name).join('、')}</p>}
      <div className="lg-filters" role="group" aria-label="筛选证据分布">
        {['全部', '多视角共用', '含反向引文', '未引用', ...(grid.materials.some(m=>m.invalid)?['需复核']:[])].map((option) => (
          <button className="btn btn-sm" type="button" key={option} aria-pressed={filter === option}
            onClick={() => { setSelected(undefined); setFilter(option); }}>{option}</button>
        ))}
        <span role="status">{visible.length ? '显示 ' + visible.length + ' 份' : '没有符合条件的资料'}</span>
      </div>
      <div hidden={!visible.length} className="lg-grid-scroll" tabIndex={0} role="region" aria-label="按资料查看引文方向">
        <table aria-label="资料与思维视角" style={{ minWidth: 80 + report.rows.length * 110 }}>
          <thead>
            <tr>
              <th scope="col">资料</th>
              {report.rows.map((r) => <th key={r.model} scope="col">{name(r.model)}</th>)}
            </tr>
          </thead>
          <tbody>
            {visible.map(({ id, cells }) => {
              const active = selected?.id === id ? cells[selected.column] : undefined;
              return (
                <React.Fragment key={id}>
                  <tr>
                    <th scope="row">
                      <button type="button" className="lg-link" aria-label={'定位资料 ' + id} onClick={e => jump(id, e.currentTarget)}>{id}</button>
                    </th>
                    {cells.map((cell, column) => (
                      <td key={cell.model}>
                        {cell.label === '未引用' ? <span>未引用</span> : (
                          <button type="button" data-direction={cell.label} aria-expanded={active === cell}
                            aria-label={[id, name(cell.model), cell.label].join(' ')}
                            onClick={() => setSelected(active === cell ? undefined : { id, column })}>
                            {cell.label}
                          </button>
                        )}
                      </td>
                    ))}
                  </tr>
                  {active && selected && (
                    <tr>
                      <td ref={inspector} colSpan={cells.length + 1} className="lg-inspect">
                        <strong>{name(active.model)} · {report.rows[selected.column].judgment}</strong>
                        {!!active.invalid && <p>有 {active.invalid} 条引文未通过原文核验，已排除。</p>}
                        {active.support.map((q) => <p key={'s' + q}>支持　“{q}”</p>)}
                        {active.counter.map((q) => <p key={'c' + q}>反向　“{q}”</p>)}
                        <button type="button" className="lg-link" onClick={e => jump(id, e.currentTarget)}>查看 {id} 原文</button>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}


type SearchProps={sources:Report['sources'];jump:(ref:string,trigger:HTMLButtonElement,location?:MetricLocation)=>void};

export function SourceRoles({grid,jump,sources}:SearchProps & {grid:ReturnType<typeof evidenceGrid>}){
  const [selected,setSelected]=useState('');
  const group=grid.groups.find(g=>g.role===selected);
  if(!grid.materials.length) return null;
  return <div className="lg-roles" data-testid="source-roles">
    <div role="group" aria-label="按引用情况查看资料">
      <b>输入资料 {grid.materials.length} 个编号</b>
      {grid.groups.map(g=><button key={g.role} className="btn btn-sm" type="button"
        aria-expanded={selected===g.role} onClick={()=>setSelected(selected===g.role?'':g.role)}>
        {g.role} {g.refs.length}
      </button>)}
    </div>
    {group && <>
      <p>{group.role==='未引用'?'这些资料没有出现在逐项判断的引文中，仍可能包含例外或风险。':
        group.role==='需复核'?'部分引文未通过原文核验，请检查对应资料。':
        group.role==='无可用正文'?'没有取得可核对的正文，请更新资料。':'方向按原始判断统计。引文匹配不能证明判断成立。'}</p>
      <div className="lg-review-links">{group.refs.map(ref=><button key={ref} type="button" className="lg-link"
        aria-label={'打开'+group.role+'资料 '+ref} onClick={e=>jump(ref,e.currentTarget)}>{ref}</button>)}</div>
      {group.role==='未引用' && <UnusedSearch sources={sources} refs={group.refs} jump={jump}/>}
    </>}
  </div>;
}

function UnusedSearch({sources,refs,jump}:SearchProps & {refs:string[]}){
  const [query,setQuery]=useState('');
  const [limit,setLimit]=useState(6);
  const terms=new Set(query.trim().split(/\s+/u));
  const warning=!query.trim()?'':terms.size>6?'最多输入六个关键词。':[...terms].join('').length<2?'请至少输入两个字符。':'';
  const result=useMemo(()=>query.trim() && !warning?searchSnapshots(sources,refs,query):null,[sources,refs,query,warning]);
  const matches=result?.rows.flatMap(row=>row.hits.map((hit,i)=>({row,hit,i})))??[];
  const missing=result?.rows.filter(r=>!r.hits.length)??[];
  const partial=result?.rows.filter(r=>r.partial)??[];
  return <div className="lg-unused">
    <label>查找未引用资料<input type="search" className="input" maxLength={100} value={query}
      placeholder="例如，预算 审批" onChange={e=>{setQuery(e.target.value);setLimit(6);}}/></label>
    <p>只查本地快照。用空格分隔关键词，同一句须包含全部词。</p>
    <p role="status">{result?'已查 '+result.rows.length+' 个编号 · '+(result.rows.length-missing.length)+' 个匹配 · 共 '+matches.length+' 句':warning}</p>
    {!!result?.skipped.length && <p>未能检索：{result.skipped.join('、')}</p>}
    {!!missing.length && <p>未匹配：{missing.map(r=>r.id).join('、')}</p>}
    {!!partial.length && <p>收录有限：{partial.map(r=>r.id).join('、')}。未匹配不能排除原文另有说明。</p>}
    {matches.slice(0,limit).map(({row,hit,i})=>{
      const first=hit.matches[0],last=hit.matches.at(-1)!;
      const raw=row.source.text;
      const end=last.start+last.text.length;
      const start=Math.max(hit.start,first.start-16);
      const stop=Math.min(hit.end,first.start+54);
      return <button type="button" key={row.id+'-'+i} className="lg-link"
        onClick={e=>jump(row.id,e.currentTarget,{start:first.start,text:raw.slice(first.start,end)})}>
        {row.id} · 第 {i+1} 句匹配 · {start>hit.start?'…':''}{raw.slice(start,stop)}{stop<hit.end?'…':''}
      </button>;
    })}
    {matches.length>limit && <button type="button" className="btn btn-sm" onClick={()=>setLimit(limit+6)}>更多匹配句</button>}
  </div>;
}
