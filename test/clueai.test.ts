import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ContentIndex } from '../src/core/content';
import { applyClueBatch, clueCharts, clueNoteGroups } from '../src/core/clue-layout';
import { analyzeClueFile, suggestClueConnections, type ClueCardInput } from '../src/core/clueai';
import { clueFingerprint } from '../src/core/clue-types';
import type { BoardItem } from '../src/core/projects';
import type { FileRow } from '../src/core/store';
import { WASM } from './helpers';

const fixture = (name: string) => readFileSync(new URL(`fixtures/clue-wall/${name}`, import.meta.url), 'utf8');
const examples = [
  { name: '01-报价单.txt', kind: '价格', type: '报价单', date: '2026-11-12', value: 480, metric: '含税单价', unit: '元', role: 'option' },
  { name: '02-合同草稿.txt', kind: '价格', type: '合同', date: '2026-11-14', value: 510, metric: '含税单价', unit: '元', role: 'evidence' },
  { name: '03-质检报告.txt', kind: '质量', type: '质检报告', date: '2026-11-16', value: 98, metric: '检验合格率', unit: '%', role: 'evidence' },
  { name: '04-投诉邮件.eml', kind: '承诺', type: '邮件', date: '2026-11-18', value: 5, metric: '补发时长', unit: '天', role: 'premise' },
];

async function analyze(example: typeof examples[number], index: number): Promise<ClueCardInput> {
  const source = { text: fixture(example.name), ...(index === 0 ? { pageStarts: [0, 1] } : {}) };
  const file = { id: index + 1, name: example.name, ext: example.name.split('.').at(-1), mtime: 1, size: source.text.length } as FileRow;
  const item: BoardItem = { id: `file-${file.id}`, type: 'file', fileId: file.id, fileName: file.name, filePath: '', kbId: null,
    text: '', color: '', x: index * 300, y: 40, w: 220, h: 150, z: index };
  const lines = source.text.split('\n');
  const quote = lines.find((line) => line.includes(`${example.value}`))!;
  const extract = await analyzeClueFile(item.id, file, source, async () => JSON.stringify({
    docType: example.type, role: example.role, confidence: .94, summary: '未经证实的总结',
    date: example.date, dateQuote: lines.find((line) => line.includes(example.date)),
    parties: ['海川', '虚构公司'],
    clues: [{ text: quote, kind: example.kind, entities: ['海川', '虚构公司'] }, { text: '虚构的证据行', kind: example.kind }],
    analysis: [{ kind: 'interpretation', text: '可以作为同口径比较的一个依据。', quotes: [quote] },
      { kind: 'risk', text: '无依据的判断', quotes: ['没有原文'] }],
    decision: [{ dimension: 'tradeoffs', basis: 'stated', text: '记录了相应指标。', quotes: [quote] },
      { dimension: 'risks', basis: 'stated', text: '虚构的风险', quotes: ['没有原文'] },
      { dimension: 'options', basis: 'missing', text: '补充现状及其他候选方案。' }],
    measurements: [
      { metric: example.metric, value: example.value, unit: example.unit, quote },
      { metric: example.metric, value: 1234, unit: example.unit, quote },
      { metric: example.metric, value: example.value, unit: 'kg', quote },
    ],
  }));
  return { item, file, source, extract };
}

