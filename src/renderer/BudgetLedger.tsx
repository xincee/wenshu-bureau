import {CostScenario} from './DecisionFocus';
import {LineRulesEditor} from './LineRulesEditor';
import type {Omission} from '../core/budget-conflicts';
import {ledgerVersions} from '../core/ledger-version';
import {sha256Hex} from '../core/projects';
import {ProjectLimit} from './ProjectLimit';
import {api} from './api';
import React,{useState} from 'react';
import type {Material} from '../core/lattice';
import type {MetricLocation} from '../core/analysis-metrics';
import {budgetLedger,templates,type Template,type LedgerChoices} from '../core/budget-ledger';

export function BudgetLedger({projectId,sources,jump}:{projectId:number;sources:Material[];jump:(id:string,trigger:HTMLButtonElement,location:MetricLocation)=>void}) {
  const [template,setTemplate]=useState<Template>('通用办公');
  const [custom,setCustom]=useState<string[]>([]);
  const [name,setName]=useState('');
  const [choices,setChoices]=useState<LedgerChoices>({});
  const [overrides,setOverrides]=useState<LedgerChoices>({});
  const [editable,setEditable]=useState<boolean>();
  const [message,setMessage]=useState('');
  const [saving,setSaving]=useState(false);
  const versions=React.useMemo(()=>ledgerVersions(sources,budgetLedger(sources,[])),[sources]);
  React.useEffect(()=>{
    if (!versions.length) return;
    let active=true;
    api.ledgerSettings(projectId).then(({settings,editable})=>{
      if (!active) return;
      const saved=new Map(settings.rows.map(r=>[r.key,r]));
      const next:LedgerChoices={},labels:LedgerChoices={};
      let changed=0;
      for (const line of versions) {
        const row=saved.get(line.key);
        if (!row) continue;
        if (row.category) labels[line.local]=row.category;
        if (line.automatic || !row.choice) continue;
        if (row.version!==line.version) { changed++;continue; }
        next[line.local]=row.choice==='all'?'all':line.refs.find(r=>r.digest===row.choice)?.ref??'';
      }
      setTemplate(settings.template);setCustom(settings.custom);
      setChoices(next);setOverrides(labels);setEditable(editable);
      setMessage(changed?changed+' 项依据已变化，请重新确认计入方式。':'');
    }).catch(()=>{if(active){setEditable(false);setMessage('无法读取项目设置，仅可临时试算。');}});
    return ()=>{active=false;};
  },[projectId,versions]);
  async function save() {
    setSaving(true);
    try {
      const rows=versions.map(({key,local,version,refs})=>({
        key,version,category:overrides[local]??'',
        choice:choices[local]==='all'?'all':refs.find(r=>r.ref===choices[local])?.digest??''
      }));
      await api.ledgerSettings(projectId,{template,custom,rows});
      setMessage('已保存到本地项目');
    } catch {setMessage('未能保存，请检查项目状态或设置容量。');}
    finally {setSaving(false);}
  }
  const categories=[...new Set([...templates[template],...custom,...Object.values(overrides)])];
  const omissions:Omission[]=[];
  const ledger=budgetLedger(sources,categories,choices,overrides,omissions);
  const pending=ledger.reduce((n,p)=>n+p.pending,0);
  if (!ledger.length && !omissions.length) return null;
  const valid=name.trim() && !categories.includes(name.trim()) && name.trim()!=='待分类';
  function limit(project:string,amount:string,category?:string) {
    const scope=sha256Hex(JSON.stringify(['ledger',project,category??null]));
    if (amount.length>24) return <small>金额超过上限比较支持的长度</small>;
    return <ProjectLimit aggregate key={scope} projectId={projectId} scope={scope}
      change={{subject:project+' '+(category??'项目总额'),amount,unit:'元'}}/>;
  }
  return <details className="lg-conflicts lg-ledger" data-testid="budget-ledger">
    <summary>预算明细试算 · {ledger.length?ledger.length+' 个项目编号':'暂无可计入金额'}
      {pending>0 && ' · 待确认 '+pending+' 项'}{omissions.length>0 && ' · 未纳入 '+omissions.length+' 处'}</summary>
    {omissions.length>0 && <section className="lg-warning">
      <b>资料未全部计入，不能据此判断整体预算</b>
      {omissions.map((o,i)=><div key={i}>
        <button type="button" className="lg-link" onClick={e=>jump(o.ref,e.currentTarget,{start:o.start,text:o.text})}>{o.ref} · 查看原文</button>
        {o.reason} · {o.text.slice(0,80)}
      </div>)}
    </section>}
    <p>只统计本次资料中可识别的独立预算句。合计行和待确认项不计入。保存后可复用分类和计入方式，文件版本变化后重新确认。</p>
    {ledger.length>0 && <p>项目总额和分类上限仅在此提示，不会自动建任务。已保存的设置在关闭报告后仍有效。</p>}
    {!ledger.length?null:editable===undefined?<p>正在读取项目设置…</p>:<fieldset style={{border:0,padding:0,margin:0,minWidth:0}} disabled={saving}
      onChange={e=>{if((e.target as HTMLElement).closest('[data-testid=cost-scenario]'))return;if(editable)setMessage('有未保存的修改');}}>
    {editable?<button type="button" className="lg-link" onClick={save}>保存试算设置</button>:<small>仅临时试算</small>}
    <span role="status">{message}</span>
    <label>分类模板 <select value={template} onChange={e=>setTemplate(e.target.value as Template)}>
      {Object.keys(templates).map(t=><option key={t}>{t}</option>)}
    </select></label>
    <div className="lg-review-links">
      <input aria-label="自定义费用分类" placeholder="自定义费用分类" maxLength={24} value={name} onChange={e=>setName(e.target.value)}/>
      <button type="button" className="lg-link" disabled={!valid || custom.length>=64} onClick={()=>{if(editable)setMessage('有未保存的修改');setCustom([...custom,name.trim()]);setName('');}}>添加分类</button>
    </div>
    <LineRulesEditor projectId={projectId} ledger={ledger}/>
    {ledger.map(({project,lines,breakdown,total,pending})=><section className="lg-conflict-group" key={project}>
      <strong role="status">{project} · 已计入 {total} 元{pending>0 && ' · 待确认 '+pending+' 项'}</strong>
      {pending>0 && <p>仍有未确认的明细，上限仅对比已计入部分。</p>}
      {breakdown.length>0 && <CostScenario base={total}/> }
      {breakdown.length>0 && limit(project,total)}
      {breakdown.map(b=><div key={b.category}><span>{b.category} · {b.amount} 元</span>
        {b.category!=='待分类' && limit(project,b.amount,b.category)}</div>)}
      {lines.map(line=><div className="lg-plan" key={line.key}>
        <b>{line.subject} · {line.subtotal===undefined?'未计入':line.subtotal+' 元'}</b>
        {line.rows.map(r=><div className="lg-event" key={r.choice}>
          <button type="button" className="lg-link" aria-label={'明细来源 '+r.ref+' '+r.text}
            onClick={e=>jump(r.ref,e.currentTarget,{start:r.start,text:r.text})}>{r.ref}</button>
          <span>{r.text}</span>
        </div>)}
        {line.automatic && line.rows.length>1 && <small>同编号同金额，只计一次</small>}
        {!line.automatic && <label>{line.identical?'可能重复':'金额不同'}
          <select aria-label={line.subject+'计入方式'} value={line.selected} onChange={e=>setChoices({...choices,[line.key]:e.target.value})}>
            <option value="">待确认</option>
            {line.rows.map(r=><option key={r.choice} value={r.choice}>仅计 {r.ref} · {r.yuan} 元</option>)}
            <option value="all">确认是独立事项，分别计入</option>
          </select>
        </label>}
        <label>费用分类 <select aria-label={line.subject+'费用分类'} value={line.category} onChange={e=>setOverrides({...overrides,[line.key]:e.target.value})}>
          {[...new Set(['待分类',...categories])].map(c=><option key={c}>{c}</option>)}
        </select></label>
      </div>)}
    </section>)}
    </fieldset>}
  </details>;
}
