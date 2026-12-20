import {randomUUID} from 'node:crypto';
import type {BatchGroup} from '../../src/core/order-batch';
export type LocalCell={field:string;sheet:string;line:number;header:number;index:number;label:string;value:string;address:string};
type Snapshot={file:string;hash:string;cells:LocalCell[]};
type Grant=Snapshot&{text:string};
const grants=new WeakMap<object,Map<string,Grant>>();
// The renderer receives an opaque id, never a writable source path. Limit the
// lifetime to this store session and bound the retained extraction data.
export function rememberOrigin(store:object,grant:Grant){
 if(grant.text.length>20000)return;
 let map=grants.get(store);
 if(!map){map=new Map();grants.set(store,map)}
 if(map.size>=1500)map.delete(map.keys().next().value!);
 const token=randomUUID();map.set(token,grant);
 return token;
}
export function forgetOrigins(store:object,tokens:unknown){
 if(!Array.isArray(tokens)||tokens.length>5000)return;
 for(const token of tokens)if(typeof token==='string')grants.get(store)?.delete(token);
}
export async function verifyOrigins(store:object,groups:BatchGroup[],selected:string[],digest:(file:string)=>Promise<string>){
 const checked=new Map<string,string>(),result=new Map<string,Snapshot>();
 const map=grants.get(store);
 for(const g of groups){
  if(!selected.includes(g.key))continue;
  for(const source of g.sources){
   if(!source.table)continue;
   const ref=source.origin&&map?.get(source.origin);
   if(!ref||ref.text!==source.raw||ref.hash!==source.hash||source.sheet!==ref.cells[0]?.sheet||
    JSON.stringify(ref.cells.map(c=>c.address))!==JSON.stringify(source.addresses))
    throw Error('原表定位已过期，请重新添加表格');
   if(!checked.has(ref.file))checked.set(ref.file,await digest(ref.file));
   if(checked.get(ref.file)!==ref.hash)throw Error('原表已变化，请重新添加表格');
   const previous=result.get(g.key);
   if(previous&&previous.file!==ref.file)throw Error('同一订单无法关联不同原表');
   result.set(g.key,{file:ref.file,hash:ref.hash,cells:[...(previous?.cells||[]),...ref.cells]});
  }
 }
 return result;
}
