import { describe, expect, it } from 'vitest';
import { analyzeClueFile } from '../src/core/clueai';
import { cleanClueExtract, type ClueExtract } from '../src/core/clue-types';
import { comparisonRows, extractEntries, freightThreshold, inquiry, sourcePrices } from '../src/core/clue-table';
import { revisionChanges, revisionImpact } from '../src/core/clue-revisions';
import { applyClueBatch } from '../src/core/clue-layout';
import type { Decision } from '../src/core/decision';
import { sanitizeItemMeta, type BoardEdge, type BoardItem } from '../src/core/projects';
import type { FileRow } from '../src/core/store';

const file = { id: 1, name: '供方报价.txt', ext: 'txt', mtime: 1, size: 30 } as FileRow;
const quoteA = '供应商：青川\n型号：DX832\n数量：200 只\n含税单价 480 元/只，运费另计。\n收到订金后 25 天出厂。';
const quoteB = '供应商：玉山\n型号：DX832\n数量：200 只\n含税单价 510 元/只，含运费。\n订单确认后 30 天到货。';
function doc(text: string, id: string, fileId: number, reply = false) {
  return { id, name: id, reply, partial: false, entries: extractEntries({ text }, id, id, fileId).entries };
}
async function extract(source: string) {
  return analyzeClueFile('a', file, { text: source }, async () =>
    JSON.stringify({ clues: [{ kind: '交期', text: 'L5' }] })
  );
}
describe('sourced decision comparisons', () => {
  it('prioritizes the question and reads other sections, restores a duplicate line to the right page', async () => {
    const repeated = '使用需经许可。';
    const lines = [
      repeated,
      ...Array.from({ length: 22 }, (_, i) => '第' + i + '段：' + '业务安排'.repeat(12)),
      '仅 DX832 涉及转授权',
      repeated,
    ];
    const calls: string[] = [];
    const result = await analyzeClueFile(
      'a',
      file,
      { text: lines.join('\n'), pageStarts: [1, 0, 24] },
      async (messages) => {
        const { text } = JSON.parse(messages[1].content as string);
        calls.push(text);
        if (!text.includes('转授权')) return '{"clues":[]}';
        const id = text
          .split('\n')
          .find((s: string) => s.endsWith(repeated))
          ?.split(' | ')[0];
        return JSON.stringify({ clues: [{ kind: '条款', text: id }] });
      },
      410,
      'DX832 的转授权条件是什么？'
    );
    expect(calls.length).toBeGreaterThan(1);
    expect(calls[0]).toContain('转授权');
    expect(result.clues[0]).toMatchObject({ page: 3, line: 2, snippet: repeated });
    expect(result.coverage).toMatchObject({ blocks: calls.length, read: calls.length, unavailablePages: [2] });
    expect(cleanClueExtract(result)?.coverage).toEqual(result.coverage);
  });
  it('keeps an excerpt-only endpoint within one question-ranked segment', async () => {
    const text = '日常安排。'.repeat(240)+'\n授权范围须单独确认。';
    let calls = 0;
    const x = await analyzeClueFile('a',file,{text},async (messages) => {
      calls++;
      const selected = JSON.parse(messages[1].content as string).text as string;
      const id = selected.split('\n').find((l) => l.includes('授权范围'))!.split(' | ')[0];
      return JSON.stringify({clues:[{kind:'条款',text:id}]});
    },500,'授权范围是什么？',false);
    expect(calls).toBe(1);
    expect(x.coverage!.blocks).toBeGreaterThan(x.coverage!.read);
    expect(x.clues[0].snippet).toContain('授权范围');
  });
  it('shows incomplete scope on a quick read', async () => {
    const text = Array.from({ length: 50 }, (_, i) => '运费第' + i + '项，收货时由买方承担。').join('\n');
    const x = await analyzeClueFile(
      'a',
      file,
      { text, limited: true },
      async () => '{"clues":[{"kind":"价格","text":"L2"}]}',
      240
    );
    expect(x.coverage!.blocks).toBeGreaterThan(x.coverage!.read);
    expect(x.coverage!.limited).toBe(true);
  });
  it('ties a freight reply to one supplier and tier and updates the follow-up', () => {
    const a = doc(quoteA, 'a', 1),
      b = doc(quoteB, 'b', 2);
    const mail = doc('供应商：青川\n型号：DX832\n数量：200只\n运费总额 5500 元。', 'reply', 3, true);
    const original = comparisonRows([a, b]);
    expect(inquiry(original[0], 'freight')).toContain('运费总额');
    const rows = comparisonRows([mail, a, b]);
    expect(rows).toHaveLength(2);
    expect(rows[0].cells.freight?.map((q) => q.fileId)).toEqual([1, 3]);
    expect(inquiry(rows[0], 'freight')).toBe('');
    expect(rows[1].cells.freight?.map((q) => q.fileId)).toEqual([2]);
    expect(sourcePrices(rows[0])[0].value).toBe(480);
    expect(sourcePrices(rows[1])[0].value).toBe(510);
  });
  it('cannot apply a reply without a tier to two price breaks', () => {
    const rows = comparisonRows([
      doc(quoteA + '\n数量：500只\n单价 465 元/只', 'a', 1),
      doc('供应商：青川\n型号：DX832\n运费总额 6000 元', 'reply', 2, true),
    ]);
    expect(rows.map((r) => r.tier)).toEqual(['200只', '500只', '']);
    expect(rows[0].cells.freight).toHaveLength(1);
  });
  it('reads spreadsheet columns with their source row', () => {
    const x = extractEntries(
      {
        text: '供应商 | 型号 | 数量 | 单价 | 运费\n青川 | DX832 | 200只 | 480元/只 | 另计',
        tables: ['报价!A1:E1', '报价!A8:E8'],
      },
      '报价.xlsx',
      'a',
      1
    );
    expect(x.entries.map((e) => e.field)).toEqual(['price', 'freight']);
    expect(x.entries[0]).toMatchObject({
      supplier: '青川',
      model: 'DX832',
      tier: '200只',
      quote: { table: '报价!D8', snippet: '480元/只' },
    });
  });
  it('compares revisions and finds direct dependencies without changing existing scores', async () => {
    const before = await extract(quoteA),
      after: ClueExtract = { ...(await extract(quoteA.replace('25 天', '40 天'))), fingerprint: '2:30:' };
    const changes = revisionChanges(before, after);
    expect(changes).toHaveLength(1);
    expect(changes[0].key).toMatch(/交付/);
    const old = before.clues[0],
      note = { id: 'n', meta: { clueFact: old } } as BoardItem;
    const link: BoardEdge = {
      id: 'edge',
      from: 'a',
      to: 'n',
      label: '证据',
      arrow: 'end',
      color: '',
      meta: { quotes: [old] },
    };
    const decision = {
      scores: { a: { time: { score: 8, evidenceEdgeIds: ['edge'] }, price: { score: 7, evidenceEdgeIds: [] } } },
      criteria: [{ id: 'time', name: '交期' }],
      verdict: { evidenceEdgeIds: ['edge'] },
    } as unknown as Decision;
    const impact = revisionImpact(changes[0].before, [note], [link], decision);
    expect(impact.notes).toEqual([note]);
    expect(impact.scores).toEqual([{ option: 'a', criterion: '交期', score: 8 }]);
    expect(impact.verdict).toBe(true);
    const item = { id: 'a', type: 'file', fileId: 1, x: 0, y: 0, meta: { clueExtract: before } } as BoardItem;
    const updated = applyClueBatch(
      { items: [item], edges: [] },
      { id: 1, cards: [{ itemId: 'a', x: 0, y: 0, fresh: false, extract: after }], edges: [] },
      new Map([[1, { ...file, mtime: 2 }]]),
      () => 'unused',
      false
    );
    expect(sanitizeItemMeta(updated.items[0].meta)?.previousExtract?.entries).toEqual(before.entries);
  });
  it('computes the break-even amount in cents and handles zero and dominated offers', () => {
    expect(freightThreshold(480, 510, 200)).toBe(6000);
    expect(freightThreshold(480.05, 480.15, 3, 0.2, 0.4)).toBe(0.5);
    expect(freightThreshold(510, 480, 200)).toBe(-6000);
    expect(freightThreshold(510, 510, 200)).toBe(0);
    expect(freightThreshold(1, 2, 0.5)).toBeUndefined();
    expect(freightThreshold(NaN, 2, 200)).toBeUndefined();
  });
});
