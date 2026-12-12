import {payroll,blankPayroll,money} from './payroll';
import {attendanceRows,type Month,validCode} from './attendance';
import type {Table} from './attendance-import';

function fen(n:string){
  const [whole,decimal='']=n.replace(/^-/,'').split('.');
  return BigInt(whole+decimal.padEnd(2,'0'))*(n.startsWith('-')?-1n:1n);
}
export function payrollSummary(data:Month,today:string){
  const entries=data.people.map(person=>({code:person.code,result:payroll(person.pay??blankPayroll(),attendanceRows(data,person,today),today)}));
  const ready=entries.filter(e=>!e.result.error);
  const total=(field:'piece'|'performance'|'commission'|'gross'|'net'|'cost'|'personal'|'company'|'deduction')=>money(ready.reduce((n,e)=>n+fen(e.result[field]!),0n));
  return {entries,piece:total('piece'),performance:total('performance'),commission:total('commission'),count:ready.length,net:total('net'),gross:total('gross'),cost:total('cost'),personal:total('personal'),company:total('company'),deduction:total('deduction')};
}
export const payColumns=['员工代号','工资月份','实发金额','币种'];
export function suggestPayroll(header:Table['rows'][number]){
  return [['员工代号','工号','员工编号'],['工资月份','月份','所属月份','工资期间'],['实发金额','实发','实发工资','实发金额（元）'],['币种','币别']].map(names=>{
    const hits=header.values.flatMap((v,i)=>v&&names.includes(v.trim())?[i]:[]);
    return hits.length===1?hits[0]:-1;
  });
}
export function comparePayroll(month:string,summary:ReturnType<typeof payrollSummary>,table:Table,header:number,map:number[],yuan:boolean){
  const used=map.filter(i=>i>=0);
  if(map.length!==4||map.slice(0,3).some(i=>i<0)||used.length!==new Set(used).size||(map[3]<0&&!yuan))
    return {warning:'请确认代号、月份、实发金额和币种，每个字段对应不同列。',rows:[]};
  const expected=new Map(summary.entries.map(e=>[e.code,e.result]));
  const counts=new Map<string,number>();
  const records=table.rows.slice(header+1).filter(r=>r.values.some(x=>x===null||x?.trim())).map(({line,values})=>{
    const [code,period,amount,currency]=map.map(i=>values[i]?.trim()??'');
    const periodKey=period.replace(/^(\d{4})[年/-](\d{1,2})月?$/,(_,year,m)=>year+'-'+m.padStart(2,'0'));
    if(periodKey===month) counts.set(code,(counts.get(code)??0)+1);
    return {code,line,amount,periodKey,currency,blocked:used.some(n=>values[n]===null)};
  });
  const rows=records.map(({code,line,amount,periodKey,currency,blocked})=>{
    const result=expected.get(code);
    const issue=blocked?'公式或合并字段':!validCode(code)?'员工代号无效':periodKey!==month?'月份不符':
      counts.get(code)!>1?'同月重复':!result?'未登记员工':!result.net?'未录入工资':
      map[3]>=0&&!/^(人民币|人民币元|元|RMB|CNY)$/i.test(currency)?'币种待核实':
      !/^\d{1,12}(?:\.\d{1,2})?$/.test(amount)?'金额格式待核实':'';
    const difference=issue?'':money(fen(amount)-fen(result!.net!));
    return {line,code,amount,net:result?.net??'',difference,issue:issue||(difference!=='0.00'?'金额不符':result?.pending||result?.negative?'考勤或工资待核实':'')};
  });
  for(const [code,result] of expected) if(!counts.has(code))rows.push({code,line:0,amount:'',net:result.net??'',difference:'',issue:'缺少当月实发记录'});
  return {warning:'',rows};
}
