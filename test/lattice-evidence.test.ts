import { expect, it } from 'vitest';
import { findingQuotes, citedDates, evidenceGrid, timelineGroups, citationContexts, reviewFinding, datedSources, verifyCitations, citationOverview } from '../src/core/lattice-evidence';
import { verifyRows } from '../src/core/lattice-service';
import { lenses, type Material } from '../src/core/lattice';
const sources: Material[] = [
  { id: 'S1', layer: '问题', text: '是否定于12月31日上线？', sensitive: false },
  { id: 'S2', layer: '选中', text: '[便签] 新品原计划12月18日上线，必须先拿到检测报告。', sensitive: false },
  { id: 'S3', layer: '关联', text: '[便签] 检测机构通知报告推迟至12月22日。', sensitive: false },
  { id: 'S4', layer: '选中', text: '推广广告预订12月18日，最迟12月14日可免费改期。', sensitive: false },
];
it('matches model output containing multiple source numbers and separate quotations', () => {
  const quote = sources
    .slice(1)
    .map((s) => s.text.replace('] ', ']'))
    .join('\n');
  expect(verifyCitations('S2,S3,S4', quote, sources).citations).toHaveLength(3);
  expect(verifyCitations('S2,S3', quote, sources).citations).toHaveLength(0);
  expect(verifyCitations('S1', sources[0].text, sources).invalid).toBe(1);
  expect(verifyCitations('S3', '新品原计划12月18日上线', sources).invalid).toBe(1);
});
it('flags partial results and does not count one source as independent support', () => {
  const rows = verifyRows(
    lenses.slice(0, 2).map((m) => ({
      model: m.id,
      ref: 'S2、S3',
      quote: '新品原计划12月18日上线\n没有这句话',
      judgment: '存在延期风险',
    })),
    lenses.slice(0, 2),
    sources,
  );
  expect(rows[0].evidence).toBe('部分匹配');
  expect(rows[0].citations).toHaveLength(1);
  expect(citationOverview(rows)).toContain('共用 S2');
});
it('separates unknown years, preserves same-day evidence and excludes questions and invalid dates', () => {
  const dates = datedSources([
    ...sources,
    { ...sources[1], text: '2026-02-29、2024-02-29、13月1日、2月31日、2026年2月29日' },
  ]);
  expect(dates.map((d) => d.date)).toEqual(['12月14日', '12月18日', '12月18日', '12月22日', '2024-02-29']);
});
it('keeps opposing quotations separate and asks for actual launch evidence', () => {
  const row = {
    model: lenses[0].id, judgment: '新品已经上线', ref: 'S2', quote: '新品原计划12月18日上线',
    counterRef: 'S3', counterQuote: '报告推迟至12月22日',
  };
  const analyze = (change = {}) => verifyRows([{ ...row, ...change }], lenses.slice(0, 1), sources)[0];
  expect(analyze().counterCitations).toEqual([{ ref: 'S3', quote: row.counterQuote }]);
  expect(reviewFinding(analyze()).join('')).toMatch(/正反引文并存.*实际执行/);
  expect(analyze({ counterQuote: '虚构的反例' }).counterCitations).toEqual([]);
  expect(analyze({ counterRef: 'S2', counterQuote: row.quote }).counterCitations).toEqual([]);
  expect(reviewFinding(analyze({ quote: '' })).join('')).toContain('缺少支持引文');
  expect(reviewFinding(analyze({ counterRef: 'S2', counterQuote: '必须先拿到检测报告' })).join('')).toContain('同一资料');
});
it('prompts for dependencies when a judgment infers conflict from the same day', () => {
  const [row] = verifyRows([{
    model: lenses[0].id, judgment: '广告与上线同日导致冲突', ref: 'S2,S4',
    quote: '新品原计划12月18日上线\n推广广告预订12月18日',
  }], lenses.slice(0, 1), sources);
  expect(reviewFinding(row).join('')).toContain('核对依赖关系');
  expect(reviewFinding({ ...row, judgment: '广告与上线同日' })).toEqual([]);
});
it('groups repeated excerpts across cards and opposing views without merging numeric boundaries', () => {
  const [row] = verifyRows([{ model: lenses[0].id, judgment: '上线依赖报告', ref: 'S2', quote: '必须先拿到检测报告' }], lenses.slice(0, 1), sources);
  const overview = citationOverview([row, {
    ...row, model: lenses[1].id,
    citations: [{ ref: 'S3', quote: '编号 1 23' }, { ref: 'S4', quote: '编号 123' }],
    counterCitations: [{ ref: 'S5', quote: '必须先拿到\n检测报告' }],
  }]);
  expect(overview).toContain('4 个资料编号 · 3 段不同引文');
  expect(overview).toContain('S2、S5 存在相同引文');
  expect(overview).not.toContain('S3、S4');
});
it('rejects invented amounts and joined words while allowing Chinese line wrapping', () => {
  const sample = [{ ...sources[1], text: '编号 1 23，not able，检测\n报告出具' }];
  expect(verifyCitations('S2', '编号 123', sample).invalid).toBe(1);
  expect(verifyCitations('S2', 'notable', sample).invalid).toBe(1);
  expect(verifyCitations('S2', '检测报告出具', sample).invalid).toBe(0);
});
it.each([
  ['金额16500元', '6500元'], ['合同价6500.75元', '合同价6500'], ['降幅12.5%', '降幅12.5'],
  ['增量−6500元', '6500元'], ['总计16,500元', '500元'], ['尚未批准本次上线', '批准本次上线'],
  ['没有正式批准上线', '正式批准上线'], ['不得提前开售', '提前开售'],
])('rejects a misleading excerpt from %s', (text, quote) => {
  const sample = [{ ...sources[1], text }];
  expect(verifyCitations('S2', quote, sample).invalid).toBe(1);
  expect(verifyCitations('S2', text, sample).invalid).toBe(0);
});
it('locates repeated text and identifies the occurrence with a missing negation', () => {
  const text = '昨日未批准本次上线。今日批准本次上线。';
  const quote = '批准本次上线';
  expect(citationContexts(text, quote).map((m) => m.warning)).toEqual(['前文含否定或限制词', '']);
  expect(verifyCitations('S2', quote, [{ ...sources[1], text }]).invalid).toBe(0);
});
it('groups equivalent dates and calculates calendar gaps across leap days and years', () => {
  const [full, partial] = timelineGroups(datedSources([
    { ...sources[1], text: '计划2024年2月28日上线。2024-03-01已发布。12月8日未完成。' },
    { ...sources[2], text: '2024年3月1日已完成。2023-12-31。2月29日。0000-01-01。' },
  ]));
  expect(full.days.map((d) => d.gap)).toEqual([null, 59, 2]);
  expect(full.days[2].events.map((e) => e.ref)).toEqual(['S2', 'S3']);
  expect(full.days[1].events[0].kind).toBe('计划');
  expect(full.days[2].events.map((e) => e.kind)).toEqual(['实际', '实际']);
  expect(partial.days.map((d) => d.gap)).toEqual([null, null]);
  expect(partial.days[1].events[0].kind).toBe('待辨别');
});
it('separates opposing excerpts within one perspective from reuse across perspectives', () => {
  const models = lenses.slice(0, 3);
  const rows = verifyRows([
    { model: models[0].id, judgment: '新品可按期上线', ref: 'S2', quote: '新品原计划12月18日上线', counterRef: 'S2', counterQuote: '必须先拿到检测报告' },
    { model: models[1].id, judgment: '可以跳过检测', counterRef: 'S2', counterQuote: '必须先拿到检测报告' },
    { model: models[2].id, judgment: '日期已经确定', ref: 'S1', quote: sources[0].text },
  ], models, sources);
  rows[0].citations.push(rows[0].citations[0]);
  const grid = evidenceGrid(rows, sources);
  expect(grid.materials.map((m) => m.id)).toEqual(['S2', 'S3', 'S4']);
  expect(grid.materials[0].cells.map((c) => c.label)).toEqual(['正反并存', '反向', '未引用']);
  expect(grid.materials[0].cells[0].support).toHaveLength(1);
  expect(grid.shared).toBe(1);
  expect(grid.unused).toBe(2);
  expect(grid.unsupported).toEqual([models[1].id, models[2].id]);
});
it('keeps unused rows and last-column evidence in a dense evidence grid', () => {
  const many = Array.from({ length: 96 }, (_, i) => ({ ...sources[1], id: 'S' + (i + 1) }));
  const rows = verifyRows([{ model: lenses.at(-1)!.id, judgment: '上线依赖检测报告', ref: 'S96', quote: '必须先拿到检测报告' }], lenses, many);
  const grid = evidenceGrid(rows, many);
  expect(grid.unused).toBe(95);
  expect(grid.materials.at(-1)?.cells.at(-1)?.label).toBe('支持');
});
it('recovers one uniquely quoted card from a list of IDs as partial evidence only', () => {
  const quote = '[便签]\n检测机构通知报告推迟至12月22日。';
  const row = { model: lenses[0].id, judgment: '上线时间有风险', ref: 'S2,S3,S4', quote };
  const [result] = verifyRows([row], lenses.slice(0, 1), sources);
  expect(result.citations).toEqual([{ ref: 'S3', quote }]);
  expect(result.evidence).toBe('部分匹配');
  expect(verifyCitations('S2,S4', quote, sources).citations).toEqual([]);
  const copy = { ...sources[2], id: 'S5' };
  expect(verifyCitations('S3,S5', quote, [...sources, copy]).citations).toEqual([]);
  expect(verifyCitations('S2,S3', '新品原计划12月18日上线。检测机构通知报告推迟至12月22日。', sources).citations).toEqual([]);
});
it('treats an echoed text field as partial only when the quote key is missing and the source matches', () => {
  const row = { model: lenses[0].id, judgment: '报告是上线的必要条件', ref: 'S2', text: '必须先拿到检测报告' };
  const verify = (update: object) => verifyRows([{ ...row, ...update }], lenses.slice(0, 1), sources)[0];
  expect(verify({}).evidence).toBe('部分匹配');
  expect(verify({ ref: 'S3' }).citations).toHaveLength(0);
  expect(verify({ quote: '编造的原文' }).citations).toHaveLength(0);
  expect(verify({ quote: '' }).citations).toHaveLength(0);
});

