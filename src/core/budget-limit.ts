import {assertBoardWritable,getProject,sha256Hex} from './projects';
import type {Store} from './store';
import {metricGroup,metricDifference,type MetricChange} from './analysis-metrics';

export function validLimit(value:string) {
  return typeof value==='string' && value.length<=24 && /^\d+(?:\.\d+)?$/.test(value);
}

export type BudgetPlan={subject:string;unit:string;amount:string};
export function planLimitScope(card:string,plan:BudgetPlan) {
  return limitScope(card,{budget:plan,group:metricGroup('预算',plan.unit,plan.subject)});
}

export function planBudgetStatus(plan:BudgetPlan,limit:string) {
  if (!validLimit(limit) || !validLimit(plan.amount)) return;
  const diff=metricDifference(limit,plan.amount,plan.unit);
  const over=!!diff?.startsWith('+');
  return {over,label:over?'预算超出上限':diff?'预算在上限内':'预算已达上限',excess:over?diff!.slice(1):''};
}

export function limitScope(card:string,change:Pick<MetricChange,'budget'|'group'>) {
  if (!card || !change.budget) return;
  return sha256Hex(JSON.stringify([card,change.budget.subject,change.group]));
}

import {validDeadline,scheduleIdentity} from './date-change';

export function deadlineScope(card:string,quote:string) {
  const identity=scheduleIdentity(quote);
  if (card && identity) return sha256Hex(JSON.stringify([card,...identity]));
}

export function deadlineLimit(store:Store,id:number,scope:string,write?:{limit:string|null}) {
  return projectLimit(store,id,scope,write,'deadline',validDeadline);
}
export function budgetLimit(store:Store,id:number,scope:string,write?:{limit:string|null}) {
  return projectLimit(store,id,scope,write,'budget',validLimit);
}

function projectLimit(store:Store,id:number,scope:string,write:{limit:string|null}|undefined,kind:'budget'|'deadline',validate:(v:string)=>boolean) {
  if (!Number.isSafeInteger(id) || id<=0 || typeof scope!=='string' || !/^[a-f0-9]{64}$/.test(scope))
    throw Error('提醒范围无效');
  const project=getProject(store,id);
  if (!project) throw Error('项目不存在');
  const key=kind+'.limit.'+id+'.'+scope;
  const editable=project.status==='active' && project.decisionClosedAt===undefined;
  if (write!==undefined) {
    if (!editable) throw Error('项目只读');
    assertBoardWritable(store,id);
    if (write.limit===null) store.run('DELETE FROM kv WHERE k = ?',[key]);
    else if (validate(write.limit)) store.setKv(key,write.limit);
    else throw Error(kind==='budget'?'请输入非负十进制金额':'最晚日期无效');
    store.save();
  }
  const value=store.getKv(key);
  return {limit:value && validate(value) ? value : null,editable};
}

export function budgetStatus(change:MetricChange,limit:string) {
  if (!change.budget || !validLimit(limit)) return;
  const {unit}=change.budget;
  const previous=metricDifference(limit,parseAmount(change.before),unit);
  const current=metricDifference(limit,parseAmount(change.after),unit);
  const wasOver=previous?.startsWith('+');
  const over=!!current?.startsWith('+');
  const label=over ? (wasOver ? '仍超出上限' : '本次超出上限') :
    wasOver ? '已回到上限内' : current ? '上限内' : '已达上限';
  return {label,over,excess:over ? current!.slice(1) : ''};
}

function parseAmount(text:string) {
  return text.match(/^\d+(?:\.\d+)?/)![0];
}
