import { expect, it } from 'vitest';
import { lensCost, matchLenses, selectLenses } from '../src/core/lattice-match';
import type { Lens, Material } from '../src/core/lattice';

const model: Lens = {
  id: 'm1', name: '库存周转法', method: '核对库存周转天数', limit: '缺少发票时暂停',
  version: 1, source: '项目 1', proofs: [{
    project: 1, card: 'a', local: true, digest: 'digest', label: 'a', quote: '保密报价材料', stance: '定义',
  }],
};
const input: Material = { id: 'S1', text: '仓库库存周转天数偏高', layer: '选中', sensitive: false };
it('explains selected material matches without considering proofs, usage limits or suspended models', () => {
  const matches = matchLenses([model, { ...model, id: 'm2', warning: '失效' }], [input]);
  expect(matches).toHaveLength(1);
  expect(matches[0].reasons).toEqual([{ ref: 'S1', term: '库存周转天数' }]);
  expect(matchLenses([model], [{ ...input, text: '保密报价材料，缺少发票时暂停' }])).toEqual([]);
  expect(matchLenses([model], [{ ...input, layer: '问题' }])).toEqual([]);
  expect(matchLenses([model], [])).toEqual([]);
});
it('respects cloud opt-in, local opt-out, cross-project selection and the exact budget', () => {
  const matches = matchLenses([model], [input]);
  const cost = lensCost(model);
  const plan = (local: boolean, budget: number, overrides = new Map<string, boolean>()) =>
    selectLenses([model], matches, local, budget, overrides);
  expect(plan(true, cost)).toMatchObject({ automatic: ['m1'], remaining: 0 });
  expect(plan(true, cost - 1)).toMatchObject({ ids: [], skipped: ['m1'] });
  expect(plan(true, cost, new Map([['m1', false]])).ids).toEqual([]);
  expect(plan(false, cost).ids).toEqual([]);
  expect(plan(false, cost, new Map([['m1', true]])).ids).toEqual(['m1']);
  const other = { ...model, proofs: undefined };
  expect(selectLenses([other], matchLenses([other], [input]), true, cost, new Map()).ids).toEqual([]);
});
it('deduplicates equivalent methods and caps automatic selection at two', () => {
  const models = [model, { ...model, name: '存货法', id: 'duplicate', method: model.method + '。' },
    { ...model, name: '盘点法', id: 'm2', method: '评估库存积压' },
    { ...model, name: '供应法', id: 'm3', method: '对照供应链节点' }];
  const matches = matchLenses(models, [{ ...input, text: input.text + '，库存积压，供应链节点' }]);
  expect(matches).toHaveLength(3);
  expect(selectLenses(models, matches, true, 1000, new Map()).automatic).toHaveLength(2);
});
