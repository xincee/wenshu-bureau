import {it,expect} from 'vitest';
import {alignMetrics,testLimits,labelledMetrics as compare,oneChangeOptions,askForChange} from '../src/core/comparison-metrics';
it('tests a temporary bound exactly, keeps other constraints and discloses missing comparisons',()=>{
 const values=alignMetrics([
  '预算：700元\n利用率：91.989999%\n用时：2天',
  '预算：750.02元\n利用率：92%\n用时：48小时',
  '预算：790元\n利用率：83%\n用时：1天'
 ],'预算上限：750.01元\n利用率下限：92%\n用时上限：3天\n人数下限：3人');
 const {rows,unmatched}=values;
 const before=JSON.stringify(values);
 expect(unmatched).toEqual(['用时','人数']);
 expect(testLimits(rows)).toMatchObject({count:2,passing:[]});
 expect(testLimits(rows,{name:'预算',target:'750.02'})?.passing).toEqual([1]);
 expect(testLimits(rows,{name:'利用率',target:'91.989999'})?.passing).toEqual([0]);
 expect(testLimits(rows,{name:'利用率',target:'91.99'})?.options[0].missed).toEqual(['利用率还差 0.000001 个百分点']);
 expect(testLimits(rows,{name:'预算',target:'800'})?.passing).toEqual([1]);
 for(const target of ['','-1','1e5','99%','1.0000001','1000000000000'])expect(testLimits(rows,{name:'预算',target})).toBeUndefined();
 expect(testLimits(rows,{name:'人数',target:'2'})).toBeUndefined();
 expect(testLimits(compare(['费用：80元','费用：60元']))).toBeUndefined();
 expect(JSON.stringify(values)).toBe(before);
});
it('matches strict labels on every option and never ranks trades across incompatible metrics',()=>{
 const options=['装配线甲\n交付周期：6 天\n总成本：CNY 12,900.15\n一次合格率：97.5%','装配线乙\n总成本：13900.26 人民币\n一次合格率：98.6%\n交付周期：3 天'];
 const rows=compare(options,'总成本上限：CNY 13000\n交付周期 ≤ 4天\n一次合格率：至少 98%');
 expect(rows.map(r=>r.spread)).toEqual(['3天','1000.11CNY','1.1 个百分点']);
 expect(rows[0].entries.map(e=>e.meets)).toEqual([false,true]);
 expect(rows[1].entries.map(e=>e.meets)).toEqual([true,false]);
 expect(rows[2].entries[0].gap).toBe('还差 0.5 个百分点');
 expect(rows[2].limit?.goal).toMatchObject({test:'不少于',target:'98',unit:'%'});
 expect(rows[1].limit?.quote).toBe('总成本上限：CNY 13000');
 expect(rows[1].entries[1].quote).toBe('总成本：13900.26 人民币');
});
it('drops units, bounds and repetitions that might lead to a false comparison',()=>{
 for(const sample of ['预算：1,2元','预算：13~15元','预算：2万元','预算：￥22','预算：约 13元','预算：80元/人','预计预算：12元','预算：13','预算：13 元\n预算：待批','预算：12元或13元','预算：≥13元']){
  expect(compare(['预算：30元',sample]),sample).toEqual([]);
 }
 for(const basis of ['预算：15元','预算上限：10美元','预算上限：10元\n预算下限：18元','预算上限：至少 50元','额度上限：100元']){
  expect(compare(['预算：30元','预算：70元'],basis)[0].limit,basis).toBeUndefined();
 }
 expect(compare(['预算：30元','预算：70元','预算未定'])).toEqual([]);
});
it('supports mixed order of new inputs, exact decimals and five distinct alternatives',()=>{
 const inputs=Array.from({length:5},(_,i)=>'路线'+i+'\n单件成本：USD '+(900000000000+i)+'.00000'+i+'/件');
 const [r]=compare(inputs.reverse(),'单件成本上限：USD 900000000002.000002/件');
 expect(r.spread).toBe('4.000004USD/件');
 expect(r.entries.map(e=>e.meets)).toEqual([false,false,true,true,true]);
});
it('isolates single gaps exactly while omitting all other quotes and targets from the question',()=>{
 const check=alignMetrics([
  '甲方秘密报价\n配套费用：USD 531.25\n良率：97.999999%',
  '乙方\n良率：99.35%\n配套费用：USD 533.46',
  '丙方\n良率：97.8%\n配套费用：USD 540',
 ],'内部条件\n良率下限：98%\n配套费用上限：USD 533.44');
 const source=JSON.stringify(check);
 const result=oneChangeOptions(check)!;
 expect(result).toEqual([
  {index:0,name:'良率',unit:'%',current:'97.999999',target:'98',action:'增加',distance:'0.000001 个百分点'},
  {index:1,name:'配套费用',unit:'USD',current:'533.46',target:'533.44',action:'减少',distance:'0.02USD'},
 ]);
 for(const row of result){
  const draft=askForChange(row);
  expect(draft).toContain(row.name);expect(draft).not.toMatch(/[0-9]|内部|秘密|乙方|丙方/);
 }
 expect(JSON.stringify(check)).toBe(source);
});
it('withholds one-change suggestions for mixed units, duplicate or unclear constraints and feasible options',()=>{
 const notes=['工时：12小时\n人数：3人','工时：17小时\n人数：4人'];
 const first='工时上限：10小时';
 for(const extra of ['人数下限：仅限熟练工','人数下限：','人数下限：7人\n人数下限：8人','人数下限：3人次','工时上限：15小时','人数下限：最多3人']){
  const check=alignMetrics(notes,first+'\n'+extra);
  expect(check.unmatched.length,extra).toBeGreaterThan(0);
  expect(oneChangeOptions(check)).toBeUndefined();
 }
 expect(oneChangeOptions(alignMetrics(notes,'工时上限：13小时'))).toBeUndefined();
 expect(oneChangeOptions(alignMetrics(notes,first+'\n人数下限：8人'))).toEqual([]);
 expect(oneChangeOptions(alignMetrics(notes,first+'\n人数下限：4人'))).toEqual([expect.objectContaining({index:1,distance:'7小时'})]);
});
