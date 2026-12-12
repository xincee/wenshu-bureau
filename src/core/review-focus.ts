import type {Store} from './store';
import {getProject,assertBoardWritable} from './projects';
import type {ReviewFocus} from './schedule-priority';

function valid(value:unknown):value is ReviewFocus {
  return value==='balanced' || value==='budget' || value==='schedule';
}
export function projectReviewFocus(store:Store,id:number,write?:ReviewFocus) {
  const project=Number.isSafeInteger(id) && id>0 && getProject(store,id);
  if (!project) throw Error('项目不存在');
  const editable=project.status==='active' && project.decisionClosedAt===undefined;
  const key='review.focus.'+id;
  if (write!==undefined) {
    if (!valid(write)) throw Error('无效的复核偏好');
    if (!editable) throw Error('项目只读');
    assertBoardWritable(store,id);
    if (write==='balanced') store.run('DELETE FROM kv WHERE k = ?',[key]);
    else store.setKv(key,write);
    store.save();
  }
  const value=store.getKv(key);
  const focus:ReviewFocus=valid(value)?value:'balanced';
  return {focus,editable};
}
