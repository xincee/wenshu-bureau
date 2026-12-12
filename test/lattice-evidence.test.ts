import { expect, it } from 'vitest';
import { datedSources, verifyCitations, citationOverview } from '../src/core/lattice-evidence';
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
    lenses
      .slice(0, 2)
      .map((m) => ({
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
