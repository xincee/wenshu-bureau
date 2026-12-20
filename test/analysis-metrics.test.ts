import { expect, it } from 'vitest';
import { metricExcerpt, metricOverview, metricHints } from '../src/core/analysis-metrics';
import type { Report } from '../src/core/lattice';

function analyze(text: string, quotes = [text], truncated = false, fileScope?:Report['sources'][number]['fileScope'], starts?:number[]) {
  return metricOverview({
    key: '', summary: '', question: '', disagreement: '', sourceHash: '', models: [],
    sources: [{ id: 'S1', text, truncated, fileScope, layer: '选中', sensitive: false }],
    rows: quotes.map((quote,i) => ({ model:'a', judgment:'', check:'', counter:'', evidence:'原文匹配',
      citations: [{ ref: 'S1', quote, start:starts?.[i] }] })),
  } satisfies Report);
}

it.each([
  '1月销量80台，2月销量100台',
  '1月销量80台和2月销量100台',
  '含税报价120元与未税报价100元',
  '2025年销量80台，2026年销量100台',
  '含税报价120元，未税报价100元',
  '人民币报价120元，港币报价100元',
  '目标销量80台，实际销量100台',
  '报价100元 至 120元，报价80元',
  '报价100元以上，报价80元',
  '报价100元 / 件，报价80元',
  '预计成本100万元，实际成本80万元',
  '预算100万元，预算80亿元',
])('keeps different scopes or limits out of one chart: %s', text => {
  const result = analyze(text);
  expect(result.charts).toEqual([]);
  expect(result.notes).toHaveLength(text.includes('，') ? 2 : 1);
});
it('looks beyond a cropped quote for a hidden denominator and for a truncated source', () => {
  expect(analyze('甲报价100元/件，乙报价80元', ['报价100元','报价80元']).notes[0].reason).toBe('含计价基准');
  expect(analyze('甲报价100元，乙报价80元', undefined, true).charts).toEqual([]);
});
it('counts overlapping quotes once and retains both information links', () => {
  const { charts } = analyze('1月甲销量80台，1月乙销量80台', ['甲销量80台','1月甲销量80台','乙销量80台']);
  expect(charts[0][0]).toBe('销量 · 台 · 1月');
  expect(charts[0][1].map(p => p.indices)).toEqual([[0,1],[2]]);
  expect(analyze('甲报价100元，乙报价100元', ['报价100元']).notes[0].reason).toBe('原文有多处匹配');
});

it('anchors the exact occurrence in the snapshot, preserving original spacing and UTF-16 offsets', () => {
  const text = '📊 旧报价80 元。甲报价120元，乙报价80 元。';
  const {charts} = analyze(text, ['甲报价120元', '乙报价80 元']);
  expect(charts[0][1][1].location).toEqual({ start:text.lastIndexOf('80 元'), text:'80 元' });
  expect(analyze(text, ['报价80 元']).notes[0].location).toBeUndefined();
  expect(analyze('甲报价20元和乙报价10元').notes[0].location).toBeUndefined();
});

it('removes only the file wrapper from captions and retains the exact source location', () => {
  const text = '[文件卡] 示例.txt\n类别:项目\n正文摘要：甲含税预算15.50 万元（已确认）。乙含税预算20万元';
  const [a,b] = analyze(text,undefined,false,'indexed').charts[0][1];
  expect(a.caption).toEqual({before:'甲含税预算',amount:'15.50 万元',after:'（已确认）'});
  expect(b.caption.before).toBe('乙含税预算');
  expect(a.quote).toContain('正文摘要：');
  expect(a.location).toEqual({start:text.indexOf('15.50'),text:'15.50 万元'});
  expect(a.value).toBe(15.5);
});

it('preserves authored prefixes and percentage typography', () => {
  const text = '正文摘要：甲完成率88.50％。乙完成率90%';
  expect(analyze(text).charts[0][1][0].caption).toEqual({before:'正文摘要：甲完成率',amount:'88.50％',after:''});
  const file = '[文件卡] 项目.txt\n正文摘要：'+text;
  expect(analyze(file,undefined,false,'indexed').charts[0][1][0].caption.before).toBe('正文摘要：甲完成率');
});

