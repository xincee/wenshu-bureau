import {snapshotScope,snapshotSentences} from './snapshot-search';
import type {Report} from './lattice';
import {verifyCitations} from './lattice-evidence';

export const officeFlows=[
  {name:'财务报销',roles:['报销单号与归属项目','票据与报销金额','重复报销线索','审批和付款状态'],actions:[
    ['核对发票与报销明细，排查重复申报','发票|票据|报销单'],
    ['核对已批金额与实际付款，确认差额','审批|实付|付款|金额']]},
  {name:'财务付款',roles:['合同编号与付款主体','应付及已付金额','付款前置条件','到期日与支付凭证'],actions:[
    ['核对验收记录、付款条件和到期日','验收|付款条件|到期'],
    ['核对应付、已付和未结余额','应付|实付|已付|余额']]},
  {name:'人事入职',roles:['入职日期与岗位','材料完整性','设备与账号开通','薪酬起算和成本归属'],actions:[
    ['核对到岗日期和入职材料','到岗|入职|岗位'],
    ['确认设备领取与权限开通','设备|权限|账号'],
    ['财务复核起薪日期与成本归属','起薪|薪酬|成本']]},
  {name:'人事转正',roles:['试用期起止','转正申请与审批记录','生效日期','薪酬变更依据'],actions:[
    ['核对试用期截止日与转正审批记录','试用期|转正|审批'],
    ['财务核对调薪依据和生效月份','调薪|薪酬|生效']]},
  {name:'离职交接',roles:['最后工作日','工作交接与资产归还','账号与权限收回','报销借款及工资结算'],actions:[
    ['核对最后工作日与交接记录','交接|工作日|离职'],
    ['确认设备归还与权限回收','设备|权限|账号|资产'],
    ['财务核清报销、借款与工资结算','报销|借款|工资|结算']]},
  {name:'薪酬对账',roles:['工资所属期间','出勤与变更依据','应发及扣减项目','实发金额与支付记录'],actions:[
    ['人事核对考勤、入离职与调薪生效日','考勤|出勤|调薪|入职|离职'],
    ['财务复核应发、扣减、实发与支付凭证','应发|扣减|实发|凭证']]}
];

// Older project templates have no workflow field. Infer only for those records.
export function templateWorkflow(roles:string[], workflow?:string){
  return workflow ?? officeFlows.find(f=>f.roles.join('、')===roles.join('、'))?.name ?? '';
}
export function officeQuestion(roles:string, workflow?:string){
  const flow=officeFlows.find(f=>workflow===undefined ? f.roles.join('、')===roles : f.name===workflow);
  return (flow?'【'+flow.name+'】':'')+'逐项检查'+roles+'。每项附原文依据，未找到的事项列入未决问题。'+
    (flow?'区分计划、审批与实际完成。使用人员代号，不输出姓名、证件和银行账号。':'');
}

export function officeChecks(report:Report,balances=reconcileOffice(report)){
  const flow=officeFlows.find(f=>report.question.startsWith('【'+f.name+'】'));
  const actions=(flow?.actions??[]).map(([text,pattern])=>{
    const re=new RegExp(pattern);
    const matches=report.rows.flatMap((row,index)=>{
      const citation=row.citations.find(c=>re.test(c.quote)&&verifyCitations(c.ref,c.quote,report.sources).citations.length);
      return citation?[{index,citation}]:[];
    });
    return {text,name:flow!.name,matches,automatic:false};
  });
  for(const name of new Set(balances.filter(c=>c.difference && c.difference!=='0.00').map(c=>c.name))){
    actions.unshift({text:'核实'+name+'明细差额并补充凭证',name:name+'对账',matches:[],automatic:true});
  }
  return actions;
}

// Reconcile only a complete, single statement in yuan. Never combine employees or periods.
const formats=[
  {name:'工资',fields:['应发','扣减','实发']},
  {name:'付款',fields:['应付','已付','未付']},
  {name:'报销',fields:['核准报销','已报销','未报销']},
];
function cents(amount:string){
  const [integer,fraction='']=amount.split('.');
  return BigInt(integer+fraction.padEnd(2,'0'));
}
export function reconcileOffice(report:Pick<Report,'sources'>){
  const checks:{name:string;ref:string;start:number;text:string;difference?:string}[]=[];
  for(const source of report.sources){
    if(source.layer==='问题'||source.layer==='自定义模型') continue;
    const scope=snapshotScope(source);
    if(!scope.available) continue;
    for(const {start,sentence} of snapshotSentences(source,scope.start)){
      const format=formats.find(f=>f.fields.filter(field=>sentence.includes(field)).length>=2);
      if(!format) continue;
      const check={ref:source.id,start,text:sentence,name:format.name};
      const fields=sentence.trim().split(/[，,]/u);
      const amounts=format.fields.map(field=>{
        const pattern=new RegExp('^'+field+'(?:金额|工资)?\\s*[:：]?\\s*(\\d{1,14}(?:\\.\\d{1,2})?)\\s*元$');
        return fields.map(f=>pattern.exec(f.trim())?.[1]).filter((v):v is string=>!!v);
      });
      if(fields.length!==3 || amounts.some(a=>a.length!==1) || (scope.partial && start+sentence.length===source.text.length)){
        checks.push(check);continue;
      }
      const [a,b,c]=amounts.map(values=>cents(values[0]));
      const diff=a-b-c;
      const abs=diff<0n?-diff:diff;
      checks.push({...check,difference:(diff<0n?'-':'')+(abs/100n)+'.'+String(abs%100n).padStart(2,'0')});
    }
  }
  return checks;
}
