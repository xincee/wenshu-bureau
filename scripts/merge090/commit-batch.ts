import {batchSignature,planBatch,type BatchDefaults,type BatchGroup,type BatchOrder,type ExistingOrder} from '../../src/core/order-batch';
import {recordImport,undoImport} from './undo';
import type {Store} from '../../src/core/store';
import {verifyOrigins,forgetOrigins} from './intake-origin';

type NativeApi={store:Store;tradeList:()=>ExistingOrder[];hooks:{trayRefresh?:()=>void}};
type Payload={groups:BatchGroup[];defaults:BatchDefaults;selected:string[];signature:string;linkTables?:boolean};
type SaveOrder=(store:Store,order:BatchOrder)=>string;
export async function submitBatch(api:NativeApi,operation:string,payload:Payload|string|undefined,saveOrder:SaveOrder){
 if(operation==='forget')return forgetOrigins(api.store,payload);
 const store=api.store;
 if(operation==='commit'&&payload&&typeof payload==='object'&&payload.linkTables===true){
  const {fileHash}=await import('./trace');
  const origins=await verifyOrigins(store,payload.groups,payload.selected,fileHash);
  if(store!==api.store)throw Error('工作资料已切换，请重新预览');
  return batchOrders(api,operation,payload,saveOrder,origins);
 }
 return batchOrders(api,operation,payload,saveOrder);
}
export function batchOrders(api:NativeApi,operation:string,payload:Payload|string|undefined,saveOrder:SaveOrder,
 origins?:Awaited<ReturnType<typeof verifyOrigins>>){
 if(operation==='inspect')return undoImport(api,'销售',undefined,'intake');
 if(operation==='undo'&&typeof payload==='string'&&payload)return undoImport(api,'销售',payload,'intake');
 if(operation!=='commit'||!payload||typeof payload==='string')throw Error('请先预览单据');
 const {groups,defaults,selected,signature}=payload;
 if(!Array.isArray(selected)||!selected.length||new Set(selected).size!==selected.length)throw Error('请选择本次要新建的订单');
 const {store}=api;
 const created=store.transaction(()=>{
  // The native ledger's save() defers disk writes while the transaction is open.
  // Rebuild from the evidence and current ledger, never trust renderer amount fields.
  const rows=planBatch(groups,defaults,api.tradeList());
  if(batchSignature(rows)!==signature)throw Error('台账或单据已变化，请重新预览');
  const chosen=rows.filter(r=>selected.includes(r.key));
  if(chosen.length!==selected.length||chosen.some(r=>!r.candidate))throw Error('所选单据有待核对项，未建单');
  const ids=chosen.map(r=>{
   const id=saveOrder(store,r.candidate!);
   const source=origins?.get(r.key);
   if(source)store.setKv('excel:source:'+id,JSON.stringify(source));
   return id;
  });
  recordImport(store,'销售',ids,'intake');
  return ids.length;
 });
 store.save();api.hooks.trayRefresh?.();
 return {created};
}
