import {it,expect} from 'vitest';
import {fileChanges} from '../src/core/file-changes';
import {hasScheduleQuote} from '../src/core/date-change';
import type {Material} from '../src/core/lattice';

const quote='甲交付日2026-12-30';
const body=quote+'。甲预算15万元。乙发货日2026-12-29。';
const source:Material={id:'S1',layer:'选中',card:'a',fileScope:'indexed',fileVersion:{id:3,revision:2},
  sensitive:true,text:'[文件卡] 项目.txt\n正文摘要：'+body};
const now='甲交付日2027-01-02。甲预算16.25万元。乙发货日2027-01-05。';

it('同文件排期和金额变化只返回被引项目',()=>{
  const pair=fileChanges(source,now)!;
  expect(pair.date(quote)).toEqual({before:'2026-12-30',after:'2027-01-02',days:3});
  expect(pair.date('甲预算15万元')).toBeUndefined();
  expect(pair.value(quote)).toBeUndefined();
  expect(pair.value('甲预算15万元')?.difference).toBe('+1.25万元');
  expect(hasScheduleQuote(body,quote)).toBe(true);
  expect(hasScheduleQuote(body,'2026-12-30')).toBe(false);
  expect(hasScheduleQuote(body+quote,quote)).toBe(false);
});
it.each(['excerpt','focused','unmatched','metadata'] as const)('排除非完整正文 %s',fileScope=>{
  expect(fileChanges({...source,fileScope},now)).toBeUndefined();
});
it('其他语义变化或失效日期阻止自动对照',()=>{
  expect(fileChanges(source,now.replace('预算','成本'))?.date(quote)).toBeUndefined();
  expect(fileChanges(source,now.replace('2027-01-02','2027-02-29'))?.value('甲预算15万元')).toBeUndefined();
  expect(fileChanges({...source,truncated:true},now)).toBeUndefined();
});
