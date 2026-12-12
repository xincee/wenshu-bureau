import {assertBoardWritable,getProject,sha256Hex} from './projects';
import type {Store} from './store';

export type DecisionFile={id:number;card:string;revision:number};
export type DecisionScope={issue:string;files:DecisionFile[]};
export type DecisionWrite={expected:string;choice:{file:number;reason:string}|null};
type RecordValue={version:string;versions?:string[];file:number;reason:string;at:number};

export function scheduleDecision(store:Store,id:number,scope:DecisionScope,
  current:(file:DecisionFile)=>boolean,write?:DecisionWrite) {
  if (!Number.isSafeInteger(id) || id<=0 || typeof scope?.issue!=='string' || !/^[a-f0-9]{64}$/.test(scope.issue) ||
    !Array.isArray(scope.files) || scope.files.length<2 || scope.files.length>100) throw Error('无效的复核范围');
  const project=getProject(store,id);
  if (!project) throw Error('项目不存在');
  const files=scope.files.map(f=>{
    if (!Number.isSafeInteger(f?.id) || f.id<=0 || typeof f.card!=='string' || !f.card || f.card.length>256 ||
        !Number.isSafeInteger(f.revision) || f.revision<=0) throw Error('无效的来源');
    return {id:f.id,card:f.card,revision:f.revision};
  }).sort((a,b)=>a.id-b.id);
  if (new Set(files.map(f=>f.id)).size!==files.length || new Set(files.map(f=>f.card)).size!==files.length ||
      !files.every(current)) throw Error('来源已变化，请重新核对');
  const key='schedule.choice.'+id+'.'+sha256Hex(JSON.stringify([scope.issue,files.map(f=>[f.id,f.card])]));
  const version=sha256Hex(JSON.stringify(files));
  const versions=files.map(f=>sha256Hex(JSON.stringify(f)));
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
      raw=JSON.stringify({version,versions,file:choice.file,reason:choice.reason.trim(),at:Date.now()});
      store.setKv(key,raw);
    }
    store.save();
  }
  const record:RecordValue|null=raw ? JSON.parse(raw) : null;
  const stale=!!record && record.version!==version;
  const changed=stale && record.versions?.length===files.length ?
    files.filter((_,i)=>versions[i]!==record.versions?.[i]).map(f=>f.id) : [];
  return {editable,token:sha256Hex(raw),record,stale,changed};
}