it('keeps planned, rescheduled, cancelled and completed events distinct', () => {
  const text = '计划2026年12月30日交付。交付推迟至2027-01-03。2027-01-04会议已取消。2027-01-05已交付。';
  expect(datedSources([{ ...sources[1], text }]).map(e => e.kind)).toEqual(['计划','延期','取消','实际']);
});

it('uses unique supporting and counter quotes, separates undated years and ignores unquoted and repeated dates', () => {
  const quote = '计划2026年12月30日交付';
  const counterQuote = '2027-01-03交付延期';
  const extra = '1月5日已完成验收';
  const repeated = '2月2日会议取消';
  const file = { ...sources[1], text: ['📅', extra, counterQuote, quote, repeated, repeated, '3月1日内部备注'].join('。') };
  const rows = verifyRows([{model:lenses[0].id, judgment:'检查排期', ref:file.id, quote, counterRef:file.id, counterQuote}], lenses.slice(0,1), [file]);
  rows[0].citations.push(...[quote, repeated, extra, '3月1日不存在', '2026年12月30'].map(q => ({ref:file.id,quote:q})));
  const events = citedDates({rows, sources: [sources[0], file]});
  expect(events.map(e => e.date)).toEqual(['2026年12月30日','2027-01-03','1月5日']);
  expect(events[2].year).toBe(0);
  for (const event of events) expect(file.text.slice(event.start, event.start + event.date.length)).toBe(event.date);
});
it.each(['未延期','是否取消','拟取消','计划取消','可能推迟','并非已交付','取消后已完成'])('does not assert ambiguous event status %s', phrase => {
  expect(datedSources([{ ...sources[1], text:'2027-01-04' + phrase }])[0].kind).toBe('待辨别');
});

