import {createHash,randomUUID} from 'node:crypto';
import {basename} from 'node:path';

type Entry={id:string,number:string,company:string,party:string,kind:string,stamp:string};
type Plan={id:string,token:string,from:string,to:string,hash:string,rows:Entry[],undo:boolean};
const pending=new WeakMap<object,Plan>();
const stamp=(raw:string,order:string)=>createHash('sha256').update(raw).update('\0').update(order).digest('hex');
const stale=()=>Error('原表或单据已变化，请重新预览');
export function prepare(store:any,id:string,from:string,to:string,hash:string){
 const rows:Entry[]=[];
 const records=store.all(`SELECT s.v AS raw,o.v AS data FROM kv s
 JOIN kv o ON o.k='trade:order:'||substr(s.k,14)
 WHERE s.k GLOB 'excel:source:*' AND json_extract(s.v,'$.hash')=? AND json_extract(s.v,'$.file')=?`,[hash,from]);
 for(const {raw,data} of records){
  const {id,number,company,party,kind}=JSON.parse(data);
  rows.push({id,number,company,party,kind,stamp:stamp(raw,data)});
 }
 if(!rows.some(row=>row.id===id))throw stale();
 rows.sort((a,b)=>Number(b.id===id)-Number(a.id===id)||a.number.localeCompare(b.number));
 const token=randomUUID();
 pending.set(store,{id,token,from,to,hash,rows,undo:false});
 return {token,source:from,target:to,name:basename(to),rows:rows.map(({stamp,...info})=>info)};
}
export async function apply(api:any,id:string,request:any,fileHash:(p:string)=>Promise<string>){
 const store=api.store,plan=pending.get(store);
 if(!plan||plan.id!==id||plan.token!==request.token)throw stale();
 if(request.action==='cancel'){pending.delete(store);return null}
 if(request.action!==(plan.undo?'undo':'confirm'))throw stale();
 const rows=plan.undo||request.all===true?plan.rows:plan.rows.slice(0,1);
 if(!plan.undo&&await fileHash(plan.to)!==plan.hash)throw stale();
 if(api.store!==store||pending.get(store)!==plan)throw stale();
 const reverse=store.transaction(()=>{
  const result:Entry[]=[];
  for(const row of rows){
   const key='excel:source:'+row.id,raw=store.getKv(key),order=store.getKv('trade:order:'+row.id);
   if(!raw||!order||stamp(raw,order)!==row.stamp)throw stale();
   const next=JSON.stringify({...JSON.parse(raw),file:plan.to});
   store.setKv(key,next);
   result.push({...row,stamp:stamp(next,order)});
  }
  return result;
 });
 store.save();
 pending.delete(store);
 const token=randomUUID();
 if(!plan.undo)pending.set(store,{...plan,token,undo:true,from:plan.to,to:plan.from,rows:reverse});
 return {name:basename(plan.to),count:rows.length,undoToken:plan.undo?null:token};
}
