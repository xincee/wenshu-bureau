import { expect, it } from 'vitest';
import { indexPassages, resolvePassage } from '../src/core/lattice-passages';
import { lenses, type Material } from '../src/core/lattice';
import { verifyRows } from '../src/core/lattice-service';

const sources: Material[] = [
  { id: 'S1', layer: '问题', text: '是否已经批准？', sensitive: false },
  { id: 'S3', layer: '选中', text: '[便签]\n报价为16,500.25元。若报告未到，\n不得提前开售。', sensitive: false },
  { id: 'S4', layer: '关联', text: '已经批准提前开售。', sensitive: false },
];
const passages = indexPassages(sources)!;
it('preserves original source IDs, decimals, line breaks, conditions and negations', () => {
  expect(passages.map(({id,ref,quote})=>({id,ref,quote}))).toEqual([
    { id: 'S3.1', ref: 'S3', quote: '报价为16,500.25元。' },
    { id: 'S3.2', ref: 'S3', quote: '若报告未到，\n不得提前开售。' },
    { id: 'S4.1', ref: 'S4', quote: '已经批准提前开售。' },
  ]);
});
it('rejects unselected, malformed, question and out-of-range IDs as well as contradictory quotes', () => {
  for (const ref of ['S1.1', 'S2.1', 'S3.0', 'S3.3', 'S4.2', 'S3', 'S3.1,S2.2', 'S3.1,S3.1', 3, null]) {
    expect(resolvePassage(ref, undefined, passages, sources).citations).toEqual([]);
  }
  expect(resolvePassage('S3.1', passages[2].quote, passages, sources).invalid).toBe(1);
  expect(resolvePassage('S3.1', '', passages, sources.slice(2)).invalid).toBe(1);
});
it('reconstructs both directions and flags an invalid or reused counter ID', () => {
  const row = { model: lenses[0].id, judgment: '需核实开售条件', ref: 'S3.2', counterRef: 'S4.1' };
  const verify = (change: object) => verifyRows([{ ...row, ...change }], lenses.slice(0, 1), sources, passages)[0];
  expect(verify({})).toMatchObject({ citations: [{ ref: 'S3', quote: passages[1].quote }],
    counterCitations: [{ ref: 'S4', quote: passages[2].quote }], evidence: '原文匹配' });
  const multi = verify({ ref: 'S3.1, S3.2' });
  expect(multi.evidence).toBe('部分匹配');
  expect(multi.citations.map((c) => c.quote)).toEqual(passages.slice(0, 2).map((p) => p.quote));
  expect(verify({ counterRef: 'S3.2' }).evidence).toBe('部分匹配');
  expect(verify({ counterRef: 'S8.1' }).evidence).toBe('部分匹配');
  expect(verify({ ref: 'S9.9' }).evidence).toBe('证据不足');
});
it('falls back instead of cutting long or incomplete source text into numbered fragments', () => {
  expect(indexPassages([{ ...sources[1], truncated: true }])).toBeNull();
  expect(indexPassages([{ ...sources[1], text: '甲'.repeat(301) }])).toBeNull();
  expect(indexPassages([{ ...sources[1], text: '资料内容。'.repeat(25) }])).toBeNull();
});

it('checks supplemental passages separately and keeps only authorized, distinct original sentences', () => {
  const row = { model:lenses[0].id, judgment:'开售审批与限制条件需同时核实', ref:'S3.1',
    extraSupport:[{ref:'S3.2'}], counterRef:'S4.1' };
  const check = (update:object) => verifyRows([{...row,...update}], lenses.slice(0,1), sources, passages)[0];
  expect(check({})).toMatchObject({evidence:'原文匹配', citations:[
    {ref:'S3',quote:passages[0].quote},{ref:'S3',quote:passages[1].quote}],
    counterCitations:[{ref:'S4',quote:passages[2].quote}]});
  for (const bad of [null, {ref:'S1.1'}, {ref:'S2.1'}, {ref:'S3.1'}, {ref:'S3.2'},
    {ref:'S3.1,S4.1'}, {ref:'S4.1',quote:'杜撰的批准记录'}]) {
    const partial = check({extraSupport:[{ref:'S3.2'}, bad]});
    expect(partial.evidence).toBe('部分匹配');
    expect(partial.citations).toEqual(check({}).citations);
  }
  expect(check({extraCounter:[{ref:'S3.2'}]})).toMatchObject({evidence:'部分匹配',
    counterCitations:[{ref:'S4',quote:passages[2].quote}]});
  expect(check({extraCounter:'S3.1'}).evidence).toBe('部分匹配');
  expect(check({extraSupport:[{ref:'S3.2'},{ref:'S4.1'},{ref:'S1.1'}],counterRef:''}).evidence).toBe('部分匹配');
  expect(check({ref:'S2.1',extraSupport:[{ref:'S1.1'}]}).evidence).toBe('证据不足');
});

