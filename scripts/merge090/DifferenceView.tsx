import {Impact,SendToBoard,CopyQuestion} from '../../src/renderer/OrderDecision';
import {ShippingTrial} from '../../src/renderer/ShippingTrial';
import {caseEvidence,evidenceKey,type OrderFacts} from '../../src/core/order-decision';
import React,{useState,useEffect} from 'react';
import type {FieldSource} from '../../src/core/order-differences';
import type {ReviewItem} from '../../src/core/order-review';
import {summarizeDocument,orderEvidence} from '../../src/core/order-summary';


const reading=new WeakMap<File,Promise<string>>();
async function digest(file:File){
 const bytes=await file.arrayBuffer();
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(n=>n.toString(16).padStart(2,'0')).join('');
}
export async function checkedSource(doc:any){
 if(doc.id)return window.suku.call('orderSourceText',doc.id,doc.version);
 if(doc.file&&doc.digest){
  const file=doc.file;
  const check=reading.get(file)??digest(file).finally(()=>reading.delete(file));
  reading.set(file,check);
  if(await check!==doc.digest)throw Error('文件已变化');
 }
 return doc.originalText??doc.text;
}
export async function resolveQuote(d:any,label:string,value:string,field?:FieldItem['field'],index=0){
 try{
  const raw=await checkedSource(d);
  const current=summarizeDocument(d.id?raw.slice(0,20000):raw);
  const same=current.number===d.number&&JSON.stringify(current.values)===JSON.stringify(d.values);
  return {title:same?label:'内容已更新，请刷新',lines:same?orderEvidence(raw,label,value):[],
   evidence:same&&field?caseEvidence(raw,field,index,{name:d.displayName||d.name,version:d.version||d.digest,fileId:d.id,partial:!!(d.partial||d.intakeIssue),addresses:d.addresses}):undefined};
 }catch{return {title:'原文不可用',lines:[]}}
}
function Value({doc,entry,label,view,proof}:{doc:any;entry:FieldSource;label:string;view:()=>void;proof?:Awaited<ReturnType<typeof resolveQuote>>}){
 const money=['合计','运费','单价','约定首付'].includes(label);
 return <section className="ws-compare-item">
  <small>{doc.displayName||doc.name}</small>
  <b>{proof&&proof.title!==label?'原识别值　':''}{entry.value}{money&&entry.currency?' '+entry.currency:''}</b>
  {!proof?<small>正在核对原文…</small>:proof.lines.length===1?
   <blockquote>{doc.addresses?.[proof.lines[0].line-1]||'第 '+proof.lines[0].line+' 行'}　{proof.lines[0].quote}</blockquote>:
   <span>{proof.title!==label?proof.title:proof.lines.length?'原文出现多次，请核对':'原文未能唯一定位'}</span>}
  <button type="button" onClick={view}>查看这份单据</button>
 </section>
}
type FieldItem=Extract<ReviewItem,{kind:'field'}>;
type Props={
 order:string;ownership:boolean;owner?:string;showCard:(p:number,id:string)=>void;refreshProjects:()=>void;
 items:any[];fields:FieldItem[];active:FieldItem;select:(item:FieldItem)=>void;
 close:()=>void;view:(d:any)=>void;viewed:ReadonlySet<string>;ready:(stamp:string,reason:string)=>void;
};
export function DifferenceView({items,fields,active,select,close,view,viewed,ready,order,ownership,owner,showCard,refreshProjects}:Props){
 const [limit,more]=useState(6);
 const [proofs,setProofs]=useState<Awaited<ReturnType<typeof resolveQuote>>[]>([]);
 const {field,stamp}=active;
 const factsFor=(results:typeof proofs):OrderFacts|undefined=>{
  const sources=results.flatMap(r=>r.evidence?[r.evidence]:[]);
  return sources.length===field.values.length?{order,label:field.label,model:field.model,ownership,sources}:undefined;
 };
 const facts=React.useMemo(()=>factsFor(proofs),[proofs,order,field,ownership]);
 const read=(count:number)=>Promise.all(field.values.slice(0,count).map((v,i)=>resolveQuote(items[v.index],field.label,v.value,field,i)));
 async function verify(){
  const results=await read(field.values.length);
  const fresh=factsFor(results);
  if(!facts||!fresh||evidenceKey(fresh)!==evidenceKey(facts)){
   ready(stamp,'原件已变化或不可用');
   throw Error('原件已变化或不可用，请返回核对并重新添加');
  }
 }
 useEffect(()=>{
  let live=true;

  // The parent replaces this component when the versioned field changes.
  // Don't hash every original again on a search keystroke or a view-only mark.
  read(limit).then(results=>{
   if(!live)return;
   setProofs(results);
   ready(stamp,results.some(r=>r.title!==field.label)?'原件已变化或不可用':
     field.values.length>limit?'请展开其余来源':'');
  });
  return ()=>{live=false};
 },[stamp,limit]);
 return <div className="ws-compare" aria-label="单据差异">
 <div className="ws-current"><b>原文对照</b><button className="btn btn-sm" onClick={close}>返回单据</button></div>
 <div className="ws-switches">{fields.map(f=><button key={f.stamp} aria-pressed={stamp===f.stamp} onClick={()=>select(f)}
  data-viewed={viewed.has(f.stamp)} aria-description={viewed.has(f.stamp)?'本次已看过':'未看过'}>{f.label}</button>)}</div>
 {facts?<Impact facts={facts}>
  {facts.sources.length<=30?<SendToBoard facts={facts} owner={owner} verify={verify} showCard={showCard} refreshProjects={refreshProjects}/>:<small>来源超过 30 份，请分批核对</small>}
  <CopyQuestion facts={facts}/>
 </Impact>:field.warning&&<p role="status">{field.warning}</p>}
 {facts&&<ShippingTrial facts={facts}/>}
 <div className="ws-compare-grid">{field.values.slice(0,limit).map((v,i)=><Value key={v.index} doc={items[v.index]} proof={proofs[i]} entry={v} label={field.label} view={()=>view(items[v.index])}/>)}</div>
 {field.values.length>limit&&<button className="btn" onClick={()=>more(limit+6)}>查看更多来源（剩余 {field.values.length-limit} 份）</button>}
 </div>
}
