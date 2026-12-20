import {commissionError} from './commission';
import {validPayroll,type Payroll} from './payroll';
export const modes=['大小周','固定双休','固定单休'] as const;
export const marks=['','出勤','带薪假','无薪缺勤','请假','出差','调休','补卡','缺勤待核实','缺卡待核实','加班待确认','未在岗'] as const;
export type Punch={start:string;end:string;mark:typeof marks[number];note:string};
export type Person={code:string;pay?:Payroll;days:Record<string,Punch>};
export type Month={month:string;mode:typeof modes[number];anchor:string;single:boolean;
  overrides:Record<string,'上班'|'休息'>;people:Person[]};
export type SavedMonth={revision:number;data:Month};
export const blankPunch=():Punch=>({start:'',end:'',mark:'',note:''});
const dayMs=86400000;
export function validMonth(value:string){return typeof value==='string' && /^(?:19|20|21)\d\d-(?:0[1-9]|1[0-2])$/.test(value);}
export function validDate(value:string){
  return typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0,10)===value;
}
export function monday(date:string){
  const d=new Date(date);
  return new Date(+d-((d.getUTCDay()+6)%7)*dayMs).toISOString().slice(0,10);
}
export function carryFixedPay(pay?:Payroll):Payroll|undefined{
  if(!pay)return undefined;
  return {
    salary:pay.salary,
    basis:pay.basis,
    custom:pay.custom,
    bonus:'',
    tax:'',
    other:'',
    personal:[...pay.personal],
    company:[...pay.company],
  };
}
export function newMonth(month:string,prior?:Month,opts?:{carryFixedPay?:boolean}):Month{
  if(!validMonth(month)) throw Error('请选择有效月份');
  return {month,mode:prior?.mode??'大小周',anchor:prior?.anchor??monday(month+'-01'),single:prior?.single??true,
    overrides:{},people:prior?.people.map(p=>({code:p.code,...(opts?.carryFixedPay&&p.pay?{pay:carryFixedPay(p.pay)}:{}),days:{}}))??[]};
}
export function calendar(data:Month){
  const start=Date.parse(data.month+'-01');
  const list=[];
  for(let day=start;;day+=dayMs){
    const date=new Date(day).toISOString().slice(0,10);
    if(!date.startsWith(data.month+'-')) break;
    const weekday=new Date(day).getUTCDay();
    const weeks=(Date.parse(monday(date))-Date.parse(monday(data.anchor)))/(7*dayMs);
    const single=data.mode==='大小周'?((weeks%2===0)===data.single):data.mode==='固定单休';
    const override=data.overrides[date];
    list.push({date,weekday,single,work:override?override==='上班':weekday!==0 && (weekday!==6||single),override});
  }
  return list;
}
export function attendanceRows(data:Month,person:Person,today:string){
  return calendar(data).map(day=>{
    const punch=person.days[day.date]??blankPunch();
    const {mark,start,end}=punch;
    const due=day.date<today;
    const complete=!!(start && end && end>start);
    const status=mark || (start||end ? !complete ? start && end?'跨日或时间待核实':'缺卡待核实':
      day.work?'出勤':'加班待确认':day.work?due?'缺卡待核实':'待打卡':'休息');
    const conflict=!!((start||end) && (['请假','带薪假','无薪缺勤','调休','未在岗'].includes(mark) || (start && end && end<=start)));
    const pending=conflict || status.includes('待核实') || status==='加班待确认';
    return {...day,punch,status:conflict?'记录冲突待核实':status,pending,
      expected:day.work && mark!=='未在岗',attended:!pending && ['出勤','补卡','出差'].includes(status)};
  });
}
export function validCode(code:string){return typeof code==='string' && /^[\p{L}\p{N}_-]{1,32}$/u.test(code);}
export function validClock(t:string){return typeof t==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t);}
export function validateMonth(data:Month){
  if(!data||!validMonth(data.month)||!modes.includes(data.mode)||!validDate(data.anchor)||typeof data.single!=='boolean'||
    !Array.isArray(data.people)||data.people.length>500||!data.overrides||Array.isArray(data.overrides)||typeof data.overrides!=='object')
    throw Error('考勤设置无效，每月最多 500 人');
  const dateOk=(date:string)=>date.startsWith(data.month+'-')&&validDate(date);
  for(const [date,kind] of Object.entries(data.overrides)) if(!dateOk(date)||!['上班','休息'].includes(kind)) throw Error('调班日期无效');
  const seen=new Set<string>();
  for(const p of data.people){
    if(!p||!validCode(p.code)||seen.has(p.code)||!p.days||typeof p.days!=='object'||Array.isArray(p.days)) throw Error('员工代号无效或重复');
    if(p.pay && commissionError(p.pay))throw Error(commissionError(p.pay));
    if(p.pay!==undefined && !validPayroll(p.pay))throw Error('工资或五险一金金额无效，请核对小数位与计薪天数');
    seen.add(p.code);
    for(const [date,r] of Object.entries(p.days)){
      if(!dateOk(date)||!r||!marks.includes(r.mark)||typeof r.note!=='string'||r.note.length>100||
        (r.start!==''&&!validClock(r.start))||(r.end!==''&&!validClock(r.end))) throw Error('请检查考勤时间、日期和备注');
    }
  }
  if(JSON.stringify(data).length>3000000) throw Error('单月记录过大');
}