it('checks compact local arrays against the authorized passage index without repairing mixed formats', () => {
  const row = {model:lenses[0].id, judgment:'开售条件仍需确认', refs:['S3.1','S3.2'], against:['S4.1']};
  const verify = (change:object) => verifyRows([{...row,...change}], lenses.slice(0,1), sources, passages)[0];
  expect(verify({})).toMatchObject({evidence:'原文匹配',citations:[
    {ref:'S3',quote:passages[0].quote},{ref:'S3',quote:passages[1].quote}],
    counterCitations:[{ref:'S4',quote:passages[2].quote}]});
  for (const invalid of ['S2.1','S1.1','S3.0','S3.2','S3.1,S4.1',{},null]) {
    const result = verify({refs:['S3.2',invalid]});
    expect(result.evidence).toBe('部分匹配');
    expect(result.citations).toEqual([{ref:'S3',quote:passages[1].quote}]);
  }
  for (const change of [{against:['S3.2']},{against:null},{against:'S4.1'},{quote:'伪造内容'},
    {ref:'S4.1'}, {refs:['S3.1','S3.2','S4.1','S1.1'],against:[]}]) {
    expect(verify(change).evidence).toBe('部分匹配');
  }
  for (const refs of [[],null,undefined,'S3.1',['S3.1,S3.2']]) expect(verify({refs}).evidence).toBe('证据不足');
  expect(verifyRows([row],lenses.slice(0,1),sources,null)[0].citations).toEqual([]);
  expect(verifyRows([row],lenses.slice(0,1),sources,passages,'ordinary')[0].citations).toEqual([]);
});

it('replays the local payment correction and verifies the other views stay intact', async () => {
  const {default:fixture} = await import('./fixtures/lattice-payment-repair.json');
  const {default:original} = await import('./fixtures/lattice-compact.json');
  const {replaceFinding} = await import('../src/core/lattice-coverage');
  const {verifySynthesis,synthesisMessages,SynthesisConflict} = await import('../src/core/lattice-synthesis');
  const materials:Material[] = [
    {id:'S2',layer:'选中',text:'周三向对方发出了付款通知。',sensitive:false},
    {id:'S3',layer:'选中',text:'本项目尚无银行到账记录。',sensitive:false},
  ];
  const models = lenses.slice(0,3);
  const rows = verifyRows(original.unknown.rows,models,materials,indexPassages(materials));
  const initial = {rows,models,sources:materials,question:'能否确认对方已付款？',key:'payment',sourceHash:'payment',
    summary:'',disagreement:''};
  const before = replaceFinding(initial,{...fixture.before,evidence:'原文匹配'});
  synthesisMessages(before.rows,models,materials,12000);
  try {
    verifySynthesis(fixture.rejected,before.rows,models,materials);
    throw Error('expected rejected inference');
  } catch (error) {
    if (!(error instanceof SynthesisConflict)) throw error;
    expect(error.issue).toMatchObject({kind:'payment',indices:[2],match:'judgment'});
  }
  const after = replaceFinding(before,{...fixture.after,evidence:'原文匹配'});
  expect(after.rows.slice(0,2)).toEqual(rows.slice(0,2));
  synthesisMessages(after.rows,models,materials,12000);
  expect(verifySynthesis(fixture.accepted,after.rows,models,materials)).toEqual(fixture.accepted);
});

import {readingChunks} from '../src/core/chunk-reading';
import {citationStart,findingQuotes} from '../src/core/lattice-evidence';
it('编号重复引文定位到实际选中的句子，拒绝过期位置',()=>{
  const quote='验收后支付尾款。';
  const text='[便签]  '+quote+'\n   '+quote;
  const source={...sources[1],text};
  for(const list of [indexPassages([source])!,readingChunks(source,500).flat()]){
    const target=list.at(-1)!;
    const result=resolvePassage(target.id,undefined,list,[source]);
    expect(result.citations[0]).toEqual({ref:source.id,quote,start:text.lastIndexOf(quote)});
    expect(citationStart(text,{quote})).toBeUndefined();
    const saved=JSON.parse(JSON.stringify(result));
    expect(findingQuotes(saved,source)[0].location?.start).toBe(text.lastIndexOf(quote));
    expect(findingQuotes({citations:[{ref:source.id,quote}]},source)[0].reason).toContain('2 处匹配');
    expect(findingQuotes(saved,{...source,text:'前言'+text})[0].location).toBeUndefined();
    expect(resolvePassage(target.id,undefined,[{...target,start:2}],[source]).invalid).toBe(1);
  }
});
it('重复引文不能借用另一处的肯定语境或完整数字通过校验',()=>{
  for(const [prefix,quote] of [['不得','支付尾款。'],['1','200元。']]){
    const source={...sources[1],text:quote+prefix+quote};
    const passage={id:'S3.2',ref:source.id,quote,start:quote.length+prefix.length};
    expect(resolvePassage(passage.id,undefined,[passage],[source]).citations).toEqual([]);
  }
});
