import {createProject,getBoard,getProject,MAX_ITEMS,newItemId,placeCards,sha256Hex,type BoardItem} from './projects';
import {caseEvidence,cleanFacts,evidenceKey,orderCaseKey,startCase,recordChoice,reviseCase,type OrderChoice,type OrderFacts,type OrderDecision} from './order-decision';
import {summarizeDocument} from './order-summary';
import {sourceVersion,verifyLinkedOrder} from './decision-agenda';
import type {Store} from './store';
import {placeDecision} from './decision-layout';

export type OrderPost={projectId:number;name:string;facts:OrderFacts;owner:string;due:string};
export type OrderPreview={token:string;mode:'new'|'same'|'revise';project:string;card:string;previous?:OrderDecision};

function inspect(store:Store,input:OrderPost){
 const facts=cleanFacts(input?.facts);
 if(!facts||!Number.isSafeInteger(input.projectId)||input.projectId<0||typeof input.owner!=='string'||
  typeof input.name!=='string'||!input.projectId&&(!input.name.trim()||input.name.trim().length>80))throw Error('请检查项目和单据依据');
 const project=input.projectId?getProject(store,input.projectId):undefined;
 if(input.projectId&&(!project||project.status!=='active'||project.boardSkin!=='standard'||project.decisionClosedAt!==undefined))
  throw Error('请选择使用中的标准看板');
 const board=project?getBoard(store,project.id):undefined;
 const matches=board?.items.filter(i=>i.meta?.orderDecision&&orderCaseKey(i.meta.orderDecision.facts)===orderCaseKey(facts))||[];
 if(matches.length>1)throw Error('此看板有多张同类决策卡，请先核对归属');
 const existing=matches[0],previous=existing?.meta?.orderDecision;
 const mode=previous?evidenceKey(previous.facts)===evidenceKey(facts)?'same':'revise':'new';
 if(!previous&&(board?.items.length||0)>=MAX_ITEMS)throw Error('画布已满');
 if(mode==='revise'&&existing.meta?.locked)throw Error('决策卡已锁定，请先在看板中解锁');
 const name=project?.name||input.name.trim();
 const token=sha256Hex(JSON.stringify([input.projectId,name,existing?.id,previous,facts,input.owner,input.due]));
 const preview:OrderPreview={mode,token,project:name,card:existing?.id||'',previous};
 return {preview,board,existing,project,facts};
}
export function previewOrderCard(store:Store,input:OrderPost){return inspect(store,input).preview}
export function postOrderCard(store:Store,input:OrderPost,token:string){
 const {preview,board,existing,project,facts}=inspect(store,input);
 if(!token||preview.token!==token)throw Error('预览已变化，请重新核对');
 if(preview.mode==='same')return {id:existing.id,projectId:project!.id,mode:preview.mode};
 const now=Date.now();
 const decision=startCase(facts,input.owner,input.due,now,preview.previous);
 const text='单据决策 · '+facts.label+'不一致';
 const id=existing?.id||newItemId('od');
 const projectId=store.transaction(()=>{
  const p=project||createProject(store,preview.project);
  if(existing){
   // Preserve the user's placement, styling, links, and all unrelated metadata.
   const row=store.get<{meta_json:string}>('SELECT meta_json FROM project_items WHERE project_id=? AND id=?',[p.id,id]);
   store.db.run('UPDATE project_items SET meta_json=?,updated_at=? WHERE project_id=? AND id=?',
    [JSON.stringify({...JSON.parse(row!.meta_json),orderDecision:decision}),now,p.id,id]);
  }else{
   const items=board?.items||[];
   const original=new Set(facts.sources.map(s=>s.fileId).filter(Boolean));
   const refs=new Set(items.filter(i=>i.fileId&&original.has(i.fileId)).map(i=>i.id));
   const {x,y}=refs.size?placeDecision(items,refs,340,246):nextSpot(items);
   const z=1+Math.max(0,...items.map(i=>i.z));
   store.db.run("INSERT INTO project_items (id,project_id,type,x,y,w,h,z,color,text,meta_json,created_at,updated_at) VALUES (?,?,'note',?,?,340,246,?,'blue',?,?,?,?)",
    [id,p.id,x,y,z,text,JSON.stringify({orderDecision:decision}),now,now]);
  }
  const ids=new Set(facts.sources.map(s=>s.fileId).filter(Boolean));
  const links=board?.edges.filter(e=>e.to===id&&e.label==='单据依据')||[];
  for(const edge of links){
   const from=board?.items.find(i=>i.id===edge.from);
   if(from?.fileId&&!ids.has(from.fileId)&&edge.id.startsWith('ode_'))
    store.db.run('DELETE FROM project_edges WHERE project_id=? AND id=?',[p.id,edge.id]);
  }
  for(const from of board?.items||[]){
   if(from.type!=='file'||!from.fileId||!ids.has(from.fileId)||links.some(e=>e.from===from.id))continue;
   store.db.run("INSERT INTO project_edges (id,project_id,from_id,to_id,label,arrow,color,kind,meta_json) VALUES (?,?,?,?,'单据依据','end','blue','normal','')",
    [newItemId('ode_'),p.id,from.id,id]);
  }
  store.db.run('UPDATE projects SET updated_at=? WHERE id=?',[now,p.id]);
  return p.id;
 });
 store.touch();store.save();
 return {id,projectId,mode:preview.mode};
}

