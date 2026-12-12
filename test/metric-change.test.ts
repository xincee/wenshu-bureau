import {expect,it} from 'vitest';
import {noteMetricChange} from '../src/core/analysis-metrics';

function change(old:string,current:string,quote=old,truncated=false){
  return noteMetricChange({text:'[便签]\n'+old,truncated},current,quote);
}

it('按主体匹配同值报价，独立计算数值变化',()=>{
  const old='甲报价120元。乙报价120元。';
  const now='甲报价135元。乙报价110元。';
  expect(change(old,now,'甲报价120元')).toEqual({before:'120元',after:'135元',difference:'+15元'});
  expect(change(old,now,'乙报价120元')?.difference).toBe('−10元');
  expect(change(old,now,'报价120元')).toBeUndefined();
});

it('准确处理小数、百分比、零和单位',()=>{
  expect(change('甲预算0.10万元','甲预算0.30万元')?.difference).toBe('+0.2万元');
  expect(change('甲完成率80.5％','甲完成率79.3％')?.difference).toBe('−1.2个百分点');
  expect(change('仓库库存0件','仓库库存20件')?.difference).toBe('+20件');
  expect(change('甲预算10.00元','甲预算10元')).toBeUndefined();
});

it.each([
  ['甲报价120元','乙报价135元'],['报价120元','报价135元'],
  ['甲报价120元','甲报价135元/件'],['甲含税报价120元','甲未税报价135元'],
  ['甲报价120元，含安装费','甲报价135元，不含安装费'],
  ['甲报价120元至130元','甲报价135元至150元'],
  ['甲报价120元/件','甲报价135元/件'],
  ['甲报价120元','甲报价135万元'],
  ['甲报价120元','甲报价135元。甲报价180元'],
  ['甲报价120元。甲报价150元','甲报价135元。甲报价150元'],
  ['甲报价120元，乙报价110元，含税','甲报价135元，乙报价110元，含税'],
  ['甲不超过预算120元','甲不超过预算135元'],
  ['甲报价120元','甲报价135元。前项作废'],
  ['甲报价120元','甲报价135元以上'],
  ['甲报价120元','甲报价135元…'],
])('不推断不明确的变化 %s → %s',(old,now)=>{
  expect(change(old,now,old.split(/[。，]/)[0])).toBeUndefined();
});

it('不发布被截断或脱敏的便签差值',()=>{
  expect(change('甲报价120元','甲报价135元','甲报价120元',true)).toBeUndefined();
  expect(change('[号码]报价120元','[号码]报价135元')).toBeUndefined();
});

it('省略主体、部分引用或巨大精度不推断',()=>{
  expect(change('甲报价120元','甲报价135元','报价120元')).toBeUndefined();
  expect(change('甲报价120万元','甲报价135万元','甲报价120万')).toBeUndefined();
  expect(change('甲报价120元','甲报价1234567890123456789012345元')).toBeUndefined();
});
