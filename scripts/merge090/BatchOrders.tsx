import React,{useEffect,useState,useMemo} from 'react';
import {Modal,toast} from '../../src/renderer/ui';
import {api} from '../../src/renderer/api';
import {ymd} from '../../src/core/calendar';
import {money} from '../../src/core/trade-types';
import {planBatch,batchSignature,type BatchGroup,type BatchDefaults,type BatchRow,type ExistingOrder} from '../../src/core/order-batch';
import {checkedSource} from './DifferenceView';

type LocalDoc={
 sheet?:string;addresses?:string[];origin?:string;intakeIssue?:string;columns?:unknown;posting?:unknown;
 name:string;displayName?:string;file?:File;digest?:string;partial?:boolean;multi?:boolean;originalText?:string;ocr?:boolean;table?:boolean;id?:number;
};
type SourceGroup={key:string;items:LocalDoc[]};
type Undo={token:string;at:number;rows:{number:string;party:string;reason:string}[]};
type Props={
 groups:SourceGroup[];company:string;companies:string[];expanded:boolean;busy:boolean;
 jump:(key:string)=>void;
};
const call=(action:string,value?:unknown)=>window.suku.call('batchOrders',action,value);

function collect(scope:SourceGroup[]){
 const snapshot:BatchGroup[]=[],origins=new Map<string,{key:string;docs:LocalDoc[]}>();
 for(const group of scope){
  const docs=group.items.filter(d=>d.file&&d.digest&&!d.columns);
  if(!docs.length)continue;
  const key=String(snapshot.length);
  snapshot.push({key,linked:group.items.some(d=>!!d.id),sources:docs.map(d=>({
   name:(d.displayName||d.name).slice(0,480),hash:d.digest!,raw:(d.originalText||'').slice(0,20001),table:!!d.table,
   sheet:d.sheet,addresses:d.addresses,origin:d.origin,intakeIssue:d.intakeIssue,
   multi:!!d.multi,ocr:!!d.ocr,partial:!!d.partial,
  }))});
  origins.set(key,{key:group.key,docs});
 }
 return {snapshot,origins};
}

function OrderPreview({row,checked,toggle,jump}:{row:BatchRow;checked:boolean;toggle:()=>void;jump:()=>void}){
 const c=row.candidate;
 const title=[row.number||'缺少单号',row.party].filter(Boolean).join(' · ');
 return <section className="bo-row" data-testid={c?'batch-ready':'batch-blocked'}>
  <div className="bo-title">
   {c?<label><input type="checkbox" aria-label={'新建 '+row.number} checked={checked} onChange={toggle}/><b>{title}</b></label>:<b>{title}</b>}
   {c?<strong>{c.currency} {money(row.total!)}</strong>:<button className="btn btn-sm" onClick={jump}>去核对</button>}
  </div>
  {c?<div className="bo-values">
   <div>{c.lines.map(l=>[l.model,l.spec,l.quantity+l.unit+' × '+l.price].filter(Boolean).join(' ')).join('　/　')}</div>
   <small>{[c.company,c.owner,'下单 '+c.date,c.sale.shipBy&&'交期 '+c.sale.shipBy,
    '运费 '+c.sale.freight,'约定首付 '+c.sale.deposit].filter(Boolean).join('　')}</small>
   {row.warnings.length>0&&<small className={row.confirmIndividually?'od-warning':''}>{row.warnings.join(' · ')}</small>}
   <details><summary>查看来源 · {row.sourceNames.length} 份</summary><blockquote>{c.sourceText}</blockquote></details>
  </div>:<><div className="od-warning">{row.issues.join(' · ')}</div><small>{row.sourceNames.join(' / ')}</small></>}
 </section>;
}

