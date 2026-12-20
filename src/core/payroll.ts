import {commissionDetail,commissionError,type CommissionPlan,type CommissionInfo} from './commission';
export const insurance=['养老保险','医疗保险','失业保险','工伤保险','生育保险','住房公积金'] as const;
export const bases=['当月自然天数','当月应出勤天数','自定义计薪天数'] as const;
export const payKinds=['计件','绩效','提成'] as const;
export type VariablePay=CommissionInfo & {source?:{order:string;sheet:string;line:number};kind:typeof payKinds[number];label:string;base:string;rate:string};
export type Payroll={plans?:CommissionPlan[];lines?:VariablePay[];salary:string;basis:typeof bases[number];custom:string;bonus:string;tax:string;other:string;personal:string[];company:string[]};
export function blankPayroll():Payroll{
  return {salary:'',basis:'当月自然天数',custom:'',bonus:'',tax:'',other:'',personal:insurance.map(()=>''),company:insurance.map(()=>'')};
}
const amount=(s:string)=>typeof s==='string' && /^(?:\d{1,12}(?:\.\d{1,2})?)?$/.test(s);
function cents(s:string){
  const [whole,fraction='']=s.split('.');
  return BigInt(whole+fraction.padEnd(2,'0'));
}
export function money(n:bigint){
  const abs=n<0n?-n:n;
  return (n<0n?'-':'')+String(abs/100n)+'.'+String(abs%100n).padStart(2,'0');
}
const four=(s:string)=>typeof s==='string' && /^(?:\d{1,12}(?:\.\d{1,4})?)?$/.test(s);
function scaled(value:string){
  const [a,b='']=value.split('.');
  return BigInt(a+b.padEnd(4,'0'));
}
function validLine(line:VariablePay){
  const src=line?.source;
  if(src!==undefined && (!src || typeof src.sheet!=='string'||src.sheet.length>128||
    !Number.isInteger(src.line)||src.line<1||typeof src.order!=='string'||!src.order.trim()||src.order.length>80))return false;
  return line && payKinds.includes(line.kind) && typeof line.label==='string' && line.label.length<=60 &&
    (line.kind==='计件'?four(line.base):amount(line.base)) && four(line.rate) &&
    (line.kind!=='提成'||scaled(line.rate)<=1000000n);
}
export function lineAmount(line:VariablePay){
  if(!validLine(line)||!line.base||!line.rate||line.plan)return;
  if(line.kind==='提成'&&line.refund){
    const detail=commissionDetail({...blankPayroll(),lines:[line]});
    return detail.after;
  }
  // 4 decimals per factor, round each line once to cents. A rate of 5 means 5%.
  const divisor=line.kind==='计件'?1000000n:100000000n;
  return (scaled(line.base)*scaled(line.rate)+divisor/2n)/divisor;
}
export function validPayroll(p:Payroll){
  if(Array.isArray(p?.lines)){
    const keys=p.lines.flatMap(l=>l?.source?[JSON.stringify([l.kind,l.source.order])]:[]);
    if(new Set(keys).size!==keys.length)return false;
  }
  return !!p && !commissionError(p) && (p.lines===undefined || (Array.isArray(p.lines)&&p.lines.length<=200&&p.lines.every(validLine))) && bases.includes(p.basis) && [p.salary,p.tax,p.bonus,p.other].every(amount) &&
    [p.personal,p.company].every(list=>Array.isArray(list)&&list.length===insurance.length&&list.every(amount)) &&
    typeof p.custom==='string' && (!p.custom||(/^\d{1,2}(?:\.\d{1,2})?$/.test(p.custom)&&cents(p.custom)>0n&&cents(p.custom)<=3100n));
}
type PayDay={date:string;expected:boolean;status:string;pending:boolean};
export function attendanceReviewReason(day:PayDay,today:string){
  if(day.pending) return day.status;
  if(day.status==='请假') return '假别未定';
  if(day.status==='无薪缺勤'){
    if(!day.expected) return '非应出勤日登记缺勤';
    if(day.date>today) return '未来日期登记缺勤';
  }
  return '';
}
export function payroll(p:Payroll,days:PayDay[],today:string){
  if(Array.isArray(p?.lines) && p.lines.some(l=>!validLine(l)))return {error:'明细请用非负数，数量、单价和比例最多四位小数，金额最多两位小数，提成比例不超过 100%。'};
  const detail=commissionDetail(p);
  if(detail.error||detail.after===undefined)return {error:detail.error};
  if(!validPayroll(p))return {error:'请填写非负金额，最多两位小数。自定义计薪天数应大于 0 且不超过 31。'};
  if(!p.salary)return {error:'请填写固定月工资，纯计件或纯提成填 0。'};
  const amounts={'计件':0n,'绩效':0n,'提成':detail.after};
  for(const line of p.lines??[]){
    if(line.kind==='提成')continue;
    const n=lineAmount(line);
    if(n===undefined)return {error:'请补齐'+line.kind+'明细或移除空行，再核算工资。'};
    amounts[line.kind]+=n;
  }
  const divisor=p.basis===bases[0]?String(days.length):p.basis===bases[1]?String(days.filter(d=>d.expected).length):p.custom;
  if(!divisor||!cents(divisor))return {error:'计薪天数必须大于 0。'};
  const unpaid=days.filter(d=>d.expected && !d.pending && d.date<=today && d.status==='无薪缺勤');
  const salary=cents(p.salary);
  const scale=cents(divisor);
  const prorate=(n:number)=>(salary*100n*BigInt(n)+scale/2n)/scale;
  const deduction=prorate(unpaid.length);
  const sum=(list:string[])=>list.reduce((n,s)=>n+cents(s),0n);
  const personal=sum(p.personal),company=sum(p.company);
  const gross=salary-deduction+cents(p.bonus)+amounts.计件+amounts.绩效+amounts.提成;
  const net=gross-personal-cents(p.tax)-cents(p.other);
  return {reversal:money(detail.reversal),piece:money(amounts.计件),performance:money(amounts.绩效),commission:money(amounts.提成),divisor,unpaid,daily:money(prorate(1)),deduction:money(deduction),personal:money(personal),company:money(company),
    gross:money(gross),net:money(net),cost:money(gross+company),negative:net<0n,
    pending:days.filter(d=>attendanceReviewReason(d,today)).length};
}