it('pairs exact occurrences with nearby qualifications without crossing excerpt gaps', () => {
  const text = '🧾甲报价80 元，含安装费。\n【中间省略】\n乙报价80 元，含运费。';
  const points = analyze(text,['甲报价80 元','乙报价80 元']).charts[0][1];
  const source = {id:'S1',text,sensitive:true,layer:'选中' as const};
  const report:Report = {key:'',summary:'',question:'',disagreement:'',sourceHash:'',models:[],rows:[],sources:[source]};
  expect(metricExcerpt(report,points[0])).toMatchObject({before:'🧾甲报价',after:'，含安装费',terms:[],pendingTerms:['含安装费']});
  expect(metricExcerpt(report,points[1])).toMatchObject({before:'乙报价',after:'，含运费',terms:[],pendingTerms:['含运费']});
  expect(metricExcerpt({...report,sources:[source,source]},points[0])).toBeUndefined();
  expect(metricExcerpt({...report,sources:[{...source,text:'修改后'}]},points[1])).toBeUndefined();
});

function inspectTerms(text:string, occurrence=0, truncated=false) {
  const source = {id:'S1',text,sensitive:false,layer:'选中' as const,truncated};
  const report:Report = {key:'',summary:'',question:'',disagreement:'',sourceHash:'',models:[],rows:[],sources:[source]};
  const hit = [...text.matchAll(/\d+元/g)][occurrence];
  const point = {ref:'S1',label:hit[0],indices:[0],quote:text,value:parseFloat(hit[0]),
    caption:{before:'',amount:hit[0],after:''},location:{start:hit.index!,text:hit[0]}};
  return metricExcerpt(report,point);
}

it.each([0,1])('does not assign trailing fees to either price in a list (%i)',i=>{
  expect(inspectTerms('甲报价120元，乙报价80元，含安装费。',i)).toMatchObject({terms:[],pendingTerms:['含安装费']});
});

it('keeps repeated amounts distinct and preserves exclusions and dates verbatim',()=>{
  const text = '甲1月报价80元不含安装费，乙2月报价80元含运费，税费另计。';
  expect(inspectTerms(text)).toMatchObject({terms:['1月','不含安装费'],pendingTerms:['税费另计']});
  expect(inspectTerms(text,1)).toMatchObject({terms:['2月','含运费'],pendingTerms:['税费另计']});
});

it('does not bind a fee to the first amount when the same clause contains another amount',()=>{
  expect(inspectTerms('报价80元或90元不含税费')).toMatchObject({terms:[],pendingTerms:['不含税费']});
});

it('keeps a partial excerpt separate from conditions beyond omissions',()=>{
  expect(inspectTerms('不含税【中间省略】报价80元，另收运费…',0,true)).toMatchObject({
    terms:[],pendingTerms:['另收运费'],partial:true,
  });
});

it('keeps different warnings on their own rows and ordinary values unmarked',()=>{
  const plain = inspectTerms('报价80元');
  const partial = inspectTerms('报价80元',0,true);
  const both = inspectTerms('报价90元，含运费',0,true);
  expect(metricHints([plain,partial,both,undefined])).toEqual({
    common:'',rows:['','资料节选','条件归属待核对 · 资料节选','原文位置待核对'],
  });
  expect(metricHints([partial,partial]).common).toBe('资料节选');
  expect(metricHints([]).common).toBe('');
});

it('按编号所在位置提取相同报价，过期位置不回退到第一次出现',()=>{
  const text='甲报价100元。乙报价100元。丙报价80元。';
  const quotes=['报价100元','报价80元'];
  const starts=[text.lastIndexOf(quotes[0]),text.indexOf(quotes[1])];
  const result=analyze(text,quotes,false,undefined,starts);
  expect(result.charts[0][1][0].location.start).toBe(text.lastIndexOf('100'));
  const stale=analyze('新增'+text,quotes,false,undefined,starts);
  expect(stale.charts).toHaveLength(0);
  expect(stale.notes[0].reason).toBe('编号位置未通过复核');
});
