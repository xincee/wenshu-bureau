import {ensureProcurementSchema} from '../../src/core/procurement';
import {ensureExpensesSchema} from '../../src/core/expenses';
import {ensureCommitmentsSchema} from '../../src/core/commitments';
import {ensureHrSchema} from '../../src/core/hr';
import {ensureMindmapSchema,listMindmaps} from '../../src/core/mindmap';
import {Api} from '../../src/main/api';
import {ContentIndex} from '../../src/core/content';
export {sanitizeItemMeta,sanitizeEdgeMeta} from '../../src/core/projects';
let ext:any;
export function call(api:any,name:string,args:any[]){
 if(!ext||ext.store!==api.store){
  ensureHrSchema(api.store);ensureCommitmentsSchema(api.store);
  ensureExpensesSchema(api.store);ensureProcurementSchema(api.store);
  ensureMindmapSchema(api.store);
  ext=new Api(api.store,api.paths,api.emit,api.reopen,null);
 }
 ext.hooks=api.hooks;
 if(name==='restoreBackupFile'){
  const file=args[0];
  if(!api.listAutoBackups().some((b:any)=>b.path===file&&b.name.endsWith('.sukubak')))throw Error('请从当前快照列表选择');
  return api.importBackup(file);
 }
 if(name==='retryFailedContent'){
  const root=args[0];
  if(root!==undefined&&(!Number.isSafeInteger(root)||root<1))throw Error('文件夹编号无效');
  const filter="text_status = 'error'"+(root?' AND root_id = ?':'');
  const params=root?[root]:[];
  const count=api.store.get('SELECT count(*) AS n FROM files WHERE '+filter,params).n;
  if(count){api.store.run('UPDATE files SET text_status = NULL WHERE '+filter,params);api.pauseContent(false)}
  return count;
 }
 Object.defineProperty(ext,'contentPaused',{configurable:true,get:()=>api.contentPaused});
 ext.contentRunning=api.contentRunning;
 ext.kickContent=api.kickContent.bind(api);
 ext.afterScan=api.afterScan.bind(api);
 ext.aiRuns=api.aiRuns;
 ext.watchers=api.watchers;
 ext.busyRoots=api.busyRoots;
 // Sales in the packaged desktop use the multi-line ledger, not the older
 // source tree's single-line record format.
 ext.tradeList=api.tradeList.bind(api);
 ext.content=api.content;
 if(api.content&&!api.content.textRevisions)api.content.textRevisions=ContentIndex.prototype.textRevisions;
 if(name==='getState'||name==='dashboard'){
   const base=api[name]();
   return {...base,ops:ext.opsSummary(),mindmaps:listMindmaps(api.store)};
 }
 return ext[name](...args);
}

// Keep raw messages in the current database, outside exports and AI prompts.
export function inbox(store:any,action='read',id='',body=''){
 const key='sales:intake:v1';
 const rows=JSON.parse(store.getKv(key)||'[]');
 if(action==='read')return rows;
 if(!/^[a-f0-9-]{36}$/i.test(id)||!['save','remove'].includes(action))throw Error('草稿操作无效');
 const next=rows.filter((r:any)=>r.id!==id);
 if(action==='save'){
  if(typeof body!=='string'||!body.trim()||body.length>20000||next.length>=500)throw Error('请核对草稿内容或清理待办');
  next.unshift({id,body,at:Date.now()});
 }
 store.setKv(key,JSON.stringify(next));store.save();return next;
}

import {summarizeDocument} from '../../src/core/order-summary';
export function orderSources(api:any,selected?:number){
 const db=api.store,key='sales:ocr:root:v1';
 const roots=db.listRoots().filter((r:any)=>r.contentMode==='ocr');
 if(selected!==undefined){
  if(selected!==0&&!roots.some((r:any)=>r.id===selected))throw Error('请先在文件夹设置中启用本地 OCR');
  db.setKv(key,String(selected));db.save();
 }
 const root=roots.find((r:any)=>r.id===Number(db.getKv(key)));
 const state={roots,root,docs:[] as any[],total:0,pending:0};
 if(!root?.online)return state;
 const files=db.all("SELECT id,name,path,size,hash_partial,root_id,mtime,text_status FROM files WHERE root_id=? AND lower(ext) IN ('jpg','jpeg','png','webp','bmp','pdf','docx','pptx','md','html','htm','xml','txt') ORDER BY mtime DESC,id DESC",[root.id]);
 state.total=files.length;
 for(const f of files.slice(0,250)){
  if(!f.text_status){state.pending++;continue}
  const text=f.text_status==='ok'?api.getFileText(f.id).text:'';
  const {text:_,...details}=summarizeDocument(text.slice(0,20001));
  state.docs.push({id:f.id,name:f.name,version:sourceVersion(f),status:f.text_status,...details});
 }
 return state;
}
export {learn,recall} from './columns';
export {recordImport,undoImport} from './undo';
export {trace,traceWriter,fileHash} from './trace';
export {extractOrders,archiveOrders} from './intakeFiles';
export {submitBatch as batchOrders} from './commit-batch';


import {sourceVersion} from '../../src/core/decision-agenda';
import {lstat,realpath} from 'node:fs/promises';
import {relative,isAbsolute,sep} from 'node:path';
export async function orderSourceText(api:any,id:number,version:string,partialHash:Function){
 const db=api.store;
 const read=()=>{
  const root=db.listRoots().find((r:any)=>r.id===Number(db.getKv('sales:ocr:root:v1')));
  if(!root?.online||root.contentMode!=='ocr'||!Number.isSafeInteger(id))throw Error('来源已断开');
  const f=db.all("SELECT * FROM files WHERE id=? AND root_id=? AND text_status='ok'",[id,root.id])[0];
  if(!f||sourceVersion(f)!==version)throw Error('索引已变化');
  return {root,f};
 };
 const {root,f}=read();
 const rel=relative(await realpath(root.path),await realpath(f.path));
 if(!rel||rel.split(sep)[0]==='..'||isAbsolute(rel))throw Error('文件不在关联目录内');
 const check=async()=>{
  const st=await lstat(f.path);
  if(!st.isFile()||st.size!==f.size||Math.round(st.mtimeMs)!==f.mtime)throw Error('原件已变化');
 };
 await check();
 if(f.hash_partial&&await partialHash(f.path,f.size)!==f.hash_partial)throw Error('原件已替换');
 await check();
 read();
 return api.getFileText(id).text;
}
