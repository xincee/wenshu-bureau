import React,{useEffect,useState} from 'react';
import {api} from './api';
import {tradeOcr,finishOcr} from './trade-ocr';
import {contractTypes,type ContractType} from '../core/contract-draft';
import {officeSkillNames,type SkillInput,type SkillOutput} from '../core/office-skills';
import type {InvoiceDirection} from '../core/invoices';

export function OfficeSkills({ai,openForm,openInvoice}:{ai:boolean;openForm:(key:string)=>void;openInvoice:(id:string)=>void}) {
  const [skill,setSkill]=useState<SkillInput['skill']>('auto'),[instruction,setInstruction]=useState(''),[source,setSource]=useState('');
  const [company,setCompany]=useState(''),[companies,setCompanies]=useState<string[]>([]),[direction,setDirection]=useState<InvoiceDirection>('收票');
  const [kind,setKind]=useState<ContractType|''>(''),[contracts,setContracts]=useState<{name:string;file:string}[]>([]);
  const [projects,setProjects]=useState<{id:number;name:string}[]>([]),[project,setProject]=useState(0);
  const [files,setFiles]=useState<File[]>([]),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[result,setResult]=useState<SkillOutput|null>(null);
  useEffect(()=>{void Promise.all([api.formCompanies(),api.officeDecisionProjects(),api.officeContracts()]).then(([cs,ps,docs])=>{
    setCompanies(cs.map(c=>c.name));if(cs.length===1)setCompany(cs[0].name);setProjects(ps);setContracts(docs);
  }).catch(e=>setNotice(String(e)));},[]);
  const invoice=skill==='auto'||skill==='archive_invoices', decision=skill==='auto'||skill==='analyze_decision';
  async function openContract(file:string){try{await api.officeOpenContract(file);}catch(e){setNotice(String(e));}}
  async function run(model:boolean) {
    setBusy(true);setResult(null);setNotice('正在处理…');
    try {
      const selected:SkillInput['files']=[];
      for(const f of invoice?files:[]) {
        if(f.size>40*1024*1024)throw Error(f.name+' 超过 40 MB');
        setNotice('读取 '+f.name);let ocr='';
        try {ocr=await tradeOcr(f,setNotice);}catch{/* Originals with no readable text enter invoice review. */}
        selected.push({path:window.suku.pathForFile(f),ocr});
      }
      setNotice(model?'正在调用办公工具…':'正在本地执行…');
      const output=await api.runOfficeSkill({skill,contractType:(skill==='auto'||skill==='create_contract')&&kind||undefined,instruction,source:skill==='archive_invoices'?'':source,company,direction,projectId:decision?project:0,files:selected},model);setResult(output);setNotice('');if(output.contractFile)setContracts(await api.officeContracts());
    }catch(e){setNotice(String(e));}finally{if(invoice&&files.length)await finishOcr().catch(()=>undefined);setBusy(false);}
  }
  return <section className="office-agenda skill-desk">
    <header className="agenda-head"><div><h3>办公技能</h3><p>选择资料，在本机执行，或交给已配置的 AI 调用。</p></div></header>
    <fieldset disabled={busy}><label>要做什么<select value={skill} onChange={e=>setSkill(e.target.value as SkillInput['skill'])}>
      <option value="auto">按指令选择</option>{Object.entries(officeSkillNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <label>任务指令<input value={instruction} onChange={e=>setInstruction(e.target.value)} placeholder="例如：用下面的明细做一张采购请购单"/></label>
    {skill!=='analyze_decision'&&<label>本方公司<input list="skill-companies" value={company} placeholder="可选" onChange={e=>setCompany(e.target.value)}/><datalist id="skill-companies">{companies.map(n=><option key={n}>{n}</option>)}</datalist></label>}
    {(skill==='auto'||skill==='create_contract')&&<label>合同类型<select value={kind} onChange={e=>setKind(e.target.value as ContractType|'')}><option value="">根据资料识别</option>{contractTypes.map(t=><option key={t}>{t}</option>)}</select></label>}
    {decision&&<label>决策画布<select value={project} onChange={e=>setProject(Number(e.target.value))}><option value={0}>仅使用输入资料</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
    {skill!=='archive_invoices'&&<div className="skill-wide"><label>原始资料<textarea rows={5} value={source} onChange={e=>setSource(e.target.value)} placeholder={skill==='create_contract'?'例如：采购合同，甲方：远航公司，乙方：新辰公司，产品：轮毂，数量：40 套，总价：12 万元，交期：30 天。':'粘贴表格明细、合同条件或决策资料。假设可注明影响和风险等级。'}/></label>
      <button className="btn btn-sm" onClick={async()=>{setBusy(true);try{const r=await api.formImportText();if(r)setSource(s=>[s,r.text].filter(Boolean).join('\n'));}catch(e){setNotice(String(e));}finally{setBusy(false);}}}>从 Word、Excel 或文本读取</button></div>}
    {invoice&&<><label>发票原件<input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.xml,.ofd,.docx,.xlsx,.txt,.csv,.tsv,.md" onChange={e=>setFiles(Array.from(e.target.files||[]))}/></label>
      <label>发票方向<select value={direction} onChange={e=>setDirection(e.target.value as InvoiceDirection)}><option>收票</option><option>开票</option></select></label></>}
    {ai&&(skill==='auto'||skill==='create_contract')&&<small className="skill-wide">用 AI 制作合同时，模型会读取本次输入的资料，补充原文明示的条款。</small>}
    <div className="skill-actions"><button className="btn btn-primary" onClick={()=>void run(false)}>本地执行</button>
      {ai&&<button className="btn" onClick={()=>void run(true)}>让 AI 调用</button>}</div></fieldset>
    {notice&&<p role="status">{notice}</p>}{result&&<article className="skill-result" aria-label="执行结果"><h4>{result.title}</h4><pre>{result.summary}</pre>
      {result.contractFile&&<button className="btn" onClick={()=>void openContract(result.contractFile!)}>打开 Word 合同</button>}
      {result.formKey&&<button className="btn" onClick={()=>openForm(result.formKey!)}>打开表单草稿</button>}
      {result.invoiceIds?.map((id,i)=><button key={id} className="btn" onClick={()=>openInvoice(id)}>查看发票 {i+1}</button>)}
      {result.reportPath&&<p>报告位置　{result.reportPath} <button className="btn" onClick={()=>void api.officeRevealReport(result.reportPath!).catch(e=>setNotice(String(e)))}>定位报告</button></p>}
      {result.modelNote&&<p><strong>AI 回执</strong>　{result.modelNote}</p>}</article>}
    {(skill==='create_contract'||result?.contractFile)&&contracts.length>0&&<details className="skill-result"><summary>已生成的合同（{contracts.length}）</summary>
      {contracts.map(c=><p key={c.file}><button className="btn" onClick={()=>void openContract(c.file)}>{c.name}</button></p>)}</details>}
  </section>;
}
