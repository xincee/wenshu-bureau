import {newMonth,validateMonth,validMonth,type SavedMonth} from './attendance';
import {assertBoardWritable,getProject} from './projects';
import type {Store} from './store';

export function attendanceMonth(store:Store,id:number|null,month:string,write?:SavedMonth):SavedMonth{
  if((id!==null&&(!Number.isSafeInteger(id)||id<=0))||!validMonth(month)) throw Error('项目或月份无效');
  if(id!==null){
    const project=getProject(store,id);
    if(!project || project.status!=='active' || project.decisionClosedAt!==undefined) throw Error('项目不可编辑');
  }
  const prefix=id===null?'attendance.workbench.':'attendance.'+id+'.';
  const raw=store.getKv(prefix+month);
  const current:SavedMonth|undefined=raw?JSON.parse(raw):undefined;
  if(write!==undefined){
    if(id!==null)assertBoardWritable(store,id);
    if(write?.revision!==(current?.revision??0)) throw Error('记录已有更新，请重新打开后核对');
    validateMonth(write.data);
    if(write.data.month!==month) throw Error('月份不一致');
    const next={revision:write.revision+1,data:write.data};
    store.setKv(prefix+month,JSON.stringify(next));store.save();
    return next;
  }
  if(current){validateMonth(current.data);return current;}
  const prior=new Date(month+'-01');
  prior.setUTCMonth(prior.getUTCMonth()-1);
  const previous=store.getKv(prefix+prior.toISOString().slice(0,7));
  return {revision:0,data:newMonth(month,previous?JSON.parse(previous).data:undefined)};
}
