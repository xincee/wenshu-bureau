import fs from 'node:fs';
import {getProject,MAX_ITEMS,newItemId,sha256Hex,type Board,type BoardItem,type BoardEdge} from './projects';
import {placeDecision} from './decision-layout';
import {updateComparison,type CompareContext,type CompareRequest} from './board-comparison';
import type {Store} from './store';

export type LoadedBoard=Board&{fileState:Record<number,string>;textInfo:Record<number,{revision?:number}>};
export type ComparisonChange={item:BoardItem;links:BoardEdge[]};

export function currentContext(board:LoadedBoard):CompareContext{
 const state={...board.fileState};
 for(const f of board.files){
  if(state[f.id]!=='ok')continue;
  try{
   const st=fs.statSync(f.path);
   if(!st.isFile()||st.size!==f.size||Math.round(st.mtimeMs)!==f.mtime)state[f.id]='changed';
  }catch{state[f.id]='missing'}
 }
 return {items:board.items,files:new Map(board.files.map(f=>[f.id,f])),kb:new Map(board.kb.map(k=>[k.id,k])),
  state,textInfo:board.textInfo};
}

// Narrow write. A stale modal cannot overwrite a newer decision or unrelated
// board edits. Links created here have a private prefix. Keep hand-drawn links.
export function saveComparison(store:Store,board:LoadedBoard,request:CompareRequest):ComparisonChange{
 const {projectId,id,expected,action}=request;
 if(!Number.isSafeInteger(projectId)||board.projectId!==projectId||typeof id!=='string'||typeof expected!=='string'||!action)
  throw Error('请重新打开看板');
 const p=getProject(store,projectId);
 if(!p||p.status!=='active'||p.boardSkin!=='standard'||p.decisionClosedAt!==undefined)throw Error('看板已关闭或只读');
 const existing=board.items.find(i=>i.id===id);
 const before=existing?.meta?.comparison;
 if(id?(!before||existing?.type!=='note'||existing.meta?.locked||sha256Hex(JSON.stringify(before))!==expected):!!expected)
  throw Error('决定已变化、移除或锁定，请重新打开');
 if(!id&&board.items.length>=MAX_ITEMS)throw Error('画布已满');
 const now=Date.now();
 const comparison=updateComparison(before,action,currentContext(board),now);
 const cardId=id||newItemId('bc');
 const items=board.items;
 const item:BoardItem=existing?{...existing,meta:{...existing.meta,comparison}}:{
  id:cardId,type:'note',...placeDecision(items,new Set([...comparison.options.map(o=>o.id),comparison.basis?.id||'']),348,254),
  w:348,h:254,z:1+Math.max(0,...items.map(i=>i.z)),color:'blue',
  text:'方案对比',fileId:null,fileName:'',filePath:'',kbId:null,meta:{comparison},
 };
 const links:BoardEdge[]=[];
 for(const r of [...comparison.options,...(comparison.basis?[comparison.basis]:[])]){
  const label=r===comparison.basis?'关键依据':'备选方案';
  const old=board.edges.find(e=>e.from===r.id&&e.to===cardId&&e.id.startsWith('bce_'));
  links.push(old?{...old,label}:{id:newItemId('bce_'),from:r.id,to:cardId,label,arrow:'end',color:label==='关键依据'?'blue':'',kind:'normal',meta:null});
 }
 if(board.edges.filter(e=>e.to!==cardId||!e.id.startsWith('bce_')).length+links.length>10000)throw Error('连线过多，请先整理看板');
 store.transaction(()=>{
  if(existing){
   const row=store.get<{meta_json:string}>('SELECT meta_json FROM project_items WHERE project_id=? AND id=?',[projectId,id]);
   const meta={...JSON.parse(row!.meta_json),comparison};
   store.db.run('UPDATE project_items SET meta_json=?,updated_at=? WHERE project_id=? AND id=?',[JSON.stringify(meta),now,projectId,id]);
  }else{
   store.db.run("INSERT INTO project_items (id,project_id,type,x,y,w,h,z,color,text,meta_json,created_at,updated_at) VALUES (?,?,'note',?,?,?,?,?,?,?,?,?,?)",
    [cardId,projectId,item.x,item.y,item.w,item.h,item.z,item.color,item.text,JSON.stringify(item.meta),now,now]);
  }
  for(const edge of board.edges){
   if(edge.to===cardId&&edge.id.startsWith('bce_'))store.db.run('DELETE FROM project_edges WHERE project_id=? AND id=?',[projectId,edge.id]);
  }
  for(const e of links)store.db.run('INSERT INTO project_edges (id,project_id,from_id,to_id,label,arrow,color,kind,meta_json) VALUES (?,?,?,?,?,?,?,?,?)',
   [e.id,projectId,e.from,e.to,e.label,e.arrow,e.color,e.kind||'normal',e.meta?JSON.stringify(e.meta):'']);
  store.db.run('UPDATE projects SET updated_at=? WHERE id=?',[now,projectId]);
 });
 store.touch();store.save();
 return {item,links};
}
