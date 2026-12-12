import {it,expect} from 'vitest';
import {scheduleConflicts} from '../src/core/schedule-conflicts';
import type {Material} from '../src/core/lattice';
function file(id:number,body:string):Material {
  return {id:'S'+id,layer:'选中',sensitive:true,fileScope:'indexed',fileVersion:{id,revision:1},
    text:'[文件卡] 合同.txt\n正文摘要：'+body};
}
const a=file(1,'项目编号：P-42，甲交付日2026-12-31。');
const b=file(2,'项目编号: P-42\n甲交付日2027年1月3日。');
it('跨年比较，按日期排序并精确定位各自引文',()=>{
  const [issue]=scheduleConflicts([b,a,a]);
  expect(issue.gap).toBe(3);
  expect(issue.evidence.map(e=>e.ref)).toEqual(['S1','S2']);
  issue.evidence.forEach((e,i)=>expect([a,b][i].text.slice(e.start,e.start+e.text.length)).toBe(e.text));
  expect(scheduleConflicts([a])).toEqual([]);
});
it.each(['甲交付日2027-01-03','项目编号：P-43，甲交付日2027-01-03','项目编号：P-42，乙交付日2027-01-03',
  '项目编号：P-42，甲发货日2027-01-03','项目编号：P-42，甲交付日2026年12月31日','项目编号：P-42，甲交付日2027-02-29',
  '项目编号：P-42，甲未交付日2027-01-03','项目编号：P-42，甲交付日2027-01-03。甲交付日2027-01-04',
  '项目编号：P-42，甲交付日2027-01-03。项目编号：P-43'])('拒绝误配 %s',body=>{
  expect(scheduleConflicts([a,file(2,body)])).toEqual([]);
});
it('跳过残缺或重复来源',()=>{
  for(const other of [{...b,truncated:true},{...b,fileVersion:a.fileVersion},{...b,focusAt:1}])
    expect(scheduleConflicts([a,other])).toEqual([]);
});
it('合并同一事项的日期写法，保留引文原貌',()=>{
  const other=file(3,'项目编号：P-42，甲交付日期为2027年1月2日。');
  expect(scheduleConflicts([a,other])[0].evidence[1].text).toBe('甲交付日期为2027年1月2日');
  expect(scheduleConflicts([a,other,b])[0].gap).toBe(3);
});
