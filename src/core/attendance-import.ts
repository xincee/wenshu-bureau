import {validCode,validDate,validClock,marks,type Month,type Punch} from './attendance';
export type Table={name:string;rows:{line:number;values:(string|null)[]}[]};
export const columns=['员工代号','日期','上班','下班','状态'] as const;
const aliases=[['员工代号','工号','员工编号'],['日期','考勤日期','打卡日期'],['上班','上班打卡','上班时间','签到'],['下班','下班时间','下班打卡','签退'],['状态','出勤状态','考勤状态']];
export function suggestColumns(header:Table['rows'][number]){
  return aliases.map(names=>{
    const hits=header.values.flatMap((v,i)=>v&&names.includes(v.trim())?[i]:[]);
    return hits.length===1?hits[0]:-1;
  });
}
export function previewAttendance(data:Month,table:Table,header:number,map:number[]){
  const used=map.filter(n=>n>=0);
  if(map.length!==5||map[0]<0||map[1]<0||used.length<3||new Set(used).size!==used.length)
    return {warning:'请分别选择员工代号、日期和至少一个打卡或状态列，各列不能重复。',rows:[]};
  const employees=new Map(data.people.map(p=>[p.code,p]));
  const seen=new Map<string,number>();
  const rows=table.rows.slice(header+1).filter(r=>r.values.some(v=>v===null||v?.trim())).map(({line,values})=>{
    const fields=map.map(i=>i<0?'':values[i]?.trim()??'');
    const code=fields[0],date=fields[1].replace(/T00:00:00$/,'').replaceAll('/','-');
    const clock=(v:string)=>v.replace(/^(?:1899-12-30|1899-12-31|1900-01-01|\d{4}-\d\d-\d\d)T(\d\d:\d\d):\d\d$/,'$1').replace(/^(\d):/,'0$1:');
    const start=clock(fields[2]),end=clock(fields[3]),mark=fields[4] as Punch['mark'];
    const key=JSON.stringify([code,date]);
    const current=employees.get(code)?.days[date];
    const issue=used.some(n=>values[n]===null)?'公式、隐藏列或合并单元格':
      !validCode(code)?'代号无效':!validDate(date)||!date.startsWith(data.month+'-')?'非本月或日期无效':
      !start&&!end&&!mark?'无记录':!marks.includes(mark)?'状态无法识别':
      (start&&!validClock(start))||(end&&!validClock(end))||fields.slice(2,4).some(v=>v.includes('T')&&!v.startsWith(date)&&!/^18(99-12-3[01])T|^1900-01-01T/.test(v))?'时间或跨日待核实':
      current?'已有记录，保留原值':mark==='无薪缺勤'?'无薪缺勤须逐日人工确认':'';
    seen.set(key,(seen.get(key)??0)+1);
    return {line,key,code,date,punch:{start,end,mark,note:''},issue};
  });
  for(const row of rows) if(seen.get(row.key)!>1) row.issue='同人同日重复';
  return {warning:'',rows};
}
export function canQueueAbsence(row:ReturnType<typeof previewAttendance>['rows'][number]){
  return row.punch.mark==='无薪缺勤' && row.issue==='无薪缺勤须逐日人工确认';
}
export function applyAttendance(data:Month,preview:ReturnType<typeof previewAttendance>,queueAbsences=false):Month{
  const people=new Map(data.people.map(p=>[p.code,{...p,days:{...p.days}}]));
  for(const row of preview.rows){
    const queue=queueAbsences && canQueueAbsence(row);
    if(!queue && (row.issue || row.punch.mark==='无薪缺勤')) continue;
    const person=people.get(row.code)??{code:row.code,days:{} as Record<string,Punch>};
    if(!person.days[row.date]) person.days[row.date]=queue
      ? {...row.punch,mark:'缺勤待核实',note:'导入第 '+row.line+' 行标注无薪缺勤，请核对'}
      : row.punch;
    people.set(row.code,person);
  }
  return {...data,people:[...people.values()]};
}
