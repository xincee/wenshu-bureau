import { expect, it } from 'vitest';
import type { Material } from '../src/core/lattice';
import { withdrawalIssues } from '../src/core/lattice-withdrawal';

const quote = '2026年3月4日，乙方正式修订报价单编号 B-02，金额90元';
const notice = '2026-03-05，撤回乙方报价单编号 B-02';
function pair(a: string, b: string): Material {
  return { id: 'S2', text: ['甲方报价单 A-01', a, b].join('\n【中间省略】\n'),
    layer: '选中', fileScope: 'focused', focusAt: 1400, compareAt: 2800, sensitive: true };
}
it('checks the explicit target rather than the notice ID, amount or window order', () => {
  expect(withdrawalIssues([pair(quote, notice)])).toEqual([]);
  expect(withdrawalIssues([pair('撤回通知编号 N-99，' + notice, quote)])).toEqual([]);
  expect(withdrawalIssues([pair(quote, '2026-03-05，乙方撤回通知编号 B-02，撤回该报价')])[0].note).toContain('报价编号不明确');
  expect(withdrawalIssues([pair(quote, '乙方更新报价90元')])).toEqual([]);
  expect(withdrawalIssues([{ ...pair(quote, '撤回该报价'), compareAt: undefined }])).toEqual([]);
});
it.each([
  ['2026-03-05，撤回甲方报价单编号 A-01', '报价编号不同、报价对象不同'],
  ['2026-03-05，撤回甲方报价单编号 B-02', '报价对象不同'],
  ['2026-03-05，撤回乙方报价单编号 B-020', '报价编号不同'],
  ['2026-03-05，撤回该报价', '对象信息不足'],
  ['2026-03-03，撤回乙方报价单编号 B-02', '日期早于'],
  ['2026-02-30，撤回乙方报价单编号 B-02', '日期缺失'],
  ['3月5日，撤回乙方报价单编号 B-02', '日期缺失'],
  ['2026-03-05，拟撤回乙方报价单编号 B-02', '撤回状态需确认'],
  ['2026-03-05，未撤回乙方报价单编号 B-02', '撤回状态需确认'],
  [notice + '。另行撤回旧单', '多条报价或撤回记录'],
])('flags ambiguous or conflicting withdrawal %s and preserves jump targets', (text, reason) => {
  const source = pair(text, quote);
  const [issue] = withdrawalIssues([source]);
  expect(issue.note).toContain(reason);
  expect(issue.spans[0].text).toBe(quote);
  for (const span of issue.spans) expect(source.text.slice(span.start, span.start + span.text.length)).toBe(span.text);
});
