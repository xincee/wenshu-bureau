import {officeFlows,officeQuestion,templateWorkflow} from '../core/office-workflows';
import {evidenceDependencies,premiseMatches} from '../core/evidence-dependencies';
import {sourceLocation} from '../core/source-position';
import {confirmDialog} from './ui';
import React,{useMemo,useState} from 'react';
import {auditLocations,auditFinding,candidatePairs} from '../core/finding-audit';
import type {Report} from '../core/lattice';

import {documentTemplates,type TemplateChange} from '../core/document-templates';
import {api} from './api';
export function TemplatePicker({projectId,apply}:{projectId:number;apply:(q:string)=>void}) {
  const [custom,setCustom]=useState<typeof documentTemplates>([]);
  const [name,setName]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  React.useEffect(()=>{
    let active=true;
    api.projectTemplates(projectId).then(data=>{if(active)setCustom(data);})
      .catch(()=>{if(active)setNotice('项目模板读取失败');});
    return ()=>{active=false;};
  },[projectId]);
  async function save(change:TemplateChange){
    setBusy(true);
    try {
      setCustom(await api.projectTemplates(projectId,change));
      setName('');setNotice(change.roles?'已保存到本地项目':'已移除模板');
    } catch(e){setNotice(String(e));} finally {setBusy(false);}
  }
  const [roles,setRoles]=useState(documentTemplates[0].roles.join('、'));
  const [workflow,setWorkflow]=useState('');
  const items=roles.split(/[、，,；;\n]/).map(r=>r.trim()).filter(Boolean);
  const valid=items.length>0 && items.length<=12;
  const prompt=officeQuestion(items.join('、'),workflow);
  function choose(t:typeof documentTemplates[number]){
    setRoles(t.roles.join('、'));
    setWorkflow(templateWorkflow(t.roles,t.workflow));
    setNotice('');
  }
  return <details className="lg-plan lg-document" data-testid="document-template"><summary>文档模板 · 通用、财务与人事</summary>
    <div className="lg-review-links">{documentTemplates.map(t=><button type="button" key={t.name}
      onClick={()=>choose(t)}>{t.name}</button>)}</div>
    {custom.map(t=><div className="lg-review-links" key={t.name}>
      <button type="button" onClick={()=>choose(t)}>{t.name}</button>
      <button type="button" disabled={busy} onClick={async()=>{if(await confirmDialog('移除项目模板','移除模板“'+t.name+'”？'))void save({name:t.name,roles:null});}}>移除</button>
    </div>)}
    <label>自定义事项<textarea style={{width:'100%',boxSizing:'border-box'}} maxLength={260}
      value={roles} onChange={e=>setRoles(e.target.value)}/></label>
    <div className="lg-review-links">
      <label>业务流程 <select value={workflow} onChange={e=>setWorkflow(e.target.value)}>
        <option value="">通用</option>
        {officeFlows.map(f=><option key={f.name}>{f.name}</option>)}
      </select></label>
      <small>编辑事项会保留所选流程。切换到通用会移除专项核查提示。</small>
    </div>
    <section className="ws-question" aria-label="分析问题预览">
      <b>问题预览 · {items.length} 项</b>
      {valid ? <p>{prompt}</p> : <p role="alert">请填写 1 至 12 项，用顿号或换行分隔。</p>}
      {workflow && <small>人员代号是输出要求，发送前仍需核对原文和敏感资料授权。</small>}
    </section>
    <button type="button" disabled={!valid} onClick={()=>{apply(prompt);setNotice('已填入问题草稿，请更新资料。');}}>填入分析问题</button>
    <small>替换问题草稿，更新资料后生效。</small>
    <div className="lg-review-links"><input aria-label="模板名称" maxLength={32} value={name} placeholder="新模板名称" onChange={e=>setName(e.target.value)}/>
      <button type="button" disabled={busy||!name.trim()||!valid} onClick={()=>save({name:name.trim(),roles:items,workflow})}>保存为项目模板</button>
    </div><span role="status">{notice}</span>
  </details>;
}
export function EvidencePanel({report,jump}:{report:Report;jump:(ref:string,trigger:HTMLButtonElement,loc:{text:string;start:number})=>void}) {
  const deps=useMemo(()=>evidenceDependencies(report),[report]);
  const [query,setSearch]=useState('');
  const [limit,setLimit]=useState(20);
  const setQuery=(value:string)=>{setSearch(value);setLimit(20);};
  const matches=useMemo(()=>premiseMatches(report.sources,query),[report,query]);
  const [excluded,setExcluded]=useState('');
  const impact=useMemo(()=>deps.without(excluded),[deps,excluded]);
  const pairs=useMemo(()=>candidatePairs(report.sources),[report]);
  const checks=useMemo(()=>report.rows.map((r,i)=>[...auditFinding(r,report.sources),...deps.rows[i].notes]),[report,deps]);
  const link=(ref:string,text:string,start:number,label:string)=>{
    const source=report.sources.find(s=>s.id===ref);
    const where=source && sourceLocation(source,start,text);
    return <button className="lg-link" type="button" key={ref+':'+start}
    onClick={e=>jump(ref,e.currentTarget,{text,start})}>{label} · {ref} {where??'第 '+(Array.from(source?.text.slice(0,start)??'').length+1)+' 字'}</button>;
  };
  return <details className="lg-plan lg-document" data-testid="evidence-audit">
    <summary>证据检查 · {checks.filter(c=>c.length).length} 条需留意 · {pairs.length} 对候选片段</summary>
    <p>位置以本次资料快照为准，每条引文最多显示 20 处。数值按原文和单位比对，未自动换算。引文匹配不代表判断成立。</p>
    <section className="lg-plan" data-testid="premise-search">
      {deps.premises.map(p=><div key={p.text}>
        <button type="button" className="lg-link" onClick={()=>setQuery(p.query)}>查找条件依据 · {p.text}</button>（第 {p.rows.join('、')} 条）
      </div>)}
      <label>在本次资料中核实前提 <input type="search" value={query} placeholder="输入关键词，如预算" maxLength={80}
        onChange={e=>setQuery(e.target.value)}/></label>
      {query.trim() && <p role="status">{query.trim().length<2?'请输入至少两个字符':
        matches.length?'找到 '+matches.length+' 处'+(matches.length>limit?'，显示前 '+limit+' 处':'')+'。请核对否定词、金额和审批状态，条件句不能证明条件已满足。':
        '快照中没有完全匹配的文字。可缩短关键词，查找不同表述。'}</p>}
      {matches.slice(0,limit).map(m=><div key={m.ref+':'+m.start}>
        {link(m.ref,m.text,m.start,m.conditional?'含条件词':'查看原文')} {m.context}
      </div>)}
      {matches.length>limit && <button type="button" className="lg-link" onClick={()=>setLimit(limit+20)}>查看更多匹配</button>}
    </section>
    {!!deps.groups.length && <section className="lg-plan" data-testid="source-impact-preview">
      <label>如果这份资料失效 <select value={excluded} onChange={e=>setExcluded(e.target.value)}>
        <option value="">选择资料</option>
        {deps.groups.map(group=><option key={group[0]} value={group[0]}>{group.join('、')} · {report.sources.find(s=>s.id===group[0])?.text.slice(0,30)}</option>)}
      </select></label>
      <div role="status">{excluded && <>
        <p>共影响 {impact.length} 条判断 · 其中 {impact.filter(t=>t.change==='失去全部支持引文').length} 条失去全部支持引文</p>
        {impact.map(t=><p key={t.index}><b>第 {t.index+1} 条 · {[t.change,t.counter?'失去反向引文':''].filter(Boolean).join('，')}</b>
          <br/>{report.rows[t.index].judgment}</p>)}
        <small>按原稿引文试算，同一文件的其他编号一并排除。不会修改资料或任务。</small>
      </>}</div>
    </section>}
    {report.rows.map((r,i)=><section className="lg-plan" key={i}>
      <b>{i+1} · {r.judgment}</b>
      <p>{checks[i].join('；')||'已找到支持引文，仍需判断是否适用'}</p>
      {[...r.citations,...(r.counterCitations??[])].map((c,j)=>{
        const s=report.sources.find(m=>m.id===c.ref);
        const starts=s?auditLocations(s.text,c):[];
        return <div key={j}>{starts.map(start=>link(c.ref,c.quote,start,j<r.citations.length?'依据':'反证'))}
          {!starts.length && <small>{c.ref} · 无精确位置</small>}</div>;
      })}
    </section>)}
    {!!pairs.length && <p>按主题、单位和业务编号筛选，长文抽样，最多列出 8 对。未标出差异也需核对适用范围。</p>}
    {pairs.map(({a,b,topic,warnings},i)=><section key={i} className="lg-plan">
      <b>{topic}</b>
      {warnings.length>0 && <p className="lg-warning">{warnings.join('、')}，请先核对适用范围，不能直接判定冲突。</p>}
      {[a,b].map(m=><div key={m.ref}>{link(m.ref,m.text,m.start,'定位')} {m.text}</div>)}
    </section>)}
  </details>;
}
