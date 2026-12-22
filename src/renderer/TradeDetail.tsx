import {saleLines,lineGoods,orderFields} from '../core/trade-types';
import React,{useEffect,useState} from 'react';
import {api, type TradeDocType} from './api';
import {ymd} from '../core/calendar';
import {docChecks,fileKinds,money,standardDocs,type TradeView,type FileKind} from '../core/trade-types';
import type {Company} from '../core/company-form';
import {useLocale} from './i18n';
import {toast} from './ui';
import {tradeOcr,finishOcr} from './trade-ocr';
type ContractHandoffApi = typeof api & { revealPath?: (filePath: string) => Promise<void> };
const handoffApi = api as ContractHandoffApi;
type Props={order:TradeView;company?:Company;refresh:()=>Promise<void>;onOpen:(key:string)=>void;onEdit:()=>void;onClose:()=>void};
export function TradeDetail({order:o,company,refresh,onOpen,onEdit,onClose}:Props){
  const {bi}=useLocale();
  const sales=o.kind==='销售',contractTitle=sales?bi('销售合同','Sales Contract'):bi('采购合同','Purchase Contract');
  const [busy,setBusy]=useState(false),[message,msg]=useState(''),[cash,setCash]=useState(''),[date,setDate]=useState(ymd()),[reference,setReference]=useState(''),[cashNote,setCashNote]=useState(''),[receipt,setReceipt]=useState(''),[reqId,setReqId]=useState('');
  const [amount,setAmount]=useState(''),[reason,setReason]=useState(''),[previous,setPrevious]=useState(''),[correction,setCorrection]=useState(''),[corrNote,setCorrNote]=useState('');
  const [token,setToken]=useState(()=>crypto.randomUUID()),[payToken,setPayToken]=useState(()=>crypto.randomUUID());
  async function work(fn:()=>Promise<void>){setBusy(true);msg('');try{await fn();}catch(e){msg(String(e instanceof Error?e.message:e));}finally{setBusy(false);}}
  const [contracts,setContracts]=useState<{name:string;file:string}[]>([]);
  const [generated,setGenerated]=useState('');
  const [docType,setDocType]=useState<TradeDocType>('pi');
  const [generatedTradeDoc,setGeneratedTradeDoc]=useState('');
  useEffect(()=>{
    let active=true;
    void api.tradeContracts(o.id).then(rows=>{if(active)setContracts(rows);}).catch(e=>{if(active)msg(String(e));});
    return ()=>{active=false;};
  },[o.id]);
  async function generateContract(){
    const saved=await (sales?api.saleContractGenerate(o.id):api.purchaseContractGenerate(o.id));
    setGenerated(saved.file);
    setContracts(await api.tradeContracts(o.id));
    msg(saved.created?bi(contractTitle+'已生成并归档。',contractTitle+' generated and archived.'):bi('这笔记录已有相同内容的合同，已找到原草稿。','Identical contract draft already exists; opened existing file.'));
    if(saved.created){
      toast(bi('合同已生成','Contract generated'),'ok',{label:bi('收进文件库','Save to Library'),onClick:()=>void work(()=>saveContractToLibrary(saved.file))});
    }
  }
  async function generateForeignTradeDoc(){
    const saved=await api.tradeDocGenerate(o.id,{type:docType});
    setGeneratedTradeDoc(saved.file);
    msg(saved.created?bi(`外贸单据已生成：${saved.name}`,`Generated document: ${saved.name}`):bi(`已找到相同内容单据：${saved.name}`,`Opened matching document: ${saved.name}`));
    if(saved.created){
      toast(bi('外贸单据已生成','Trade document generated'),'ok',{label:bi('收进文件库','Save to Library'),onClick:()=>void work(()=>saveContractToLibrary(saved.file))});
    }
  }
  async function revealContract(file:string){
    if(handoffApi.revealPath){await handoffApi.revealPath(file);}
    else{await api.officeOpenContract(file);}
  }
  async function saveContractToLibrary(file:string){
    const res=await api.inboxFromPath(file);
    msg(res.added?bi(`已收进文件库：${res.file.name}`,`Saved to library: ${res.file.name}`):bi(`文件库已有此合同：${res.file.name}`,`Already in library: ${res.file.name}`));
  }
  const currentContract=generated||contracts[0]?.file;
  const checks=docChecks(o,company?.requiredDocs||standardDocs);
  async function importFiles(files:File[]) {
    if(!files.length||busy)return;
    await work(async()=>{
      const errors:string[]=[];
      try{for(const f of files){
        try {
          if(f.size>40*1024*1024)throw Error('超过 40 MB');
          msg('正在归档 '+f.name);let text='';
          try{text=await tradeOcr(f,msg);}catch{/* Keep the original for review. */}
          await api.tradeAttach(o.id,window.suku.pathForFile(f),text);
        }catch(e){errors.push(f.name+'：'+String(e));}
      }}finally{await finishOcr().catch(()=>undefined);await refresh();}
      msg(errors.length?errors.join('；'):'附件已归档，可打开原件核对。');
    });
  }
  const cashRequests=o.requests.filter(r=>['部分付款','待付款'].includes(r.status));
  const current=cashRequests.find(r=>r.id===reqId);
  return <fieldset className="trade-detail" disabled={busy}><div className="trade-bar"><div><small>{o.company}　/　{o.party}</small><h3>{o.number}</h3></div><div><button onClick={onEdit}>编辑{sales?'订单':'合同'}</button> <button onClick={onClose}>收起详情</button></div></div>
    <p>{o.products}　{o.owner}　{o.delivery}</p>
    {!!o.sale?.additional?.length&&<div className="trade-scroll"><table>
      <thead><tr>{['产品型号','规格','数量','单价','货款小计'].map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{saleLines(o.sale).map((line,i)=><tr key={i}><td>{line.model}</td><td>{line.spec}</td>
        <td>{line.quantity} {line.unit}</td><td>{line.price}</td><td>{money(lineGoods(line))} {o.currency}</td></tr>)}</tbody>
    </table></div>}
    {o.sale&&<div className="trade-grid">{orderFields.map(([k,label])=>o.sale?.[k]&&<div key={k}>{label}<br/><b>{k==='closedAt'||k==='shippedAt'?o.sale[k]!.replace('T',' '):o.sale[k]}</b></div>)}</div>}
    <div className="trade-stats"><div>单据总额<b>{o.currency} {money(o.total)}</b></div><div>{sales?'实际已收':'实际已付'}<b>{money(o.paid)}</b></div><div>{sales?'未收款':'未付款'}<b>{money(o.balance)}</b></div>{!sales&&<><div>审批及待付占用<b>{money(o.pending)}</b></div><div>可申请<b>{money(o.available)}</b></div></>}</div>
    <section className="trade-contract-actions"><div className="trade-bar"><h4>{contractTitle}</h4><div className="row gap wrap">
      <button type="button" className="trade-primary" onClick={()=>void work(generateContract)}>{bi('生成','Generate ')}{contractTitle}</button>
      {currentContract&&<>
        <button type="button" onClick={()=>void work(()=>api.officeOpenContract(currentContract))}>{bi('打开 Word 合同','Open Word Contract')}</button>
        <button type="button" onClick={()=>void work(()=>revealContract(currentContract))}>{bi('打开所在目录','Reveal in Folder')}</button>
        <button type="button" onClick={()=>void work(()=>saveContractToLibrary(currentContract))}>{bi('收进文件库','Save to Library')}</button>
      </>}
    </div></div>
      {sales&&<div className="row gap wrap" style={{marginTop:8,alignItems:'center'}}>
        <select className="input input-sm" value={docType} onChange={e=>setDocType(e.target.value as TradeDocType)} data-testid="trade-doc-select">
          <option value="quote">{bi('外贸报价单 (Quotation)','Quotation')}</option>
          <option value="pi">{bi('形式发票 (PI)','Proforma Invoice (PI)')}</option>
          <option value="ci">{bi('商业发票 (CI)','Commercial Invoice (CI)')}</option>
          <option value="pl">{bi('装箱单 (PL)','Packing List (PL)')}</option>
        </select>
        <button type="button" onClick={()=>void work(generateForeignTradeDoc)} data-testid="trade-doc-generate">{bi('生成外贸单据','Generate Trade Doc')}</button>
        {generatedTradeDoc&&<>
          <button type="button" onClick={()=>void work(()=>api.officeOpenContract(generatedTradeDoc))}>{bi('打开外贸单据','Open Doc')}</button>
          <button type="button" onClick={()=>void work(()=>revealContract(generatedTradeDoc))}>{bi('打开所在目录','Reveal in Folder')}</button>
          <button type="button" onClick={()=>void work(()=>saveContractToLibrary(generatedTradeDoc))}>{bi('收进文件库','Save to Library')}</button>
        </>}
      </div>}
      {contracts.length>0&&<details><summary>{bi(`本单合同档案（${contracts.length}）`,`Order Contracts (${contracts.length})`)}</summary>{contracts.map(({file,name})=>
        <div className="trade-file" key={file}>
          <button type="button" title={file} onClick={()=>void work(()=>api.officeOpenContract(file))}>{name.replace(/_ord-[a-f0-9]+-[a-f0-9]+\.docx$/,'.docx')}</button>
          <button type="button" onClick={()=>void work(()=>revealContract(file))}>{bi('打开所在目录','Reveal in Folder')}</button>
          <button type="button" onClick={()=>void work(()=>saveContractToLibrary(file))}>{bi('收进文件库','Save to Library')}</button>
        </div>)}</details>}
    </section>
    {o.sourceText&&<details><summary>查看填单原文</summary><pre>{o.sourceText}</pre></details>}
    <details open={!sales}><summary>单据附件与核对（{o.files.length}）</summary><div className="trade-drop" onDragOver={e=>{e.preventDefault();e.stopPropagation();}} onDrop={e=>{e.preventDefault();e.stopPropagation();void importFiles([...e.dataTransfer.files]);}}>
      拖入合同、发票、送货单或银行回单 <label>选择附件<input type="file" multiple accept=".docx,.xlsx,.txt,.md,.csv,.tsv,.pdf,.jpg,.jpeg,.png,.webp,.xml,.ofd" onChange={e=>{const files=[...(e.target.files||[])];e.target.value='';void importFiles(files);}}/></label></div>
    {!sales&&checks.length>0&&<ul>{checks.map(n=><li key={n}>{n}</li>)}</ul>}
    {o.files.map(f=><div className="trade-file" key={f.id}><select aria-label={f.name+'类别'} value={f.kind} onChange={e=>void work(async()=>{await api.tradeFileKind(o.id,f.id,e.target.value as FileKind);await refresh();})}>{fileKinds.map(k=><option key={k}>{k}</option>)}</select>
      <button onClick={()=>void work(()=>api.tradeOpenFile(o.id,f.id))}>{f.name}</button>
      <details><summary>识别内容</summary><p>{[f.party,f.docNo,f.currency,f.amount].filter(Boolean).join(' · ')}</p><pre>{f.text||'未识别出可读文字，请打开原件核对。'}</pre></details></div>)}</details>
    {!sales&&<section><h4>付款申请与审批</h4><div className="trade-grid"><label>本次申请金额<input value={amount} onChange={e=>setAmount(e.target.value)} /></label><label>付款事由<input value={reason} onChange={e=>setReason(e.target.value)}/></label></div>
      <button onClick={()=>void work(async()=>{const key=await api.tradeRequest(o.id,{amount,reason,previous,token:payToken});setPayToken(crypto.randomUUID());setPrevious('');setReason('');setAmount('');await refresh();onOpen(key);})}>{previous?'修改后重新提交':'生成付款单并提交签批'}</button>
      {o.requests.map(r=><div className="trade-request" key={r.id}><b>{r.date}　{o.currency} {money(r.cents)}　{r.status}</b><div>{r.reason}　{r.returned&&'退回原因：'+r.returned}</div>
      <small>已签 {r.signed.length}/{r.required.length}　{r.status==='审批中'&&'待签：'+r.required.filter(x=>!r.signed.includes(x)).join('、')}　·　提交时附件 {r.files.length} 份</small>
      <div><button onClick={()=>onOpen(r.key)}>查看单据与签字</button>
      {!r.returned&&r.remaining===r.cents&&<button onClick={()=>{setCorrection(r.id);setCorrNote('');}}>退回修改</button>}
      {r.returned&&<button onClick={()=>{setPrevious(r.id);setReason(r.reason);setAmount((r.cents/100).toFixed(2));msg('已带入退回的申请，请修改后重新提交。');}}>按此单重提</button>}</div></div>)}</section>}
    <section><h4>{sales?'回款登记':'实际付款登记'}</h4><div className="trade-grid">{!sales&&<label>已签批申请<select aria-label="已签批申请" value={reqId} onChange={e=>{setReqId(e.target.value);const r=cashRequests.find(x=>x.id===e.target.value);setCash(r?(r.remaining/100).toFixed(2):'');}}><option value="">请选择</option>{cashRequests.map(r=><option key={r.id} value={r.id}>{r.reason} · 待付 {money(r.remaining)}</option>)}</select></label>}
    <label>{sales?'本次回款':'本次付款'}<input value={cash} onChange={e=>setCash(e.target.value)}/></label><label>实际到账 / 付款日<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
    <label>回单号 / 凭据编号<input value={reference} onChange={e=>setReference(e.target.value)}/></label><label>关联回单附件<select aria-label="关联回单附件" value={receipt} onChange={e=>setReceipt(e.target.value)}><option value="">无附件</option>{o.files.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label><label>流水备注<input value={cashNote} onChange={e=>setCashNote(e.target.value)}/></label></div>
    <button disabled={!cash||!reference.trim()||(!sales&&!current)} onClick={()=>void work(async()=>{const wasSettled=o.balance<=0;await api.tradeTransfer(o.id,{token,amount:cash,reference,date,note:cashNote,fileId:receipt,requestId:reqId});setToken(crypto.randomUUID());setCash('');setReference('');setReceipt('');setCashNote('');await refresh();msg('流水已记入台账。');if(!wasSettled)toast(bi('流水已记入台账','Transaction recorded'),'ok');})}>{sales?'登记实际回款':'登记实际付款'}</button>
    {o.transfers.map(t=><div className="trade-request" key={t.id}>{t.date}　<b>{o.currency} {money(t.cents)}</b>　{t.reference}　{t.note}　{t.voidReason?'已冲销 · '+t.voidReason:<button onClick={()=>{setCorrection(t.id);setCorrNote('');}}>冲销</button>}</div>)}</section>
    {correction&&<div className="trade-request"><label>退回字段及修改意见 / 冲销原因<input value={corrNote} onChange={e=>setCorrNote(e.target.value)}/></label><button onClick={()=>setCorrection('')}>取消</button> <button disabled={!corrNote.trim()} onClick={()=>void work(async()=>{if(o.requests.some(r=>r.id===correction))await api.tradeReturn(o.id,correction,corrNote);else await api.tradeVoid(o.id,correction,corrNote);setCorrection('');await refresh();msg('原因已留档。');})}>确认并留档</button></div>}
    <div role="status">{message}</div></fieldset>;
}
