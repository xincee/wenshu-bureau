import {validLimit} from './budget-limit';
import {metricDifference} from './analysis-metrics';
import {assertBoardWritable,getProject,sha256Hex} from './projects';
import type {Store} from './store';

export type LineRules={global:string;project:string;items:Record<string,string>};
export type RuleUpdate={revision:string;rules:LineRules};
export function lineStatus(rules:LineRules,key:string,amount:string) {
  const limit=rules.items[key] || rules.project || rules.global;
  const origin=rules.items[key]?'单项例外':rules.project?'项目规则':'全局默认';
  if (!limit) return {label:'未设置',over:false};
  const diff=metricDifference(limit,amount,'元');
  const over=!!diff?.startsWith('+');
  return {label:origin+' '+limit+' 元 · '+(over?'超出 '+diff!.slice(1):diff?'上限内':'已达上限'),over};
}
function validate(r:LineRules) {
  if (!r || ![r.global,r.project].every(v=>v==='' || validLimit(v)) ||
      !r.items || typeof r.items!=='object' || Array.isArray(r.items) ||
      Object.keys(r.items).length>2000 ||
      !Object.entries(r.items).every(([k,v])=>/^[a-f0-9]{64}$/.test(k) && validLimit(v)))
    throw Error('明细规则无效');
  return {global:r.global,project:r.project,items:r.items};
}
export function lineRules(store:Store,id:number,write?:RuleUpdate) {
  const project=Number.isSafeInteger(id) && id>0 && getProject(store,id);
  if (!project) throw Error('项目不存在');
  const editable=project.status==='active' && project.decisionClosedAt===undefined;
  const key='ledger.rules.'+id;
  const globalKey='ledger.rules.default';
  const local=JSON.parse(store.getKv(key)??'{"project":"","items":{}}');
  let rules=validate({...local,global:store.getKv(globalKey)??''});
  const revision=()=>sha256Hex(JSON.stringify(rules));
  if (write!==undefined) {
    if (!editable) throw Error('项目只读');
    assertBoardWritable(store,id);
    if (write.revision!==revision()) throw Error('规则已更改，请重新打开报告');
    rules=validate(write.rules);
    store.transaction(()=>{
      store.setKv(globalKey,rules.global);
      store.setKv(key,JSON.stringify({project:rules.project,items:rules.items}));
    });
    store.save();
  }
  return {rules,editable,revision:revision()};
}
