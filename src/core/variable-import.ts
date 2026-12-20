import {orderId} from './commission';
import type {Table} from './attendance-import';
import type {Month} from './attendance';
import {blankPayroll,lineAmount,money,type VariablePay} from './payroll';

type Kind=VariablePay['kind'];
const measures={
  计件:[['合格数量','数量','件数','合格件数'],['计件单价','单价','件单价']],
  绩效:[['绩效基数','绩效金额'],['兑现比例','绩效比例','达成率']],
  提成:[['计提金额','销售额','回款金额'],['提成比例','提成率']]
};
export function variableFields(kind:Kind){
  return [['员工代号','工号','员工编号'],['工资月份','月份','所属月份','工资期间'],['业务单号','订单号','工单号','单据编号','考核编号'],
    ...measures[kind],['币种','币别'],['项目说明','工序','项目','产品']];
}
export function suggestVariable(header:Table['rows'][number],kind:Kind){
  return variableFields(kind).map(names=>{
    const hits=header.values.flatMap((v,i)=>v&&names.includes(v.trim().replace(/[（(](元|%|％)[）)]$/,''))?[i]:[]);
    return hits.length===1?hits[0]:-1;
  });
}

export function previewVariable(data:Month,table:Table,header:number,map:number[],yuan:boolean,kind:Kind){
  const used=map.filter(i=>i>=0);
  if(map.length!==7||map.slice(0,5).some(i=>i<0)||new Set(used).size!==used.length||!table.rows[header])
    return {warning:'请确认员工代号、工资月份、业务单号、基数和单价或比例，各列不能重复。',rows:[],total:'0.00'};
  if(map[5]<0 && (!yuan||table.rows[header].values.some(v=>v&&/币种|币别/.test(v))))
    return {warning:'请映射币种列。无币种列时请确认金额单位。',rows:[],total:'0.00'};
  const people=new Map(data.people.map(p=>[p.code,p]));
  const counts=new Map<string,number>();
  const rows=table.rows.slice(header+1).filter(r=>r.values.some(v=>v===null||v?.trim())).map(({line,values})=>{
    const [code,period,order,base,rawRate,currency,label]=map.map(i=>values[i]?.trim()??'');
    const month=period.replace(/^(\d{4})[年/-](\d{1,2})月?$/,(_,year,m)=>year+'-'+m.padStart(2,'0'));
    const key=JSON.stringify([code,month,order]);
    counts.set(key,(counts.get(key)??0)+1);
    const rate=kind==='计件'?rawRate:rawRate.replace(/[%％]$/,'');
    const entry:VariablePay={kind,label,base,rate,source:{order,sheet:table.name,line}};
    const amount=lineAmount(entry);
    const person=people.get(code);
    const existing=person?.pay?.lines??[];
    const issue=used.some(n=>values[n]===null)?'公式、合并或隐藏字段':
      !person?'员工未登记':month!==data.month?'月份不符':
      !order||order.length>80?'业务单号缺失或过长':
      map[5]>=0&&!/^(人民币|人民币元|元|RMB|CNY)$/i.test(currency)?'币种待核实':
      label.length>60?'说明超过 60 字':amount===undefined?'数量、金额或比例无效':
      existing.some(l=>l.kind===kind && orderId(l)===order)?'此单已导入':
      existing.some(l=>l.kind===kind && !l.source && l.label.trim()===order)?'疑似已有手填明细':'';
    return {code,key,entry,amount,issue};
  });
  const additions=new Map<string,number>();
  for(const row of rows){
    if(!row.issue && counts.get(row.key)!>1)row.issue='同人同月单号重复';
    if(!row.issue)additions.set(row.code,(additions.get(row.code)??0)+1);
  }
  let total=0n;
  for(const row of rows){
    if(row.issue)continue;
    if((people.get(row.code)?.pay?.lines?.length??0)+additions.get(row.code)!>200)row.issue='该员工明细将超过 200 条';
    else total+=row.amount!;
  }
  return {rows,warning:'',total:money(total)};
}

export function applyVariable(data:Month,preview:ReturnType<typeof previewVariable>):Month{
  const groups=new Map<string,VariablePay[]>();
  for(const row of preview.rows){
    if(row.issue)continue;
    const list=groups.get(row.code)??[];
    list.push(row.entry);
    groups.set(row.code,list);
  }
  const people=data.people.map(p=>{
    const list=groups.get(p.code);
    if(!list)return p;
    const pay=p.pay??blankPayroll();
    const lines=pay.lines??[];
    if(list.some(l=>lines.some(old=>old.kind===l.kind&&orderId(old)===orderId(l))))throw Error('工资明细已变化，请重新预览');
    return {...p,pay:{...pay,lines:[...lines,...list]}};
  });
  return {...data,people};
}
