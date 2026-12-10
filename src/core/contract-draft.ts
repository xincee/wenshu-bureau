export const contractTypes = ['销售合同','采购合同','委托加工合同','服务合同','保密协议','租赁合同','运输合同','合作协议'] as const;
export type ContractType=typeof contractTypes[number];
const patterns=[/销售|购销|经销|供货|买卖/,/采购|订购/,/委托加工|定作|加工/,/服务|维护|咨询/,/保密|NDA/i,/租赁|出租|承租/,/运输|货运|承运/,/合作|框架协议/];
const commercial=['标的','规格','数量','单价','合同总额','付款方式','交付期限','交付地点','质量要求','验收方式','售后约定'];
const sections:Record<ContractType,string[][]>={
  销售合同:[['商品及价款',...commercial.slice(0,5)],['结算与交付',...commercial.slice(5,8)],['验收及售后',...commercial.slice(8)]],
  采购合同:[['采购明细',...commercial.slice(0,5)],['供货与结算',...commercial.slice(5,8)],['检验与质量保证',...commercial.slice(8)]],
  委托加工合同:[['加工任务','标的','规格','数量','质量要求'],['材料及样品','供料方式','样品确认','知识产权'],['加工报酬及交付','合同总额','付款方式','交付期限','交付地点','验收方式']],
  服务合同:[['服务内容','标的','服务范围','交付成果'],['履行与验收','履行期限','履行地点','验收方式'],['服务报酬','合同总额','付款方式','知识产权']],
  保密协议:[['保密事项','披露目的','保密信息','例外情形'],['使用与保管','使用范围','保密措施','获准接收人'],['期限与资料返还','保密期限','返还与销毁']],
  租赁合同:[['租赁物与用途','标的','规格','数量','使用范围'],['交付与租期','履行期限','交付地点','验收方式'],['租金及维护','租金','押金','付款方式','维修责任','返还条件']],
  运输合同:[['货物与路线','标的','数量','包装要求','起运地','目的地'],['运输与签收','交付期限','收货人','验收方式','货损处理'],['运费及支付','运费','付款方式']],
  合作协议:[['合作事项','标的','合作范围','履行期限'],['双方分工','甲方职责','乙方职责','交付成果'],['费用及成果','合同总额','付款方式','知识产权','退出条件']],
};
const aliases:Record<string,string[]>={
  甲方:['甲方名称'],乙方:['乙方名称'],标的:['产品名称','货物名称','采购品名','物品名称','项目名称','租赁物','加工标的','租赁标的','货物','产品','品名','服务项目','合作项目'],
  规格:['规格型号','型号'],合同总额:['合同金额','含税总价','总价','总金额','服务费','加工费'],付款方式:['结算方式','付款条件','付款安排','支付方式'],
  交付期限:['交货期限','交货日期','交货时间','交期','交付日期'],交付地点:['交货地点','收货地址'],履行期限:['租期','服务期限','合作期限'],
  签订日期:['签署日期'],知识产权:['成果归属'],验收方式:['验收标准','验收期限'],补充约定:['其他约定'],争议解决:['争议解决方式'],
};
const tail=[['违约及争议处理','违约责任','争议解决'],['生效及其他约定','生效条件','补充约定']];
export interface ContractDraft {type:ContractType; fields:Record<string,string>; groups:string[][]; missing:string[]; conflicts:Record<string,string[]>}
export function contractDraft(source:string,preset?:ContractType):ContractDraft {
  if(preset&&!contractTypes.includes(preset))throw Error('不支持的合同类型');
  const named=contractTypes.find(t=>source.includes(t));
  const index=patterns.findIndex(p=>p.test(source));
  const type=preset||named||contractTypes[index];
  if(!type)throw Error('请指定合同类型，例如销售合同、服务合同或保密协议');
  const groups=[...sections[type],...tail];
  const labels=['甲方','乙方','甲方地址','乙方地址','合同编号','签订日期',...groups.flatMap(g=>g.slice(1))];
  const fields:Record<string,string>={},conflicts:Record<string,string[]>={};
  const keys=new Map<string,string>();
  for(const label of labels)for(const k of [label,...(aliases[label]||[])])keys.set(k,label);
  const parties:Partial<Record<ContractType,string[][]>>={
    销售合同:[['卖方','供方'],['买方','需方']],采购合同:[['买方','采购方','需方'],['卖方','供方','供应商']],
    委托加工合同:[['委托方','定作人'],['加工方','承揽人']],租赁合同:[['出租人','出租方'],['承租人','承租方']],
    运输合同:[['托运人','托运方'],['承运人','承运方']],服务合同:[['委托方'],['服务方','受托方']],
  };
  for(const [i,names] of (parties[type]||[]).entries())for(const n of names)keys.set(n,i?'乙方':'甲方');
  const list=[...keys.keys()].sort((a,b)=>b.length-a.length).join('|');
  // Match explicit labels. Each span stops at the next label or end of line.
  const pattern=new RegExp('('+list+')\\s*(?:[：:=]|为|是)\\s*','g');
  const labelled=source.replace(/([甲乙]方)[（(]([^()（）\n]{1,12})[）)]\s*[：:]/g,(_,party:string,role:string)=>{
    fields[party+'角色']=role;return party+'：';
  });
  for(const line of labelled.split(/[\r\n]+/)){
    const found=[...line.matchAll(pattern)];
    for(const [i,m] of found.entries()){
      let value=line.slice(m.index!+m[0].length,found[i+1]?.index??line.length).trim().replace(/^[，；;、]+|[，,；;。\s]+$/g,'');
      const key=keys.get(m[1])!;
      if(['甲方','乙方','签订日期','合同编号','数量','单价','交付期限'].includes(key)) value=value.split(/[，。；;]/)[0].trim();
      if(!value)continue;
      if((key==='甲方'||key==='乙方')&&m[1]!==key&&!m[1].endsWith('名称'))fields[key+'角色']=m[1];
      if(conflicts[key]) {if(!conflicts[key].includes(value))conflicts[key].push(value);continue;}
      if(fields[key]&&fields[key]!==value){conflicts[key]=[fields[key],value];delete fields[key];continue;}
      fields[key]=value;
    }
  }
  const inferred:Record<string,RegExp>={
    数量:/(?:合计|共|采购|购买|供应|销售|订购|加工|运输)\s*(\d+(?:\.\d+)?\s*(?:件|只|套|台|箱|吨|个|批))/,
    合同总额:/(?:合同总额|合同金额|含税总价|总价|总金额)\s*(?:为|是)?\s*((?:人民币|美元|欧元|USD|CNY|[￥¥$])?\s*\d[\d,]*(?:\.\d+)?\s*(?:万元|元|美元|欧元|USD|CNY)?)/i,
    交付期限:/(?:交期|交货期)\s*(\d+\s*(?:个工作日|个自然日|天|日|周))/,
  };
  for(const [label,re] of Object.entries(inferred))if(labels.includes(label)&&!fields[label]&&!conflicts[label]){const v=source.match(re)?.[1]?.trim();if(v)fields[label]=v;}
  return {type,fields,groups,conflicts,missing:labels.filter(k=>!fields[k])};
}
