import React, {useEffect, useRef, useState} from 'react';
import {api} from './api';
import {toast} from './ui';
import {standardDocs,fileKinds} from '../core/trade-types';
import {companyRoles,paymentRoles,paymentNote} from '../core/company-form';
import {PaymentSheet} from './PaymentSheet';
import {rmbUpper,isRmbAmount,roundMoney} from '../core/rmb';
import {isPayment, type PaymentRole, amountColumn, formCatalog, numberValue, purchaseMath, type ArchiveEntry, type Company, type FormDraft} from '../core/company-form';

const generic: Company = {name:'',logo:''};
type Rec = {form:FormDraft; entry:ArchiveEntry};
async function loadLogo(file:File) {
  if(file.size>10*1024*1024) throw Error('Logo 请使用 10 MB 以内的图片');
  const bitmap=await createImageBitmap(file);
  const canvas=document.createElement('canvas');
  canvas.width=360; canvas.height=120;
  const scale=Math.min(360/bitmap.width,120/bitmap.height);
  canvas.getContext('2d')!.drawImage(bitmap,0,(120-bitmap.height*scale)/2,bitmap.width*scale,bitmap.height*scale);
  bitmap.close();
  return canvas.toDataURL('image/png');
}
function Signature({onSign}:{onSign:(name:string,image:string)=>void}) {
  const ref=useRef<HTMLCanvasElement>(null), drawing=useRef(false);
  const [name,setName]=useState(''),[ink,setInk]=useState(false);
  function point(e:React.PointerEvent<HTMLCanvasElement>) {
    const rect=e.currentTarget.getBoundingClientRect();
    return [(e.clientX-rect.left)*480/rect.width,(e.clientY-rect.top)*160/rect.height] as const;
  }
  return <div className="of-sign"><label>审批人姓名<input value={name} onChange={e=>setName(e.target.value)} /></label>
    <label>审批人手写签字<canvas aria-label="审批人手写签字区" ref={ref} width={480} height={160}
      onPointerDown={e=>{const ctx=e.currentTarget.getContext('2d')!;e.currentTarget.setPointerCapture(e.pointerId);drawing.current=true;ctx.beginPath();ctx.lineWidth=3;ctx.lineCap='round';ctx.strokeStyle=getComputedStyle(e.currentTarget).getPropertyValue('--of-ink').trim();ctx.moveTo(...point(e));}}
      onPointerMove={e=>{if(drawing.current){const ctx=e.currentTarget.getContext('2d')!;ctx.lineTo(...point(e));ctx.stroke();setInk(true);}}}
      onPointerUp={()=>{drawing.current=false;}} onLostPointerCapture={()=>{drawing.current=false;}} /></label>
    <div className="of-actions"><button onClick={()=>{ref.current?.getContext('2d')?.clearRect(0,0,480,160);setInk(false);}}>重写</button>
      <button disabled={!ink||!name.trim()} onClick={()=>onSign(name.trim(),ref.current!.toDataURL('image/png'))}>确认签字并归档</button></div></div>;
}

