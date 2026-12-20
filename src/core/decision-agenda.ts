import fs from 'node:fs';
import {relative,isAbsolute,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {caseStatus,caseTitle,decisionAdvice,needsDecision,type OrderDecision} from './order-decision';
import {comparisonState,goalText,goalGap,chosen} from './board-comparison';
import {currentContext,type LoadedBoard} from './comparison-service';
import {listProjects,sanitizeItemMeta,type BoardItem} from './projects';
import type {Store} from './store';
import {ymd} from './calendar';
import {partialHash} from './scanner';
import {fulfillmentReader} from './shipping-simulation';

export type DecisionEntry={
 projectId:number;id:string;project:string;kind:'order'|'comparison';
 title:string;why:string;state:string;owner:string;due:string;
};
export function sourceVersion(f:{root_id:number;path:string;size:number;mtime:number;hash_partial:string|null}){
 return createHash('sha256').update(JSON.stringify([f.root_id,f.path,f.size,f.mtime,f.hash_partial])).digest('hex');
}
type SourceRow={root_id:number;path:string;size:number;mtime:number;hash_partial:string|null;text_status:string};
export function orderIssueReader(store:Store){
 const id=Number(store.getKv('sales:ocr:root:v1'));
 const root=id&&store.listRoots().find(r=>r.id===id&&r.contentMode==='ocr'&&r.online);
 const checked=new Map<number,SourceRow|null>();
 return (value:OrderDecision)=>{
  for(const s of value.facts.sources){
   if(!s.fileId)continue; // Imported snapshots deliberately hold no file path.
   if(!root)return '原件目录已断开';
   if(!checked.has(s.fileId)){
    const row=store.get<SourceRow>('SELECT root_id,path,size,mtime,hash_partial,text_status FROM files WHERE id=? AND root_id=?',[s.fileId,id]);
    let usable=false;
    if(row?.text_status==='ok')try{
     const stat=fs.lstatSync(row.path);
     usable=stat.isFile()&&stat.size===row.size&&Math.round(stat.mtimeMs)===row.mtime;
    }catch{/* Missing or offline. */}
    checked.set(s.fileId,usable?row!:null);
   }
   const f=checked.get(s.fileId);
   if(!f||sourceVersion(f)!==s.version)return '原件已变更或无法读取';
  }
  return '';
 };
}
export function linkedIssues(store:Store,items:BoardItem[]){
 const linked=items.filter(i=>i.meta?.orderDecision?.facts.sources.some(s=>s.fileId));
 const issues:Record<string,string>={};
 if(linked.length){
  const inspect=orderIssueReader(store);
  for(const i of linked){
   const issue=inspect(i.meta!.orderDecision!);
   if(issue)issues[i.id]=issue;
  }
 }
 return issues;
}
export async function verifyLinkedOrder(store:Store,value:OrderDecision,read:(id:number)=>string){
 if(!value.facts.sources.some(s=>s.fileId))return;
 const issue=orderIssueReader(store)(value);
 if(issue)throw Error(issue+'，请更新依据再决定');
 const root=store.listRoots().find(r=>r.id===Number(store.getKv('sales:ocr:root:v1')));
 for(const s of value.facts.sources){
  if(!s.fileId)continue;
  const file=store.getFile(s.fileId);
  if(!file||!root||root.id!==file.rootId||!file.hashPartial)throw Error('无法核对原件，请先重新索引');
  const rel=relative(await fs.promises.realpath(root.path),await fs.promises.realpath(file.path));
  if(!rel||rel.split(sep)[0]==='..'||isAbsolute(rel))throw Error('原件不在关联目录内');
  if(await partialHash(file.path,file.size)!==file.hashPartial||!s.line||read(s.fileId).slice(0,20000).split(/\r?\n/)[s.line-1]!==s.quote)
   throw Error('原件或原文已改变，请更新依据再决定');
 }
 if(orderIssueReader(store)(value))throw Error('核对期间原件已变化，请刷新');
}

// Read only active, standard projects with a decision. No customer contacts,
// excerpts, document paths or full board snapshots are returned to the home page.
export function decisionAgenda(store:Store,load:(id:number)=>LoadedBoard,today=ymd(),sales:()=>readonly unknown[]=()=>[]):DecisionEntry[]{
 const rows=store.all<{project_id:number;id:string;meta_json:string}>(
  "SELECT project_id,id,meta_json FROM project_items WHERE type='note' AND (meta_json LIKE '%\"orderDecision\"%' OR meta_json LIKE '%\"comparison\"%')");
 if(!rows.length)return [];
 const active=new Map(listProjects(store,{archived:false}).filter(p=>p.boardSkin==='standard'&&p.status==='active'&&p.decisionClosedAt===undefined).map(p=>[p.id,p]));
 const states=new Map<number,ReturnType<typeof currentContext>>();
 const issue=orderIssueReader(store);
 const fulfillment=fulfillmentReader(sales,today);
 const entries:DecisionEntry[]=[];
 for(const row of rows){
  const p=active.get(row.project_id);
  if(!p)continue;
  let meta;
  try{meta=sanitizeItemMeta(JSON.parse(row.meta_json))}catch{continue}
  const ref={projectId:p.id,project:p.name,id:row.id};
  const o=meta?.orderDecision,c=meta?.comparison;
  if(o){
   const stale=issue(o),problem=stale||fulfillment(o);
   if(!problem&&!needsDecision(o))continue;
   const title=problem?[o.facts.order,o.facts.model,o.facts.label+(stale?'原件有变化':'履约核对')].filter(Boolean).join(' · '):caseTitle(o.facts);
   entries.push({...ref,kind:'order',title,why:problem||o.choice?.reason||decisionAdvice(o.facts).action,
    due:o.due,state:problem?'待复查':caseStatus(o),owner:o.owner});
  }else if(c){
   if(!states.has(p.id))states.set(p.id,currentContext(load(p.id)));
   const state=comparisonState(c,states.get(p.id)!,today);
   if(state==='已达标'||state==='已跟进')continue;
   const why=state==='待复查'?'方案或关键依据有变化，重新核对后再使用':state==='未达标'?
    [goalGap(c.goal,c.result!.value),c.result!.note||'记录跟进结果或重新评估'].filter(Boolean).join(' · '):
    state==='待补依据'?'补充独立依据后再做决定':c.verdict?'已选 '+chosen(c)+' · '+goalText(c.goal):c.condition||'比较收益和代价';
   entries.push({...ref,kind:'comparison',title:c.question,why,state,due:c.due,owner:c.owner});
  }
 }
 return entries;
}
