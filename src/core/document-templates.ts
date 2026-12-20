import {officeFlows} from './office-workflows';
import {assertBoardWritable,getProject} from './projects';
import type {Store} from './store';

export const documentTemplates:{name:string;roles:string[];workflow?:string}[]=[
  {name:'合同',roles:['签约主体与范围','双方义务','付款条件','例外及免责','终止和违约风险']},
  {name:'报价',roles:['供应商与批次','数量与单价','币种及税费','有效期限','交付和付款']},
  {name:'会议纪要',roles:['已决事项','分歧','负责人','截止日期','后续行动']},
  {name:'项目周报',roles:['进展','依赖','预算变动','延误风险','需决策事项']},
  ...officeFlows.map(({name,roles})=>({name,roles}))
];
export type TemplateChange={name:string;roles:string[]|null;workflow?:string};
export function projectTemplates(store:Store,id:number,change?:TemplateChange) {
  if (!Number.isSafeInteger(id) || id<=0 || !getProject(store,id)) throw Error('项目不存在');
  const key='document.templates.'+id;
  const entries:typeof documentTemplates=JSON.parse(store.getKv(key)??'[]');
  if(change!==undefined){
    if(getProject(store,id)?.status!=='active') throw Error('项目只读');
    assertBoardWritable(store,id);
    const {name,roles}=change;
    if(typeof name!=='string' || !name.trim() || name!==name.trim() || name.length>32 ||
      documentTemplates.some(t=>t.name===name)) throw Error('请使用不同于内置模板的名称');
    const index=entries.findIndex(t=>t.name===name);
    if(roles===null) {
      if(index>=0) entries.splice(index,1);
    } else {
      if(index>=0) throw Error('名称已存在，请使用新名称');
      if(entries.length>=30 || !Array.isArray(roles) || !roles.length || roles.length>12 ||
        roles.some(r=>typeof r!=='string'||!r.trim()) || roles.join('、').length>260) throw Error('最多保存 30 个模板，每个模板含 1 至 12 项');
      const {workflow}=change;
      if(workflow!==undefined && workflow!=='' && !officeFlows.some(f=>f.name===workflow))
        throw Error('请选择有效的业务流程');
      entries.push({name,roles,...(workflow!==undefined && {workflow})});
    }
    store.setKv(key,JSON.stringify(entries));store.save();
  }
  return entries;
}