it('同源正反引文分别定位，重复、否定和失效引文不猜位置', () => {
  const source = {...sources[1], text:'📁检测通过。检测\n通过。报告延期四天。未批准上线计划。'};
  const cite = (quote:string) => ({ref:source.id,quote});
  const choices = findingQuotes({citations:['检测通过','报告延期四天','报告延期四天','批准上线计划','不存在的句子'].map(cite),
    counterCitations:[cite('报告延期四天')]}, source);
  expect(choices.map(q => q.location?.start)).toEqual([undefined,source.text.indexOf('报告'),undefined,undefined,source.text.indexOf('报告')]);
  expect(choices[0].reason).toContain('2 处');
  expect(choices[4].direction).toBe('反向');
});

it('keeps ordinary analysis isolated and flags reused or malformed grid counterevidence', () => {
  const primary = {model:lenses[0].id, judgment:'上线节点待核实', ref:'S2', quote:'必须先拿到检测报告'};
  const other = {ref:'S3', quote:'检测机构通知报告推迟至12月22日'};
  const grid = (update:object) => verifyRows([{...primary,...update}],lenses.slice(0,1),sources)[0];
  const supplement = {extraSupport:[other], extraCounter:[{ref:'S4',quote:'最迟12月14日可免费改期'}]};
  expect(grid(supplement).citations).toHaveLength(2);
  expect(grid({extraSupport:[other],extraCounter:[other]})).toMatchObject({evidence:'部分匹配', counterCitations:[]});
  expect(grid({counterRef:'S9', counterQuote:'杜撰的资料'}).evidence).toBe('部分匹配');
  const normal = verifyRows([{...primary,...supplement}],lenses.slice(0,1),sources,null,'ordinary')[0];
  expect(normal).toEqual(grid({}));
});

