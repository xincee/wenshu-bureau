import React,{useState} from 'react';
import type {Material} from '../core/lattice';
import type {MetricLocation} from '../core/analysis-metrics';
import {budgetLedger,templates,type Template,type LedgerChoices} from '../core/budget-ledger';

export function BudgetLedger({sources,jump}:{sources:Material[];jump:(id:string,trigger:HTMLButtonElement,location:MetricLocation)=>void}) {
  const [template,setTemplate]=useState<Template>('通用办公');
  const [custom,setCustom]=useState<string[]>([]);
  const [name,setName]=useState('');
  const [choices,setChoices]=useState<LedgerChoices>({});
  const [overrides,setOverrides]=useState<LedgerChoices>({});
  const categories=[...new Set([...templates[template],...custom,...Object.values(overrides)])];
  const ledger=budgetLedger(sources,categories,choices,overrides);
  if (!ledger.length) return null;
  const valid=name.trim() && !categories.includes(name.trim()) && name.trim()!=='待分类';
  return <details className="lg-conflicts lg-ledger" data-testid="budget-ledger">
    <summary>预算明细试算 · {ledger.length} 个项目编号</summary>
    <p>只统计本次资料中可识别的独立预算句。合计行和待确认项不计入。试算选择仅本次有效，关闭后清除。</p>
    <label>分类模板 <select value={template} onChange={e=>setTemplate(e.target.value as Template)}>
      {Object.keys(templates).map(t=><option key={t}>{t}</option>)}
    </select></label>
    <div className="lg-review-links">
      <input aria-label="自定义费用分类" placeholder="自定义费用分类" maxLength={24} value={name} onChange={e=>setName(e.target.value)}/>
      <button type="button" className="lg-link" disabled={!valid} onClick={()=>{setCustom([...custom,name.trim()]);setName('');}}>添加分类</button>
    </div>
    {ledger.map(({project,lines,breakdown,total,pending})=><section className="lg-conflict-group" key={project}>
      <strong role="status">{project} · 已计入 {total} 元{pending>0 && ' · 待确认 '+pending+' 项'}</strong>
      <div className="lg-review-links">{breakdown.map(b=><span key={b.category}>{b.category} · {b.amount} 元</span>)}</div>
      {lines.map(line=><div className="lg-plan" key={line.key}>
        <b>{line.subject} · {line.subtotal===undefined?'未计入':line.subtotal+' 元'}</b>
        {line.rows.map(r=><div className="lg-event" key={r.ref}>
          <button type="button" className="lg-link" aria-label={'明细来源 '+r.ref+' '+r.text}
            onClick={e=>jump(r.ref,e.currentTarget,{start:r.start,text:r.text})}>{r.ref}</button>
          <span>{r.text}</span>
        </div>)}
        {line.automatic && line.rows.length>1 && <small>同编号同金额，只计一次</small>}
        {!line.automatic && <label>{line.identical?'可能重复':'金额不同'}
          <select aria-label={line.subject+'计入方式'} value={line.selected} onChange={e=>setChoices({...choices,[line.key]:e.target.value})}>
            <option value="">待确认</option>
            {line.rows.map(r=><option key={r.ref} value={r.ref}>仅计 {r.ref} · {r.yuan} 元</option>)}
            <option value="all">确认是独立事项，分别计入</option>
          </select>
        </label>}
        <label>费用分类 <select aria-label={line.subject+'费用分类'} value={line.category} onChange={e=>setOverrides({...overrides,[line.key]:e.target.value})}>
          {[...new Set(['待分类',...categories])].map(c=><option key={c}>{c}</option>)}
        </select></label>
      </div>)}
    </section>)}
  </details>;
}