function nextSpot(items:BoardItem[]){
 const group=items.filter(i=>i.meta?.orderDecision);
 if(!group.length)return placeCards(items,1)[0];
 const x0=Math.min(...group.map(i=>i.x)),y0=Math.min(...group.map(i=>i.y));
 for(let k=0;k<=group.length+8;k++){
  const x=x0+(k%3)*376,y=y0+Math.floor(k/3)*282;
  if(items.every(i=>i.x+i.w+20<=x||x+360<=i.x||i.y+i.h+20<=y||y+266<=i.y))return {x,y};
 }
 return placeCards(items,1)[0];
}

// Explicit decisions must be durable before the editor reports success. Canvas edits use
// a debounce and may be undone independently, so only update the selected item's metadata.
function editable(store:Store,projectId:number,id:string,expected:string) {
 const project=getProject(store,projectId);
 if(!project||project.status!=='active'||project.boardSkin!=='standard'||project.decisionClosedAt!==undefined)
  throw Error('项目已关闭或只读，请重新打开');
 const card=getBoard(store,projectId).items.find(i=>i.id===id);
 const previous=card?.meta?.orderDecision;
 if(!previous||card?.type!=='note'||card.meta?.locked||sha256Hex(JSON.stringify(previous))!==expected)
  throw Error('卡片或依据已变化，请重新核对');
 return previous;
}
export function persistOrderChoice(store:Store,projectId:number,id:string,expected:string,choice:OrderChoice) {
 const previous=editable(store,projectId,id,expected);
 const now=Date.now();
 const current=recordChoice(previous,{...choice,at:now});
 return storeDecision(store,projectId,id,current,now);
}
function storeDecision(store:Store,projectId:number,id:string,current:OrderDecision,now:number){
 const row=store.get<{meta_json:string}>('SELECT meta_json FROM project_items WHERE project_id=? AND id=?',[projectId,id]);
 const updated={...JSON.parse(row!.meta_json),orderDecision:current};
 store.transaction(()=>{
  store.db.run('UPDATE project_items SET meta_json=?,updated_at=? WHERE project_id=? AND id=?',[JSON.stringify(updated),now,projectId,id]);
  store.db.run('UPDATE projects SET updated_at=? WHERE id=?',[now,projectId]);
 });
 store.touch();store.save();
 return current;
}
export type RevisionPreview={token:string;current:OrderDecision;agreement:boolean};
type LinkedFile={id:number;name:string;root_id:number;path:string;size:number;mtime:number;hash_partial:string|null;text_status:string};
// Only previously authorized source ids on this exact card are eligible. Obtain
// the latest indexed text on both preview and commit, no renderer-supplied facts.
export async function recheckOrderCard(store:Store,projectId:number,id:string,expected:string,
 read:(id:number)=>string,active:()=>boolean,confirm?:string):Promise<RevisionPreview>{
 const previous=editable(store,projectId,id,expected);
 const {facts}=previous;
 const rootId=Number(store.getKv('sales:ocr:root:v1'));
 const root=store.listRoots().find(r=>r.id===rootId&&r.contentMode==='ocr'&&r.online);
 if(!root)throw Error('请连接原件所在的关联目录');
 if(facts.ownership||['客户','币种'].includes(facts.label))throw Error('请先在单据核对中确认订单归属和币种');
 const documents=facts.sources.map(old=>{
  if(!old.fileId)throw Error('含临时导入资料，请重新添加后核对');
  const row=store.get<LinkedFile>('SELECT id,name,root_id,path,size,mtime,hash_partial,text_status FROM files WHERE id=? AND root_id=?',[old.fileId,root.id]);
  if(!row||row.text_status!=='ok')throw Error('原件缺失或正在更新，请重新扫描并等待识别完成');
  const raw=read(row.id),doc=summarizeDocument(raw);
  const map=new Map(doc.values.map(([k,v])=>[k,v]));
  const value=map.get(facts.label),model=map.get('型号')||'';
  if(!value||raw.length>20000||doc.type!=='订单'||doc.number.toUpperCase()!==facts.order.toUpperCase()||
    !doc.party||doc.party!==old.party||facts.model&&model.toUpperCase()!==facts.model.toUpperCase()||
    doc.check&&doc.check!=='金额相符')throw Error('原件中的单号、客户、型号、金额或单据类型有变化，请在工作台逐项核对');
  return {raw,row,value};
 });
 const field={label:facts.label,model:facts.model,warning:'',values:documents.map((d,index)=>({index,value:d.value,currency:''}))};
 const sources=documents.map(({row,raw},i)=>{
  const next=caseEvidence(raw,field,i,{name:row.name,version:sourceVersion(row),fileId:row.id});
  const old=facts.sources[i];
  if(next.uncertain||next.unit!==old.unit||next.currency!==old.currency)
    throw Error('原文有歧义，或币种和单位已变化。请返回工作台逐项核对');
  return next;
 });
 const next={...facts,sources};
 if(new Set(sources.map(s=>s.fileId)).size!==sources.length)throw Error('请先排除重复原件');
 if(evidenceKey(next)===evidenceKey(facts))throw Error('尚无新版索引，请重新扫描并等待识别完成');
 const now=Date.now(),current=reviseCase(previous,next,now);
 await verifyLinkedOrder(store,current,read);
 if(!active())throw Error('工作资料已切换，请重新打开');
 editable(store,projectId,id,expected);
 const token=sha256Hex(JSON.stringify([projectId,id,expected,next]));
 if(confirm!==undefined){
  if(!confirm||token!==confirm)throw Error('预览后资料再次变化，请重新核对');
  storeDecision(store,projectId,id,current,now);
 }
 return {token,current,agreement:current.choice?.kind==='一致'};
}
