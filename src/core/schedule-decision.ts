import {assertBoardWritable,getProject,sha256Hex} from './projects';
import type {Store} from './store';

export type DecisionFile={id:number;card:string;revision:number;day?:number};
export type DecisionScope={issue:string;files:DecisionFile[]};
export type DecisionWrite={expected:string;choice:{file:number;reason:string}|null};
type RecordValue={version:string;versions?:string[];days?:(string|null)[];file:number;reason:string;at:number};

export function scheduleDecision(store:Store,id:number,scope:DecisionScope,
  current:(file:DecisionFile)=>boolean,write?:DecisionWrite) {
  if (!Number.isSafeInteger(id) || id<=0 || typeof scope?.issue!=='string' || !/^[a-f0-9]{64}$/.test(scope.issue) ||
    !Array.isArray(scope.files) || scope.files.length<2 || scope.files.length>100) throw Error('无效的复核范围');
  const project=getProject(store,id);
  if (!project) throw Error('项目不存在');
  const files=scope.files.map(f=>{
    if (!Number.isSafeInteger(f?.id) || f.id<=0 || typeof f.card!=='string' || !f.card || f.card.length>256 ||
        !Number.isSafeInteger(f.revision) || f.revision<=0) throw Error('无效的来源');
    if (f.day!==undefined && (!Number.isSafeInteger(f.day) || f.day< -354285 || f.day>2932896))
      throw Error('无效的排期日期');
    return {id:f.id,card:f.card,revision:f.revision,day:f.day};
  }).sort((a,b)=>a.id-b.id);
  if (new Set(files.map(f=>f.id)).size!==files.length || new Set(files.map(f=>f.card)).size!==files.length ||
      !files.every(current)) throw Error('来源已变化，请重新核对');
  const key='schedule.choice.'+id+'.'+sha256Hex(JSON.stringify([scope.issue,files.map(f=>[f.id,f.card])]));
  // Keep the previous version fingerprint stable for decisions saved before day tracking.
  const revisions=files.map(({id,card,revision})=>({id,card,revision}));
  const version=sha256Hex(JSON.stringify(revisions));
  const versions=revisions.map(f=>sha256Hex(JSON.stringify(f)));
  const days=files.map(f=>f.day===undefined ? null : sha256Hex(JSON.stringify([key,f.id,f.day])));
  const editable=project.status==='active' && project.decisionClosedAt===undefined;
  let raw=store.getKv(key) ?? '';
  if (write!==undefined) {
    if (!editable || write?.expected!==sha256Hex(raw)) throw Error('项目或决定已更新');
    assertBoardWritable(store,id);
    const choice=write.choice;
    if (choice===null) {
      store.run('DELETE FROM kv WHERE k = ?',[key]);
      raw='';
    } else {
      if (!files.some(f=>f.id===choice?.file) || typeof choice.reason!=='string' ||
          !choice.reason.trim() || choice.reason.length>300) throw Error('请选择来源并填写理由');
      raw=JSON.stringify({version,versions,days,file:choice.file,reason:choice.reason.trim(),at:Date.now()});
      store.setKv(key,raw);
    }
    store.save();
  }
  const record:RecordValue|null=raw ? JSON.parse(raw) : null;
  const dates:Record<number,'changed'|'same'|'unknown'>={};
  const changed:number[]=[];
  if (record) files.forEach((file,i)=>{
    const previous=record.days?.length===files.length ? record.days[i] : null;
    const status=days[i] && previous && /^[a-f0-9]{64}$/.test(previous)
      ? days[i]===previous ? 'same' : 'changed'
      : 'unknown';
    const updated=record.versions?.length===files.length && versions[i]!==record.versions[i];
    if (updated || status==='changed') {
      dates[file.id]=status;
      changed.push(file.id);
    }
  });
  const stale=!!record && (record.version!==version || changed.length>0);
  return {editable,token:sha256Hex(raw),record,stale,changed,dates};
}