export function BatchOrders({groups,expanded,busy,jump,company,companies}:Props){
 const [orders,show]=useState<ExistingOrder[]>();
 const [defaults,set]=useState<BatchDefaults>({company:'',currency:'',unit:'',date:ymd()});
 const [picked,choose]=useState<Map<string,boolean>>(new Map());
 const [waiting,lock]=useState(false),[message,warn]=useState('');
 const [filter,view]=useState(false);
 const [last,keep]=useState<Undo|null>(null),[undo,confirm]=useState(false);
 const [batch,capture]=useState<ReturnType<typeof collect>>();
 const [linkTables,link]=useState(true);
 const available=groups.some(g=>g.items.some(d=>d.file&&d.digest&&!d.columns&&!d.posting));
 const unresolved=groups.filter(g=>g.items.some(d=>d.columns)).length;
 useEffect(()=>{
  let active=true;
  const read=()=>call('inspect').then(data=>{if(active)keep(data)}).catch(()=>{if(active)keep(null)});
  read();window.addEventListener('sales-update',read);
  return ()=>{active=false;window.removeEventListener('sales-update',read)};
 },[]);
 const plan=useMemo(()=>{
  try{return {rows:batch&&orders?planBatch(batch.snapshot,defaults,orders):[],error:''}}
  catch(e){return {rows:[],error:e instanceof Error?e.message:String(e)}}
 },[batch,orders,defaults]);
 const ready=plan.rows.filter(r=>r.candidate),blocked=plan.rows.filter(r=>!r.candidate);
 const selected=ready.filter(r=>picked.get(r.key)??!r.confirmIndividually);
 const selectedKeys=new Set(selected.map(r=>r.key));
 const totals=new Map<string,number>();
 for(const row of selected){
  const c=row.candidate!;
  totals.set(c.currency,(totals.get(c.currency)||0)+row.total!);
 }
 const totalText=Array.from(totals,([k,v])=>Number.isSafeInteger(v)?k+' '+money(v):k+' 合计超出显示范围').join('　');
 function patch(fields:Partial<BatchDefaults>){set({...defaults,...fields});warn('')}
 function close(){
  if(waiting)return;
  show(undefined);confirm(false);capture(undefined);warn('');
 }
 async function open(){
  if(busy||waiting)return;
  lock(true);
  try{
   capture(collect(groups));
   const ledger=await api.tradeList();
   choose(new Map());warn('');view(false);set(d=>({...d,company:company||d.company,date:ymd()}));show(ledger);
  }catch{toast('台账读取失败，请重新打开预览','error')}finally{lock(false)}
 }
 async function submit(){
  if(!batch||!selected.length||waiting||busy)return;
  lock(true);warn('');
  try{
   const seen=new Set<File>();
   for(const row of selected){
    for(const doc of batch.origins.get(row.key)!.docs){
     if(!doc.file||seen.has(doc.file))continue;
     try{await checkedSource(doc)}catch{throw Error('原件已变化或不可读取，请重新添加「'+doc.name+'」。本次未建单。')}
     seen.add(doc.file);
    }
   }
   const payload={groups:batch.snapshot,defaults,selected:[...selectedKeys],signature:batchSignature(plan.rows),linkTables};
   const {created}=await call('commit',payload);
   show(undefined);capture(undefined);window.dispatchEvent(new Event('sales-update'));
   toast('已新建 '+created+' 张销售订单，可预览撤销','ok');
  }catch(e){warn(e instanceof Error?e.message:String(e))}finally{lock(false)}
 }
 async function previewUndo(){
  if(waiting)return;
  lock(true);warn('');
  try{
   const previous=await call('inspect');keep(previous);
   if(previous)confirm(true);else toast('此批次已撤销','info');
  }catch{toast('读取上次建单失败，请重试','error')}finally{lock(false)}
 }
 async function remove(){
  if(!last||waiting)return;
  lock(true);warn('');
  try{
   const {removed}=await call('undo',last.token);
   keep(null);confirm(false);window.dispatchEvent(new Event('sales-update'));toast('已撤销 '+removed+' 张订单，原件保持不变','ok');
  }catch(e){warn(e instanceof Error?e.message:String(e))}finally{lock(false)}
 }
 if(!expanded&&!orders&&!undo)return null;
 return <>
  {available&&<button type="button" className="btn btn-sm" data-testid="batch-preview" disabled={busy||waiting} onClick={open}>预览建单</button>}
  {last&&<button type="button" className="btn btn-sm" disabled={busy||waiting} onClick={previewUndo}>撤销上次建单</button>}
  {orders&&batch&&<Modal title="批量建销售订单" width={840} className="od-dialog bo-dialog" onClose={close} footer={<>
   <small role="status">{selected.length?'已选 '+selected.length+' 单　'+totalText:'请选择要建的订单'}</small>
   <button className="btn" disabled={waiting} onClick={close}>取消</button>
   {filter?<button className="btn btn-primary" disabled={waiting} onClick={()=>view(false)}>返回可建单列表</button>:
    <button className="btn btn-primary" data-testid="batch-commit" disabled={!selected.length||waiting||busy} onClick={submit}>
     {waiting?'核对原件中…':'确认新建 '+selected.length+' 单'}</button>}
  </>}>
   <div className="od-form" inert={waiting?true:undefined}>
    <div><b>只补原件没写的字段</b><small>　当前筛选范围内，本次添加的文件。未列运费和首付按 0，均不登记实际收付款或发货。</small></div>
    <fieldset className="bo-settings" disabled={waiting}>
     <label>我方公司<input className="input" aria-label="本批公司" list="batch-companies" maxLength={160} value={defaults.company}
      placeholder="沿用单据" onChange={e=>patch({company:e.target.value})}/></label>
     <datalist id="batch-companies">{companies.map(c=><option value={c} key={c}/>)}</datalist>
     <label>币种<input className="input" aria-label="本批币种" placeholder="如 CNY" maxLength={3} value={defaults.currency} onChange={e=>patch({currency:e.target.value.toUpperCase()})}/></label>
     <label>单位<input className="input" aria-label="本批单位" maxLength={20} placeholder="如 件" value={defaults.unit} onChange={e=>patch({unit:e.target.value})}/></label>
     <label>下单日期<input className="input" aria-label="本批日期" type="date" value={defaults.date} onChange={e=>patch({date:e.target.value})}/></label>
    </fieldset>
    <div className="od-actions">
     <button type="button" className="btn btn-sm" aria-pressed={!filter} onClick={()=>view(false)}>可建单 {ready.length}</button>
     <button type="button" className="btn btn-sm" aria-pressed={filter} onClick={()=>view(true)}>暂不建单 {blocked.length}</button>
     {!filter&&ready.length>0&&<button type="button" className="btn btn-sm" onClick={()=>{
      const all=new Map(picked),clear=selected.length>0;
      for(const row of ready)all.set(row.key,!clear&&!row.confirmIndividually);
      choose(all);
     }}>{selected.length?'清空勾选':'勾选常规单据'}</button>}
    </div>
    {batch.snapshot.some(g=>g.sources.some(s=>s.table))&&<label className="bc-confirm">
     <input type="checkbox" checked={linkTables} disabled={waiting} onChange={e=>link(e.target.checked)}/>在本机保留原表关联，之后可核对单元格变化
    </label>}
    {!!unresolved&&<small className="od-warning">另有 {unresolved} 份表格尚未选列，未列入本次预览。</small>}
    {last&&<small>确认后，批量撤销只保留最近一次建单。</small>}
    {(message||plan.error)&&<div role="alert">{message||plan.error}</div>}
    {!filter&&!ready.length&&!plan.error&&<p>还没有可直接建单的资料。补齐上方字段，或查看暂不建单的原因。</p>}
    {filter&&!blocked.length&&<p>当前没有需要单独核对的资料。</p>}
    {(filter?blocked:ready).map(row=><OrderPreview key={row.key} row={row} checked={selectedKeys.has(row.key)}
     toggle={()=>choose(new Map(picked).set(row.key,!selectedKeys.has(row.key)))}
     jump={()=>{if(!waiting){close();jump(batch.origins.get(row.key)!.key)}}}/>)}
   </div>
  </Modal>}
  {last&&undo&&<Modal title="预览撤销上次批量建单" width={650} className="od-dialog bo-dialog" onClose={close} footer={<>
    <button className="btn" disabled={waiting} onClick={close}>取消</button>
    <button className="btn btn-primary" disabled={waiting||last.rows.some(r=>!!r.reason)} onClick={remove}>确认撤销 {last.rows.length} 单</button>
   </>}>
   <div className="od-form"><small>{new Date(last.at).toLocaleString()}　只移除本批新建且从未修改的订单，不改动原文件。</small>
    {last.rows.map(r=><div key={r.number}>{r.number} · {r.party}　<b className="od-warning">{r.reason}</b></div>)}
    {last.rows.some(r=>!!r.reason)&&<div role="alert">存在已改动或关联的订单，整批保留。</div>}
    {message&&<div role="alert">{message}</div>}
   </div>
  </Modal>}
 </>;
}
