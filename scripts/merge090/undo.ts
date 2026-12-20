import {createHash,randomUUID} from 'node:crypto';
const digest=(data:string)=>createHash('sha256').update(data).digest('hex');
const key=(kind:string,scope:'excel'|'intake')=>{
 if(!['销售','采购'].includes(kind))throw Error('台账类型无效');
 return scope==='intake'?'intake:last:'+kind:'excel:last:'+kind;
};
const orderKey=(id:string)=>'trade:order:'+id;
export function recordImport(store:any,kind:string,ids:string[],scope:'excel'|'intake'='excel'){
 if(!ids.length)return;
 const rows=ids.map(id=>{
  const raw=store.getKv(orderKey(id)),o=JSON.parse(raw);
  if(o.kind!==kind||o.id!==id)throw Error('无法建立导入记录');
  return {id,number:o.number,party:o.party,transfers:o.transfers.length,shipments:o.shipments.length,hash:digest(raw),
   ...(scope==='intake'?{sourceHash:digest(store.getKv('excel:source:'+id)||'')}:{})};
 });
 store.setKv(key(kind,scope),JSON.stringify({token:randomUUID(),at:Date.now(),rows}));
}
export function undoImport(api:any,kind:string,token?:string,scope:'excel'|'intake'='excel'){
 const store=api.store,k=key(kind,scope);
 const result=store.transaction(()=>{
  const raw=store.getKv(k);
  if(!raw&&!token)return null;
  const batch=JSON.parse(raw||'null');
  if(!batch||token!==undefined&&batch.token!==token)throw Error('导入批次已变化，请重新预览');
  const linked=new Set<string>();
  for(const {v} of store.all("SELECT v FROM kv WHERE k NOT LIKE 'excel:last:%' AND (instr(v,'orderId') OR instr(v,'tradeId'))")){
   for(const id of v.match(/[a-f0-9-]{36}/gi)||[])linked.add(id);
  }
  if(scope==='intake'){
   const numbers=new Set<string>();
   for(const row of store.all("SELECT meta_json FROM project_items WHERE meta_json LIKE '%\"orderDecision\"%'")){
    const number=JSON.parse(row.meta_json)?.orderDecision?.facts?.order;
    if(typeof number==='string')numbers.add(number.normalize('NFKC').trim().toUpperCase());
   }
   for(const row of batch.rows)if(numbers.has(row.number.normalize('NFKC').trim().toUpperCase()))linked.add(row.id);
  }
  const rows=batch.rows.map(({id,hash,sourceHash,...info}:any)=>{
   const data=store.getKv(orderKey(id));
   const reason=!data?'单据已移除':digest(data)!==hash?'导入后已变更':
    sourceHash&&sourceHash!==digest(store.getKv('excel:source:'+id)||'')?'原表关联已修改':linked.has(id)?'已有关联记录':'';
   return {...info,reason};
  });
  if(token===undefined)return {rows,token:batch.token,at:batch.at};
  if(rows.some((r:any)=>r.reason))throw Error('单据已变更或有关联，已保留整批，请重新预览');
  for(const {id} of batch.rows)store.run('DELETE FROM kv WHERE k IN (?,?)',[orderKey(id),'excel:source:'+id]);
  store.run('DELETE FROM kv WHERE k=?',[k]);
  return {removed:rows.length};
 });
 if(token!==undefined){store.save();api.hooks.trayRefresh?.()}
 return result;
}
