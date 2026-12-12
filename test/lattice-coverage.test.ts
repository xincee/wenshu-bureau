import { expect, it } from 'vitest';
import { analysisCoverage, reviewedSummary, usableJudgment } from '../src/core/lattice-coverage';
import { lenses, reportText, type Material } from '../src/core/lattice';
import { verifyRows } from '../src/core/lattice-service';

const models = lenses.slice(0, 3);
const sources: Material[] = [{ id: 'S1', layer: '选中', text: '先获得检测报告才能上线', sensitive: false }];
const raw = models.map(({ id }, i) => ({
  model: id, judgment: ['报告是上线条件', '可申请调整上线日期', '未按时送检可能延误'][i],
  ref: 'S1', quote: '先获得检测报告',
}));
const review = (input: unknown[]) => reviewedSummary(models, verifyRows(input, models, sources), '全部认同', '没有分歧');

it('counts only requested perspectives and keeps a fully cited summary', () => {
  const result = review([...raw, { ...raw[0], model: 'unexpected' }]);
  expect(result.coverage).toMatchObject({ requested: 3, answered: 3, distinct: 3, supported: 3, complete: true });
  expect(result.summary).toBe('全部认同');
});
it('rejects a duplicated perspective without picking a preferred answer', () => {
  const conflict = { ...raw[0], judgment: '无需报告即可上线' };
  const result = review([conflict, ...raw]);
  expect(result).toEqual(review([...raw, conflict]));
  expect(result.coverage).toMatchObject({ answered: 2, supported: 2, complete: false });
  expect(result.disagreement).toContain('同一视角多次返回');
  expect(result.summary).not.toContain('全部认同');
});
it('identifies duplicates across perspectives but preserves meaningful number differences', () => {
  const rows = verifyRows(raw, models, sources);
  rows[0].judgment = '预算 １００ 元。';
  rows[1].judgment = '预算 100 元';
  rows[2].judgment = '预算 -100 元';
  const result = analysisCoverage(models, rows);
  expect(result.distinct).toBe(2);
  expect(result.notes).toEqual(['判断文字重复 · 前置条件、竞争性假设']);
});
it('keeps missing answers out of support counts even if a quote is attached', () => {
  const input = [raw[0], { ...raw[1], judgment: '事实。', check: '发出确认函' }];
  const result = review(input);
  expect(verifyRows(input, models, sources)[1]).toMatchObject({ citations: [], check: '需人工复核' });
  expect(result.coverage).toMatchObject({ answered: 1, supported: 1, distinct: 1 });
  expect(result.disagreement).toContain('竞争性假设、失败预演');
  expect(usableJudgment('针对该视角写一条具体、可验证的完整判断，至少十字')).toBe(false);
});
it('applies coverage checks to previously saved reports and flags partial citations', () => {
  const rows = verifyRows([...raw.slice(0, 2), { ...raw[2], ref: 'S1,S9', quote: '先获得检测报告\n虚构资料' }], models, sources);
  const text = reportText({ models, rows, sources, key: 'k', question: '排期', sourceHash: 's',
    summary: '未经核查的共识', disagreement: '都同意' });
  expect(text).toContain('部分引文未匹配');
  expect(text).not.toContain('未经核查的共识');
  expect(text).not.toContain('都同意');
});

it('rejects template text, unsupported payment and schedule claims in a replacement summary', async () => {
  const {verifySynthesis} = await import('../src/core/lattice-synthesis');
  const items = ['本项目尚无银行到账记录','原计划周五上线','报告已交付'].map((text,i) =>
    ({id:'S'+i,text,layer:'选中' as const,sensitive:false}));
  const evidence = verifyRows(models.map((m,i)=>({model:m.id,judgment:items[i].text,ref:items[i].id,quote:items[i].text})),models,items);
  const check = (summary:string,disagreement='请查银行交易流水') =>
    verifySynthesis({summary,disagreement},evidence,models,items);
  for (const text of ['对方未付款','对方已经付款','资金流向异常','产品已经延期','产品已上线','综合判断']) expect(()=>check(text)).toThrow();
  expect(()=>check('情况待核实','仍待核查的具体问题')).toThrow();
  expect(() => check('无法确认对方是否已付款。','本项目尚无银行到账记录，提示资金流向异常。')).toThrow(/资金异常/);
  expect(check('报告已交付。')).toMatchObject({summary:'报告已交付。'});
  expect(check('无法确认对方是否已付款。')).toMatchObject({summary:'无法确认对方是否已付款。'});
});

it('links rejected synthesis to matching judgments or all relevant evidence without guessing', async () => {
  const {verifySynthesis,SynthesisConflict} = await import('../src/core/lattice-synthesis');
  const inspect = (notes:string[], judgments:string[],summary:string) => {
    const items = notes.map((text,i) => ({id:'S'+(i+1),text,layer:'选中' as const,sensitive:false}));
    const rows = verifyRows(models.map((m,i)=>({model:m.id,judgment:judgments[i],ref:items[i].id,quote:notes[i]})),models,items);
    try {
      verifySynthesis({summary,disagreement:'需复核记录日期'},rows,models,items);
      throw Error('expected conflict');
    } catch (error) {
      if (!(error instanceof SynthesisConflict)) throw error;
      return error.issue;
    }
  };
  const payment = ['已发付款通知','尚无银行到账记录','项目档案需要复核'];
  expect(inspect(payment,['通知不能证明付款','提示资金流向异常','补充项目材料'],'资金流向异常'))
    .toMatchObject({kind:'payment',match:'judgment',indices:[1]});
  expect(inspect(payment,['通知不能证明付款','不能证明资金流向异常','补充项目材料'],'资金流向异常'))
    .toMatchObject({kind:'payment',match:'evidence',indices:[0,1]});
  expect(inspect(['计划周五上线','预计周六交付','其他记录缺失'],['可能已延期','产品已经延期','核对日期'],'项目已延期'))
    .toMatchObject({kind:'schedule',match:'judgment',indices:[0,1]});
  expect(inspect(['验收纪要写明：本批设备已通过验收','同批设备的复核记录写明：本批设备未通过验收','签发日期缺失'],
    ['查验验收记录','查验复核结论','核对签发日期'],'本批设备已通过验收'))
    .toMatchObject({kind:'conflict',indices:[0,1]});
});
