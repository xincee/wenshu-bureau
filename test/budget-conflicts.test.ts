import {it,expect} from 'vitest';
import {budgetConflicts} from '../src/core/budget-conflicts';
import type {Material} from '../src/core/lattice';

function file(id:number,body:string,project='P-42'):Material {
  return {id:'S'+id,layer:'选中',sensitive:true,fileScope:'indexed',fileVersion:{id,revision:1},
    text:'[文件卡] 计划.txt\n正文摘要：项目编号：'+project+'，'+body};
}
const a=file(1,'甲采购预算15万元。');
const b=file(2,'交付计划。  甲采购预算为 162500.25 元。');
it('统一量纲，保留原始单位、精确位置、金额排序及最高最低差',()=>{
  const [group]=budgetConflicts([b,a,file(3,'甲采购预算0.003亿元')]);
  expect(group.gap).toBe('150000元');
  expect(group.evidence.map(e=>e.ref)).toEqual(['S1','S2','S3']);
  expect(group.evidence.map(e=>e.percent)).toEqual([50,54.16,100]);
  const row=group.evidence[1];
  expect(row.text).toBe('甲采购预算为 162500.25 元');
  expect(b.text.slice(row.start,row.start+row.text.length)).toBe(row.text);
  expect(budgetConflicts([a,b])[0].gap).toBe('12500.25元');
});
it('十进制等价、零值、超大金额和小数均精确处理',()=>{
  expect(budgetConflicts([a,file(2,'甲采购预算150000.00元'),file(3,'甲采购预算0.0015亿元')])).toEqual([]);
  const pair=(x:string,y:string)=>budgetConflicts([file(1,'甲预算'+x),file(2,'甲预算'+y)])[0];
  expect(pair('0元','0.000001万元').gap).toBe('0.01元');
  expect(pair('9007199254740992.11元','9007199254740992.12元').gap).toBe('0.01元');
  expect(pair('0.0元','0万元')).toBeUndefined();
});
it.each(['甲采购报价16万元','甲采购预算15至18万元','甲采购预算16万元以上','甲采购预算16万元/台',
  '甲采购预算16万元。甲采购预算17万元','甲采购预算16万元。甲采购预算待定','甲采购预算约16万元',
  '甲采购预算16万元。项目编号：P-88','甲采购预算16万元。单位：美元','税前。甲采购预算16万元',
  '乙采购预算16万元','甲采购预算16万元（未税）','甲采购实际支出16万元','甲采购预算不是16万元'])
  ('排除口径不明或重复的金额 %s',body=>expect(budgetConflicts([a,file(2,body)])).toEqual([]));
it('跳过过期快照、不同项目、节选、重复文件及未选来源',()=>{
  expect(budgetConflicts([a,b],true)).toEqual([]);
  expect(budgetConflicts([a])).toEqual([]);
  for (const other of [file(2,'甲采购预算16万元','P-99'),{...b,truncated:true},{...b,fileVersion:a.fileVersion},
    {...b,focusAt:2},{...b,text:b.text.replace('项目编号','编号')}])
    expect(budgetConflicts([a,other])).toEqual([]);
});
