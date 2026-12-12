import {expect,it} from 'vitest';
import {noteMetricChange,changeCharts} from '../src/core/analysis-metrics';

function change(old:string,current:string,quote=old,truncated=false){
  return noteMetricChange({text:'[便签]\n'+old,truncated},current,quote);
}

it('按主体匹配同值报价，独立计算数值变化',()=>{
  const old='甲报价120元。乙报价120元。';
  const now='甲报价135元。乙报价110元。';
  expect(change(old,now,'甲报价120元')).toMatchObject({before:'120元',after:'135元',difference:'+15元'});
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

it('按同一便签内的原文位置去重，保留各判断并分开单位、口径和指标',()=>{
  const old='甲报价120元。乙报价120元。甲预算300元。丙报价5万元。丁含税报价900元。甲库存8件。';
  const now='甲报价135元。乙报价200元。甲预算500元。丙报价6万元。丁含税报价950元。甲库存0件。';
  const entries=old.split('。').filter(Boolean).map((quote,row)=>({row,change:change(old,now,quote)!}));
  const charts=changeCharts([...entries,{row:7,change:change(old,now,'甲报价120元。')!},entries[0]]);
  expect(charts.size).toBe(6);
  expect([...charts.values()].map(c=>c.max)).toEqual([200,200,500,6,950,8]);
  expect([...charts.get(1)!.rows]).toEqual([0,7]);
  expect([...charts.values()].at(-1)?.change.newValue).toBe(0);
  expect(changeCharts([]).size).toBe(0);
});

import {fileMetricChange,indexedMetricBody} from '../src/core/analysis-metrics';
import type {Material} from '../src/core/lattice';

const file:Material = {id:'S1',card:'card',layer:'选中',sensitive:true,fileScope:'indexed',
  fileVersion:{id:1,revision:5},text:'[文件卡] 报价表.txt\n备注:乙预算50万元\n正文摘要：甲预算15万元。乙库存40件。'};

it('按完整索引文字计算被引用的数值，不返回其他正文',()=>{
  const next='甲预算16.25万元。乙库存20件。';
  const change=fileMetricChange(file,next,'甲预算15万元');
  expect(change).toMatchObject({before:'15万元',after:'16.25万元',difference:'+1.25万元'});
  expect(JSON.stringify(change)).not.toMatch(/乙|库存|报价表|20件/);
  expect(fileMetricChange(file,next,'乙预算50万元')).toBeUndefined();
  expect(fileMetricChange(file,'甲预算16万元。乙库存40件。新增条件','甲预算15万元')).toBeUndefined();
});

it.each<Partial<Material>>([{truncated:true},{fileScope:'focused'},{fileScope:'excerpt'},
  {fileScope:'unmatched'},{fileScope:'metadata'},{fileVersion:undefined},{focusAt:20},{compareAt:80},
  {text:file.text+'[邮箱]'},{text:file.text+'\n正文摘要：甲预算15万元'}])('不从不完整或脱敏的文件片段推断变化 %j',patch=>{
  expect(indexedMetricBody({...file,...patch})).toBeUndefined();
});
