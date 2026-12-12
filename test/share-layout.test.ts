import { it, expect } from 'vitest';
import { sharePages } from '../src/core/share-layout';
import type { SharePart } from '../src/core/project-share';

const card = (id: number): SharePart => ({ id, text: '内容' + id, label: '便签 · ' + id, sensitive: false });

it('draws only selected endpoints, isolated notes and reviewed edge labels', () => {
  const parts: SharePart[] = [
    card(1), card(2), card(3),
    { ...card(4), endpoints: [1, 2], arrow: '↔', link: '对照' },
    { ...card(5), endpoints: [2, 6], link: 'excluded' },
  ];
  const [rows] = sharePages(parts);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ left: { text: '内容1' }, right: { text: '内容2' }, arrow: '↔', link: '对照' });
  expect(rows[1].left.text).toBe('内容3');
  expect(JSON.stringify(rows)).not.toContain('excluded');
});
it('paginates long selections and marks review status even after truncation', () => {
  const parts = Array.from({ length: 13 }, (_, i) => card(i));
  parts[0] = { ...card(0), label: '思维格栅 · 1', text: '资料'.repeat(300) + '待复核' };
  const pages = sharePages(parts);
  expect(pages.map(p => p.length)).toEqual([6, 1]);
  expect(pages[0][0].left.review).toBe(true);
  expect(pages[0][0].left.text.endsWith('…')).toBe(true);
  expect(pages[1][0].left.text).toBe('内容12');
  expect(() => sharePages(Array.from({ length: 241 }, (_, i) => card(i)))).toThrow(/仅导出文字/);
});
