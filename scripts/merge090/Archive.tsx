import React,{useState} from 'react';
const call=(op:string,data:any)=>window.suku.call('archiveOrders',op,data);
type Source={name:string,hash:string,number:string,party:string,multiple:boolean,reason:string};
type Preview={root:string,token:string,files:File[],rows:Source[],selected:boolean[],items:{display:string,skip:boolean}[]};
export function Archive({docs,busy,orders}:any){
 const [plan,set]=useState<Preview>(),[result,notice]=useState<any>(),[working,lock]=useState(false),[error,warn]=useState('');
 const [edit,modify]=useState<{i:number,party:string,number:string}>();
 const batches=new Map<string,any[]>();
 for(const d of docs)if(d.file){
  if(!batches.has(d.digest))batches.set(d.digest,[]);
  batches.get(d.digest)!.push(d);
 }
 async function run(fn:()=>Promise<void>){
  lock(true);warn('');
  try{await fn()}catch(e){warn(String(e))}finally{lock(false)}
 }
 async function preview(){
  const files:File[]=[];
  const customers=new Map<string,Set<string>>();
  for(const d of docs){
   if(!d.number||!d.party||d.multi)continue;
   const n=d.number.toUpperCase();
   if(!customers.has(n))customers.set(n,new Set());
   customers.get(n)!.add(d.party);
  }
  const rows=[...batches.values()].map(group=>{
   const {file,number,party,digest}=group[0];
   const multiple=group.some(d=>d.number!==number||d.party!==party||d.multi);
   files.push(file);
   const matches=number?orders.filter((o:any)=>o.number.toUpperCase()===number.toUpperCase()):[];
   const candidates=customers.get(number?.toUpperCase())||new Set<string>();
   const inferred=candidates.size===1?[...candidates][0]:'';
   const partial=group.some(d=>d.partial);
   const conflict=partial||matches.length>1||candidates.size>1||matches.length===1&&inferred&&inferred!==matches[0].party;
   const owner=conflict?'':party||matches[0]?.party||inferred;
   const reason=multiple?'包含多张单据':partial?'部分图片待核对':conflict?'客户归属有冲突':!number?'缺少单号':!owner?'缺少客户':!party?(matches.length?'按台账单号补全客户':'同批单据补全客户'):matches.length?'客户与台账相符':'来自原件';
   return {name:file.name,hash:digest,number,party:owner,multiple,reason};
  });
  const p=await call('preview',rows);
  if(p){set({...p,files,rows,selected:p.items.map((r:any)=>!r.skip)});modify(undefined)}
 }
 async function revise(){
  if(!plan||!edit)return;
  const rows=plan.rows.slice();
  rows[edit.i]={...rows[edit.i],party:edit.party.trim(),number:edit.number.trim(),reason:'手动指定'};
  const p=await call('revise',{token:plan.token,rows});
  set({...plan,...p,rows,selected:p.items.map((r:any,i:number)=>!r.skip&&(plan.items[i].skip||plan.selected[i]))});
  modify(undefined);
 }
 async function copy(){
  if(!plan||edit)return;
  const {selected,token}=plan;
  if(plan.files.reduce((s,f,i)=>s+(selected[i]?f.size:0),0)>128*1024*1024)throw Error('已选文件超过 128 MB，请减少勾选数量');
  const files=[];
  for(const [i,f] of plan.files.entries())files.push(selected[i]?new Uint8Array(await f.arrayBuffer()):null);
  set(undefined);
  notice(await call('copy',{token,files,selected}));
 }
 if(!batches.size&&!result&&!error)return null;
 const count=plan?.selected.filter(Boolean).length||0;
 const available=plan?.items.filter(r=>!r.skip).length||0;
 return <div className="ws-archive">
 {!plan&&!!batches.size&&<button className="btn" disabled={busy||working} onClick={()=>run(preview)}>整理到文件夹 · {batches.size} 份</button>}
 {!plan&&result&&<span role="status">　已复制 {result.count} 份　<button className="btn" disabled={working} onClick={()=>run(async()=>{const token=result.token;notice(null);await call('undo',{token});warn('已撤销本次归档')})}>撤销归档</button></span>}
 {plan&&<section aria-label="归档预览"><b>归档预览</b>　<span>{plan.root}</span>
 <div className="ws-row"><button className="btn btn-sm" disabled={!available||working||!!edit} onClick={()=>set({...plan,selected:plan.items.map(r=>!r.skip&&count!==available)})}>{count===available?'取消全选':'全选'}</button>
 <span>已选 {count} / {plan.items.length} 份　仅复制文件，调整目录不会修改台账</span></div>
 <div className="ws-destinations">{plan.items.map((r,i)=>{
  const row=plan.rows[i];
  return <div key={row.hash}>
  <label><input type="checkbox" checked={plan.selected[i]} disabled={r.skip||working||!!edit} aria-label={'选择 '+row.name} onChange={()=>set({...plan,selected:plan.selected.map((v,j)=>i===j?!v:v)})}/>
  <span>{r.display}</span></label><small>{r.skip?'相同文件已存在':row.reason}</small>
  {!row.multiple&&<button className="btn btn-sm" aria-label={'调整 '+row.name} disabled={working||!!edit} onClick={()=>modify({i,party:row.party,number:row.number})}>调整</button>}
  {edit?.i===i&&<div className="ws-row">
   <input aria-label="归档客户" placeholder="客户名称" maxLength={65} value={edit.party} onChange={e=>modify({...edit,party:e.target.value})}/>
   <input aria-label="归档单号" placeholder="订单号" maxLength={65} value={edit.number} onChange={e=>modify({...edit,number:e.target.value})}/>
   <button className="btn" disabled={working||!edit.party.trim()||!edit.number.trim()} onClick={()=>run(revise)}>更新预览</button>
   <button className="btn" disabled={working} onClick={()=>modify(undefined)}>放弃调整</button>
  </div>}
  </div>
 })}</div>
 <div className="ws-row"><button className="btn btn-primary" disabled={!count||working||!!edit} onClick={()=>run(copy)}>确认归档 {count} 份</button>
 <button className="btn" disabled={working} onClick={()=>{set(undefined);modify(undefined);warn('')}}>取消归档</button></div></section>}
 {error&&<span role="status">{error}</span>}
 </div>
}
