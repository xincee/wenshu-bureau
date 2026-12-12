import {sourceImpacts} from './lattice-impact';
import {addCheckTasks,lenses,checkTasks,readSnapshot,usableMaterial,type Preview,type Report,type Run} from './lattice';
import {computeSourceHash,sha256Hex,type Board} from './projects';

export function revisionSelection(report:Report){
  const ids=report.sources.flatMap(s=>s.layer==='选中' && s.card?[s.card]:[]);
  if(!ids.length || report.chunkNotice || report.models.some(m=>m.source || (report.mode!=='ordinary' && !lenses.some(l=>l.id===m.id && l.version===m.version))) ||
    report.sources.some(s=>s.sensitive || s.truncated || s.position?.incomplete || s.focusAt || s.compareAt ||
      (s.layer!=='问题' && (!s.card || !['选中','关联'].includes(s.layer))))) return;
  return {ids,question:report.sources.find(s=>s.layer==='问题')?.text??''};
}

// Never inherit a one-time sensitive confirmation or include newly suggested neighbours.
export function revisionRun(report:Report,pre:Preview):Run|undefined{
  const selection=revisionSelection(report);
  if(!selection || !pre.ready || !(pre.local || pre.authorized)) return;
  const include:string[]=[];
  for(const old of report.sources){
    const candidates=pre.materials.filter(m=>m.card===old.card && m.layer===old.layer);
    const m=candidates[0];
    if(candidates.length!==1 || m.sensitive || m.truncated || m.position?.incomplete ||
      m.entry || m.fileVersion?.id!==old.fileVersion?.id || !usableMaterial(m) ||
      (m.fileScope && m.fileScope!=='indexed') || (m.layer==='问题' && m.text!==old.text)) return;
    include.push(m.id);
  }
  if(new Set(include).size!==include.length) return;
  return {...selection,include,mode:report.mode??'grid',indexed:report.indexed,hash:pre.hash,grant:false,confirmed:[],modelIds:[]};
}

export function revisionQueue(board:Pick<Board,'items'|'files'|'kb'>,stale:Map<string,boolean>,info:Record<number,{revision?:number}>){
  const seen=new Set(board.items.filter(i=>!stale.get(i.id) || i.meta?.findingReviews?.entries.some(e=>e.action!=='驳回')).map(i=>i.meta?.revisionOf));
  return board.items.flatMap(item=>{
    const meta=item.meta;
    if(!stale.get(item.id)||seen.has(item.id)||!meta?.findingReviews?.entries.some(e=>e.action!=='驳回')) return [];
    const report=readSnapshot(meta.latticeSnapshot??'');
    const selection=report && revisionSelection(report);
    if(!report) return [];
    const impacts=sourceImpacts(report,board,[],info);
    const affected=new Set(impacts.flatMap(impact=>impact.rows.map(row=>row.index)));
    const approved=meta.findingReviews.entries.filter(e=>e.action!=='驳回' && affected.has(e.index));
    if(!approved.length) return [];
    const sourceHash=computeSourceHash(board,meta.sourceItemIds??[]);
    const versions=report.sources.map(s=>s.fileVersion && info[s.fileVersion.id]?.revision);
    const key=sha256Hex(JSON.stringify([item.id,sourceHash,versions]));
    const tasks=checkTasks({items:board.items,edges:[]},item.id,report)
      .filter(t=>t.findings.some(r=>approved.some(e=>report.rows[e.index]===r)));
    return [{id:item.id,selection,report,key,tasks}];
  });
}

type Snapshot=Pick<Board,'items'|'edges'>;
export function refreshRevisionTasks(board:Snapshot,job:ReturnType<typeof revisionQueue>[number],newId:()=>string){
  const ids=new Set(job.tasks.map(t=>t.id));
  const create=job.tasks.filter(t=>t.status==='待创建').map(t=>t.id);
  const next=create.length?addCheckTasks(board,job.id,create,newId):board;
  let changed=false;
  const items=next.items.map(item=>{
    if(!ids.has(item.id)||item.meta?.taskSource!==job.id||item.meta.checkedVersion===job.key) return item;
    changed=true;
    return {...item,meta:{...item.meta,taskDone:false,checkedVersion:job.key}};
  });
  return changed?{items,edges:next.edges}:board;
}