it('flags a local retry that infers abnormal funds from missing payment records', () => {
  const [row] = verifyRows([{model:lenses[0].id, judgment:'本项目尚无银行到账记录，提示资金流向异常。',
    ref:'S2', quote:'本项目尚无银行到账记录'}], lenses.slice(0,1), [{...sources[1],text:'本项目尚无银行到账记录。'}]);
  expect(row.evidence).toBe('原文匹配');
  expect(reviewFinding(row).join('')).toContain('不能证明资金异常');
  expect(reviewFinding({...row,judgment:'无法确认是否已付款'})).toEqual([]);
});

it('按输入编号区分正反引用、未引用、无正文与待复核，不把无效引用算成支持',()=>{
  const materials:Material[]=Array.from({length:6},(_,i)=>({...sources[1],id:'S'+(i+1),text:'预算审批已完成。'}));
  materials[5].fileScope='unavailable';
  const cite=(ref:string)=>({ref,quote:'预算审批已完成'});
  const grid=evidenceGrid([{model:'a',judgment:'待检查',evidence:'原文匹配',counter:'',check:'',
    citations:[cite('S1'),cite('S2'),cite('S6'),{ref:'S5',quote:'其他资料'}],counterCitations:[cite('S2'),cite('S3')]}],
    [...materials,{...materials[0],id:'Q',layer:'问题'},{...materials[0],id:'M',layer:'自定义模型'}]);
  expect(grid.materials.map(m=>m.role)).toEqual(['仅支持','正反均有','仅反向','未引用','需复核','无可用正文']);
  expect(grid.unused).toBe(1);
  expect(grid.groups.flatMap(g=>g.refs).sort()).toEqual(materials.map(m=>m.id));
  expect(grid.materials[4].cells[0].support).toEqual([]);
  expect(grid.materials[5].used).toBe(0);
});
