import React,{useEffect,useState} from 'react';
import {api} from './api';
import type {InvoiceRecord,InvoiceDirection} from '../core/invoices';
import {finishOcr,tradeOcr} from './trade-ocr';
export function InvoiceDesk({initialId=''}:{initialId?:string}){
  const [entries,setEntries]=useState<InvoiceRecord[]>([]),[root,setRoot]=useState(''),[companies,setCompanies]=useState<string[]>([]);
  const [company,setCompany]=useState(''),[direction,setDirection]=useState<InvoiceDirection>('收票'),[search,setSearch]=useState(''),[pending,setPending]=useState(false),[edit,setEdit]=useState<InvoiceRecord|null>(null),[busy,setBusy]=useState(false),[msg,setMsg]=useState('');
  async function refresh(){const r=await api.invoiceList();setEntries(r.entries);setRoot(r.root);}
  useEffect(()=>{void Promise.all([refresh(),api.formCompanies().then(cs=>{setCompanies(cs.map(c=>c.name));if(cs.length===1)setCompany(cs[0].name);})]).catch(e=>setMsg(String(e)));},[]);
  useEffect(()=>{if(initialId)void api.invoiceList().then(r=>{const record=r.entries.find(e=>e.id===initialId);if(record){setEdit(record);requestAnimationFrame(()=>document.querySelector('.trade-editor')?.scrollIntoView({block:'nearest'}));}}).catch(e=>setMsg(String(e)));},[initialId]);
  async function work(fn:()=>Promise<void>){setBusy(true);setMsg('');try{await fn();}catch(e){setMsg(String(e));}finally{setBusy(false);}}
  async function ingest(files:File[]){
    if(!files.length||busy)return;
    await work(async()=>{
      const errors:string[]=[];let added=0,duplicates=0;const known=new Set(entries.map(x=>x.id));
      try{for(const f of files){
        try{
          if(f.size>40*1024*1024)throw Error('超过 40 MB');
          setMsg('正在归档 '+f.name);let text='';try{text=await tradeOcr(f,setMsg);}catch{/* The user can verify the original. */}
          const r=await api.invoiceImport(window.suku.pathForFile(f),company.trim(),direction,text);
          if(known.has(r.id))duplicates++;else added++;known.add(r.id);
        }catch(e){errors.push(f.name+'：'+String(e));}
      }}finally{await finishOcr().catch(()=>undefined);await refresh();}
      setMsg('已建档 '+added+' 份，重复 '+duplicates+' 份。'+errors.join('；'));
    });
  }
  const visible=entries.filter(e=>(!pending||!e.ready)&&[e.company,e.party,e.date,e.number,e.original].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const duplicate=(r:InvoiceRecord)=>r.number&&entries.some(x=>x.id!==r.id&&x.company===r.company&&x.party===r.party&&x.direction===r.direction&&x.code===r.code&&x.number===r.number);
  return <fieldset className="trade-desk" disabled={busy}><div className="trade-bar"><h3>发票档案</h3><button onClick={()=>void work(async()=>setRoot(await api.invoiceChooseRoot()))}>更改新发票归档目录</button></div>
    <small>归档目录　{root}</small><div className="trade-grid"><label>本方公司<input list="invoice-companies" value={company} onChange={e=>setCompany(e.target.value)}/><datalist id="invoice-companies">{companies.map(c=><option key={c}>{c}</option>)}</datalist></label><label>发票方向<select aria-label="发票方向" value={direction} onChange={e=>setDirection(e.target.value as InvoiceDirection)}><option>收票</option><option>开票</option></select></label></div>
    <div className="trade-drop" onDragOver={e=>{e.preventDefault();e.stopPropagation();}} onDrop={e=>{e.preventDefault();e.stopPropagation();void ingest([...e.dataTransfer.files]);}}>拖入发票，自动命名并建文件夹　<label>选择发票<input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.xml,.ofd,.docx,.xlsx,.txt,.md,.tsv,.csv" onChange={e=>{const files=[...(e.target.files||[])];e.target.value='';void ingest(files);}}/></label></div>
    <div className="trade-filters"><label>搜索档案<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="公司、往来单位、票号、年月"/></label><label>核对状态<select aria-label="核对状态" value={pending?'pending':'all'} onChange={e=>setPending(e.target.value==='pending')}><option value="all">全部</option><option value="pending">待核对</option></select></label></div>
    <div role="status">{msg}</div><div className="trade-scroll"><table><thead><tr>{['开票日期','方向','公司','往来单位','发票号','价税合计','状态','来源','文件'].map(s=><th key={s}>{s}</th>)}</tr></thead><tbody>{visible.map(e=><tr key={e.id}><td>{e.date||'—'}</td><td>{e.direction}</td><td>{e.company||'—'}</td><td>{e.party||'—'}</td><td>{e.number||'—'}</td><td>{e.amount||'—'}</td><td>{e.ready?'已归档':'待核对'}{duplicate(e)?' · 同票号有多个文件':''}</td><td>{e.orderIds.length?'关联台账 '+e.orderIds.length+' 笔':'单独导入'}</td><td><button onClick={()=>setEdit({...e})}>核对</button> <button onClick={()=>void work(()=>api.invoiceLocate(e.id))}>定位文件</button></td></tr>)}</tbody></table></div>
    {edit&&<div className="trade-editor"><h4>核对发票 · {edit.original}</h4><div className="trade-grid">{([['company','本方公司'],['party','往来单位'],['number','发票号码'],['code','发票代码'],['date','开票日期'],['amount','价税合计']] as const).map(([k,l])=><label key={k}>{l}<input type={k==='date'?'date':'text'} value={edit[k]} onChange={e=>setEdit({...edit,[k]:e.target.value})}/></label>)}<label>方向<select aria-label="方向" value={edit.direction} onChange={e=>setEdit({...edit,direction:e.target.value as InvoiceDirection})}><option>收票</option><option>开票</option></select></label></div>
    <details><summary>读取的原文</summary><pre>{edit.text||'无可读文字，请对照原件填写。'}</pre></details><p>{edit.file}</p><button onClick={()=>setEdit(null)}>取消</button> <button className="trade-primary" onClick={()=>void work(async()=>{const r=await api.invoiceCorrect(edit.id,edit,edit.revision);await refresh();setEdit(null);setMsg('档案已更新　'+r.file);})}>保存并重新归档</button></div>}
    {!entries.length&&<p>尚无发票。可批量导入，也可随销售或采购附件一起归档。</p>}</fieldset>;
}
