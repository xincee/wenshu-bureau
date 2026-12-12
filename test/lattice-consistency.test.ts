import { it, expect } from 'vitest';
import { summaryWarnings } from '../src/core/lattice-consistency';

it.each([
  ['无法确认对方是否已付款', '对方未付款', true],
  ['无法证明对方已完成支付。', '材料显示对方未完成支付，但无法证明对方已付款。', true],
  ['无法确认对方是否付款', '对方已付款', true],
  ['第一批未通过验收', '第一批已验收通过', true],
  ['第一批未通过验收', '第二批已验收通过', false],
  ['对方已付款', '对方未到账', false],
  ['对方已付款', '无法确认对方未付款', false],
  ['对方已付款', '如果对方未付款，暂停发货', false],
  ['对方已付款', '对方未付款？', false],
  ['未收到银行到账记录', '银行已到账', false],
  ['对方已付款', '对方已完成支付', false],
])('compares %s against %s', (judgment, summary, flagged) => {
  expect(summaryWarnings([{ judgment }], summary).length > 0).toBe(flagged);
});
it('distinguishes conflict from a cautious second opinion', () => {
  const check = (judgment: string) => summaryWarnings([{ judgment }, { judgment: '设备已交付' }], '设备已交付');
  expect(check('设备尚未交付')[0]).toContain('存在分歧');
  expect(check('无法证明设备已交付')).toEqual([]);
});