describe('clue wall AI', () => {
  it('keeps only traceable quotes, reported dates and values with a matching unit', async () => {
    const cards = await Promise.all(examples.map(analyze));
    for (const { extract, source } of cards) {
      expect(extract.clues).toHaveLength(1);
      expect(extract.measurements).toHaveLength(1);
      expect(extract.parties).toEqual(['海川']);
      expect(extract.summary).toBe(extract.clues[0].snippet);
      expect(source.text).toContain(extract.summary);
      expect(extract.dateQuote).toBeDefined();
      expect(extract.analysis.map((point) => point.kind)).toEqual(['interpretation']);
      expect(extract.decision.map((entry) => [entry.dimension, entry.basis])).toEqual([['tradeoffs', 'stated'], ['options', 'missing']]);
    }
    expect(cards[0].extract.clues[0]).toMatchObject({ page: 2, line: 3, kind: '价格' });
  });

  it('validates both ends, keeps conflicts pending, and remembers a same-kind rejection', async () => {
    const [anchor, target] = await Promise.all(examples.slice(0, 2).map(analyze));
    const chat = vi.fn(async () => JSON.stringify({ relations: [
      { toId: target.item.id, relationType: '矛盾冲突', label: '运费口径冲突', confidence: .99, polarity: 'against',
        fromQuote: anchor.extract.summary, toQuote: target.extract.summary },
      { toId: target.item.id, relationType: '前置条件', label: '不存在', confidence: .99,
        fromQuote: '查无此句', toQuote: target.extract.summary },
    ] }));
    const [edge] = await suggestClueConnections(anchor, [target], [], chat);
    expect(edge).toMatchObject({ from: anchor.item.id, to: target.item.id, label: '运费承担冲突',
      meta: { status: 'suggested', relationType: '矛盾冲突', quotes: [{ fileId: anchor.file.id }, { fileId: target.file.id }] } });
    expect(await suggestClueConnections(anchor, [target], [{ ...edge, meta: { ...edge.meta, status: 'rejected' } }], chat)).toEqual([]);
  });

  it('resolves numbered citations to the exact text and rejects unknown references', async () => {
    const text = '供应商报价\n日期：2026-12-01\n期限为 7 天。\n保修期限为 12 个月。';
    const file = { id: 17, name: '报价.txt', ext: 'txt', mtime: 1, size: text.length } as FileRow;
    const extract = await analyzeClueFile('file-17', file, { text }, async (messages) => {
      expect(JSON.parse(messages[1].content as string).text).toContain('L3 | 期限为 7 天。');
      return JSON.stringify({
        date: '2026-12-01', dateQuote: 'L2', summary: 'L3',
        clues: [{ text: 'L3', kind: '交期' }, { text: 'L999', kind: '条款' }],
        analysis: [{ kind: 'interpretation', text: '记录交付期限。', quotes: ['L3', 'L999'] }],
        measurements: [{ metric: '交期', value: 7, unit: '天', quote: 'L3' },
          { metric: '交期', value: 7, unit: '日', quote: 'L3' }],
      });
    });
    expect(extract.summary).toBe('期限为 7 天。');
    expect(extract.dateQuote).toMatchObject({ line: 2 });
    expect(extract.clues).toMatchObject([{ kind: '交期', snippet: '期限为 7 天。', line: 3 }]);
    expect(extract.analysis[0].quotes).toHaveLength(1);
    expect(extract.measurements).toMatchObject([{ value: 7, unit: '天' }]);
  });

  it('preserves manual placement and generates only grounded comparable charts and AI topic groups', async () => {
    const cards = await Promise.all(examples.map(analyze));
    const files = new Map(cards.map((c) => [c.file.id, c.file]));
    const fixed = { ...cards[0].item, meta: { userFixed: true, role: 'premise' as const } };
    const manual: BoardItem = { ...fixed, id: 'manual', type: 'note', x: 90, y: 130, fileId: null, text: '价格要问清楚', meta: undefined };
    const batch = { id: 1, edges: [], cards: cards.map((c) => ({
      itemId: c.item.id, x: c.item.x, y: c.item.y, fresh: true, extract: c.extract,
    })) };
    let count = 0;
    const result = applyClueBatch({ items: [fixed, ...cards.slice(1).map((c) => c.item), manual], edges: [] },
      batch, files, () => 'edge', false, () => `note-${++count}`);
    expect(result.items[0]).toMatchObject({ x: fixed.x, y: fixed.y, meta: { role: 'premise', userFixed: true } });
    const notes = result.items.filter((c) => c.meta?.clueFact);
    expect(notes).toHaveLength(2);
    const [group] = clueNoteGroups(result.items);
    expect(group).toMatchObject({ items: notes.map((n) => n.id), topic: '价格' });
    expect(clueNoteGroups(result.items.map((n) => n.id === notes[0].id ? { ...n, x: n.x - 50 } : n))[0].x).toBe(group.x - 50);
    expect(clueCharts(result.items, files).timeline).toHaveLength(4);
    expect(clueCharts(result.items, files).comparisons.map((rows) => rows.map((m) => m.value))).toEqual([[480, 510]]);
    files.set(1, { ...files.get(1)!, mtime: 2 });
    expect(clueCharts(result.items, files).comparisons).toEqual([]);
  });

  it('keeps project-only source text out of the library search and checks its fingerprint', async () => {
    const [card] = await Promise.all(examples.slice(0, 1).map(analyze));
    const cache = await ContentIndex.open(null, WASM);
    try {
      const stamp = clueFingerprint(card.file);
      cache.setClueText(card.file.id, stamp, card.source);
      expect(cache.getClueText(card.file.id, stamp)?.pageStarts).toEqual([0, 1]);
      expect(cache.getClueText(card.file.id, 'new-version')).toBeUndefined();
      expect(cache.search('海川')).toEqual([]);
    } finally { cache.close(); }
  });
});

import {boundedConfidence} from '../src/core/clue-types';
it('证据不完整时限制自动确认，不抬高模型评分',async()=>{
  const {extract}=await analyze(examples[0],0);
  expect(extract.confidence).toBe(.7);
  const complete={...extract,decision:[],tableLimited:false,coverage:{blocks:1,read:1,limited:false,unavailablePages:[],ranges:[]}};
  expect(boundedConfidence(.94,[complete])).toBe(.94);
  expect(boundedConfidence(.99,[complete,extract])).toBe(.7);
  expect(boundedConfidence(.45,[extract])).toBe(.45);
  expect(boundedConfidence(.95,[{...complete,coverage:{...complete.coverage,limited:true}}])).toBe(.7);
});