export function OfficeForms({aiReady,initialKey=''}:{aiReady:boolean;initialKey?:string}) {
  const [companies,setCompanies]=useState<Company[]>([]),[company,setCompany]=useState<Company>(generic);
  const [profile,setProfile]=useState<Company>(generic),[entries,setEntries]=useState<ArchiveEntry[]>([]);
  const [prompt,setPrompt]=useState(''),[preset,setPreset]=useState(''),[useAi,setUseAi]=useState(aiReady);
  const [record,setRecord]=useState<Rec|null>(null),[dirty,setDirty]=useState(false),[sign,setSign]=useState(false);
  const [role,setRole]=useState<PaymentRole|null>(null);
  const [search,setSearch]=useState(''),[busy,setBusy]=useState(false),[feedback,setFeedback]=useState('');
  const [link,setLink]=useState<{returned:string}|null>(null);
  const form=record?.form, locked=record?.entry.status==='已签字'||!!link;
  useEffect(()=>{let active=true;setLink(null);if(form)void api.tradeLink(form.id).then(v=>{if(active)setLink(v);});return ()=>{active=false;};},[form?.id]);
  const latestEdit=useRef<FormDraft|null>(null);
  latestEdit.current=dirty&&form?form:null;
  useEffect(()=>()=>{if(latestEdit.current) void api.formArchive(latestEdit.current,'草稿').catch(e=>toast('保存表单草稿失败：'+String(e),'error'));},[]);
  const refresh=async()=>setEntries(await api.formEntries());
  useEffect(()=>{void Promise.all([api.formCompanies(),api.formEntries()]).then(([list,recs])=>{
    setCompanies(list);setCompany(list[0]||generic);setProfile(list[0]||generic);setEntries(recs);
    if(initialKey||recs[0]) return api.formRead(initialKey||recs[0].key).then(setRecord);
  }).catch(e=>setFeedback(String(e.message||e)));},[]);
  async function work(fn:()=>Promise<void>) {
    setBusy(true);setFeedback('');
    try{await fn();}catch(e){setFeedback(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
  }
  function select(r:Rec) {setRecord(r);setDirty(false);setSign(false);setRole(null);}
  function change(patch:Partial<FormDraft>) {
    if(!record||locked) return;
    setRecord({...record,form:{...record.form,...patch}});setDirty(true);setSign(false);setRole(null);
  }
  async function savePending() {if(form&&dirty) {await api.formArchive(form,'草稿');await refresh();}}
  async function archive(status:'已签字'|'已导出'|'手写空表'|'草稿',value:FormDraft) {
    if(status==='手写空表') await savePending();
    const r=await api.formArchive(value,status);
    if(status!=='手写空表') select(r);
    await refresh(); setFeedback(r.entry.status+'已归档，Word 和 Excel 可在下方归档记录中找到。');
    return r;
  }
  const maths=purchaseMath(form?.columns || []);
  const calculated=(row:string[],j:number) => {
    if(j!==maths.amount || maths.quantity<0 || maths.price<0) return;
    const q=numberValue(row[maths.quantity]),p=numberValue(row[maths.price]);
    return q===undefined || p===undefined ? undefined : roundMoney(q*p).toFixed(2);
  };
  const query=search.trim().toLowerCase();
  const visible=entries.filter(e=>[e.company,e.title,e.status,e.date].join(' ').toLowerCase().includes(query));
  return <fieldset disabled={busy} className="office-forms">
    <section className="of-tools">
      <h3>自动制表</h3>
      <label>新表使用的公司<select value={company.name} onChange={e=>{const c=companies.find(x=>x.name===e.target.value)||generic;setCompany(c);setProfile(c);}}>
        <option value="">通用抬头</option>{companies.map(c=><option key={c.name}>{c.name}</option>)}</select></label>
      <details><summary>设置公司抬头与 Logo</summary><div className="of-stack">
        <label>公司全称<input value={profile.name} onChange={e=>setProfile(companies.find(c=>c.name===e.target.value)||{name:e.target.value,logo:''})}/></label>
        {profile.logo&&<img className="of-logo" src={profile.logo} alt="待保存的公司标识"/>}
        <label>该公司的 Logo<input disabled={!profile.name.trim()} type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const f=e.target.files?.[0];if(f) void work(async()=>{const logo=await loadLogo(f);setProfile(p=>({...p,logo}));});}}/></label>
        <div><small>付款单签字岗位</small>{paymentRoles.map(r=><label key={r} className="of-check"><input type="checkbox" checked={companyRoles(profile).includes(r)} onChange={e=>setProfile({...profile,roles:e.target.checked?[...companyRoles(profile),r]:companyRoles(profile).filter(x=>x!==r)})}/>{r}</label>)}</div>
        <div><small>付款核对附件</small>{fileKinds.filter(k=>k!=='其他').map(k=><label key={k} className="of-check"><input type="checkbox" checked={(profile.requiredDocs||standardDocs).includes(k)} onChange={e=>setProfile({...profile,requiredDocs:e.target.checked?[...(profile.requiredDocs||standardDocs),k]:(profile.requiredDocs||standardDocs).filter(x=>x!==k)})}/>{k}</label>)}</div>
        <label>付款单备注<textarea value={profile.paymentNote??paymentNote} onChange={e=>setProfile({...profile,paymentNote:e.target.value})}/></label>
        <div className="of-actions">{profile.logo&&<button onClick={()=>setProfile({...profile,logo:''})}>移除 Logo</button>}
        <button disabled={!profile.name.trim()} onClick={()=>void work(async()=>{const list=await api.formSaveCompany(profile);setCompanies(list);setCompany(list[list.length-1]);setFeedback('公司抬头已保存，新生成的表单会自动套用。');})}>保存公司</button></div>
      </div></details>
      {form&&!locked&&(form.company.name!==company.name||form.company.logo!==company.logo)&&<button onClick={()=>void work(async()=>{await archive('草稿',{...form,company});})}>将所选公司抬头用于当前草稿</button>}
      <label>表单类型<select value={preset} onChange={e=>setPreset(e.target.value)}><option value="">根据内容自动选择</option>{formCatalog.map(s=><option key={s.title}>{s.title}</option>)}</select></label>
      <label>制表要求与原始资料<textarea rows={6} value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="例如：费用报销，申请人：林青，部门：销售部，出租车费 86 元，快递费 24 元。"/></label>
      <button onClick={()=>void work(async()=>{const file=await api.formImportText();if(file){setPrompt(p=>[p,file.text].filter(Boolean).join('\n'));setFeedback('已读取 '+file.name+'，可在生成前修改资料。');}})}>从 Word、Excel 或文本读取</button>
      {aiReady&&<label className="of-check"><input type="checkbox" checked={useAi} onChange={e=>setUseAi(e.target.checked)}/>使用已配置的 AI 分析以上资料</label>}
      <button className="of-primary" disabled={!prompt.trim()&&!preset} onClick={()=>void work(async()=>{await savePending();select(await api.formGenerate(prompt,company,preset,aiReady&&useAi));await refresh();setFeedback('已生成并归档草稿，请核对字段和金额。');})}>{busy?'处理中…':'生成并自动排版'}</button>
      <small>{aiReady&&useAi?'AI 可按要求设计新表。':'当前使用本地规则，可从常用模板起草。'}</small>
    </section>
    <div className="of-main"><div className="of-feedback" role="status">{feedback}</div>
      {record&&form?<><article className={'of-paper'+(isPayment(form)?' pay-paper':'')}>
        <header>{form.company.logo&&<img className="of-logo" src={form.company.logo} alt="公司 Logo"/>}<div><span>{form.company.name||'通用表单'}</span><h3>{form.title}</h3></div><small>{dirty?'编辑中':record.entry.status}</small></header>
        {isPayment(form)?<><PaymentSheet form={form} locked={locked} onChange={change} onSign={setRole} returned={link?.returned}/>{role&&<div><strong>{role}签字</strong><Signature key={role} onSign={(name,image)=>void work(async()=>{
          const source=dirty?await api.formArchive(form,'草稿'):record;
          select(await api.formSignPayment(source.entry.key,role,name,image));await refresh();setFeedback(role+'签字已归档。');
        })}/></div>}</>:<><div className="of-fields">{form.fields.map((label,i)=><label key={label}>{label}<textarea aria-label={label} rows={1} value={form.values[i]} readOnly={locked} onChange={e=>change({values:form.values.map((v,j)=>i===j?e.target.value:v)})}/></label>)}</div>
        <div className="of-table"><table><thead><tr>{form.columns.map(c=><th key={c}>{c}</th>)}{!locked&&<th aria-label="操作"/>}</tr></thead>
        <tbody>{form.rows.map((row,i)=><tr key={i}>{form.columns.map((c,j)=>{const calc=calculated(row,j);return <td key={c}><textarea rows={1} aria-label={c+' 第'+(i+1)+'行'} readOnly={locked||calc!==undefined} value={calc??row[j]} onChange={e=>change({rows:form.rows.map((r,k)=>k===i?r.map((v,l)=>j===l?e.target.value:v):r)})}/></td>;})}
        {!locked&&<td><button aria-label={'删除第'+(i+1)+'行'} onClick={()=>change({rows:form.rows.length===1?[form.columns.map(()=> '')]:form.rows.filter((_,j)=>i!==j)})}>×</button></td>}</tr>)}</tbody></table></div>
        <div className="of-actions">{!locked&&<button disabled={form.rows.length>=200} onClick={()=>change({rows:[...form.rows,form.columns.map(()=>'')]})}>添加明细</button>}
        {form.columns.map((c,j)=>{if(!amountColumn(c))return null;const ns=form.rows.map(row=>numberValue(calculated(row,j)??row[j])).filter((n):n is number=>n!==undefined);const sum=ns.reduce((a,b)=>a+b,0);return <div key={c} className="of-sum"><b>{c}合计　{ns.length?sum.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'}</b>{isRmbAmount(c)&&<span>金额大写　{ns.length?rmbUpper(sum):'—'}</span>}</div>;})}</div>
        {locked?<div className="of-signed"><img alt="审批人手写签字" src={form.signature}/><span>{form.signer}　{form.signedAt}</span></div>:sign?<Signature onSign={(signer,signature)=>void work(async()=>{await archive('已签字',{...form,signer,signature});})}/>:<div className="of-signed">审批人签字　________________</div>}</>}
      </article><div className="of-actions of-footer">
        {dirty&&<button onClick={()=>void work(async()=>{await archive('草稿',form);})}>保存修改</button>}
        {!locked&&!isPayment(form)&&<button onClick={()=>setSign(!sign)}>{sign?'收起签字区':'审批人签字'}</button>}
        <button onClick={()=>void work(async()=>{const r=await archive('手写空表',form);await api.formSaveCopy(r.entry.key,'choose');})}>导出手写空表</button>
        <button onClick={()=>void work(async()=>{const r=locked?record:await archive('已导出',form);await api.formSaveCopy(r.entry.key);})}>导出 Excel</button>
        <button className="of-primary" onClick={()=>void work(async()=>{const r=locked?record:await archive('已导出',form);await api.formSaveCopy(r.entry.key,'docx');})}>导出 Word</button>
      </div></>:<div className="of-empty"><h3>表单预览</h3><p>选择一个模板或写下制表要求，即可生成可编辑的表单。</p></div>}
      <section className="of-archive"><h3>归档记录 <small>{entries.length}</small></h3><input aria-label="搜索归档" placeholder="搜索公司、表名、年月或状态" value={search} onChange={e=>setSearch(e.target.value)}/>
      {!visible.length&&<p>{entries.length?'没有匹配的单据':'生成的第一张表单会出现在这里。'}</p>}
      {visible.map(e=><div key={e.key} className="of-entry"><button onClick={()=>void work(async()=>{await savePending();select(await api.formRead(e.key));})}><strong>{e.title}</strong><small>{e.company||'通用表单'} · {e.date} · {e.status}</small></button><button onClick={()=>void work(()=>api.formLocate(e.key))}>定位文件</button></div>)}</section>
    </div></fieldset>;
}
