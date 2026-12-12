import { metricOverview } from '../src/core/analysis-metrics';
import { addReport, analysisLink } from '../src/core/lattice';
import { verifyCitations } from '../src/core/lattice-evidence';

import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { demoLibrary } from './kbhelpers';
import { getBoard, createProject, addFilesToProject } from '../src/core/projects';
import { runLattice, reviewLens, previewLattice, latticeRequest } from '../src/core/lattice-service';

it('keeps file coverage and consent consistent across both analysis modes', async () => {
  const { store, content, root, rescan, file } = await demoLibrary();
  const docs = {
    '长.txt': '开头报价120元。' + '13812345678。'.repeat(150) + '末尾有修订',
    '短.txt': '联系方式 test@example.org',
    '空.txt': '',
  };
  for (const [name, body] of Object.entries(docs)) fs.writeFileSync(path.join(root, name), body);
  await rescan();
  const id = createProject(store, '范围').id;
  const { itemIds } = addFilesToProject(store, id, Object.keys(docs).map(name => file(name).id));
  const input = { ids: itemIds, question: '' };
  const cfg = { baseUrl: 'https://example.invalid/v1', model: 'test', enabled: true, budgetChars: 12000 };
  const preview = () => previewLattice(store, content, id, input, cfg);
  const pre = preview();
  const [long, short, empty] = Object.keys(docs).map(name => pre.materials.find(m => m.text.includes(name))!);
  expect(long).toMatchObject({ fileScope: 'excerpt', truncated: true });
  expect(long.text.length).toBeLessThan(1200);
  expect(short).toMatchObject({ fileScope: 'indexed', truncated: false });
  expect(empty.fileScope).toBe('unavailable');
  const include = [long.id, short.id];
  const run = { ...input, hash: pre.hash, include, confirmed: include, grant: true };
  for (const mode of ['ordinary', 'grid'] as const) {
    const sent = JSON.stringify(latticeRequest(pre, { ...run, mode }).messages);
    expect(sent).toContain('开头报价120元');
    expect(sent).toContain('[邮箱]');
    expect(sent).not.toMatch(/末尾有修订|example.org|13812345678|空\.txt/);
    expect(() => latticeRequest(pre, { ...run, mode, confirmed: [] })).toThrow(/单独/);
    expect(() => latticeRequest(pre, { ...run, mode, include: [...include, empty.id] })).toThrow(/正文不可用/);
  }
  const compact = previewLattice(store, content, id, { ...input, question: '末尾有修订吗' }, cfg);
  const complete = compact.materials.find(m => m.card === long.card)!;
  expect(complete.fileScope).toBe('indexed');
  expect(complete.text).toContain('末尾有修订');
  expect(complete.text).not.toContain('13812345678');
  fs.appendFileSync(path.join(root, '长.txt'), '新增尾注');
  await rescan();
  expect(() => latticeRequest(preview(), run)).toThrow(/重新预览/);
  store.run('UPDATE files SET text_status = NULL WHERE id = ?', [file('短.txt').id]);
  const pending = preview().materials.find(m => m.card === short.card)!;
  expect(pending.fileScope).toBe('unavailable');
  expect(pending.text).not.toContain('联系方式');
  store.setNote(file("长.txt").id, "正文摘要：" + "备注".repeat(800));
  expect(preview().materials.find(m => m.card === long.card)?.fileScope).toBe("metadata");
});

it('finds a revised price in a long file and keeps both passages on one verified card', async () => {
  const { store, content, root, rescan, file } = await demoLibrary();
  const original = '甲原报价120元';
  const revised = '甲修订报价80元';
  const name = '供应商.txt';
  fs.writeFileSync(path.join(root, name), original + '。' + '发货日期待定。'.repeat(500) + revised + '。联系 test@example.org');
  await rescan();
  const id = createProject(store, '修订').id;
  const { itemIds: ids } = addFilesToProject(store, id, [file(name).id]);
  const cfg = { baseUrl: 'https://example.invalid/v1', model: 'test', enabled: true, budgetChars: 12000 };
  const question = '修订报价是多少？';
  const preview = (q: string) => previewLattice(store, content, id, { ids, question: q }, cfg);
  expect(preview('').materials[0].text).not.toContain(revised);
  expect(preview('仓库地址').materials[1].fileScope).toBe('unmatched');
  for (const mode of ['ordinary', 'grid'] as const) {
    const pre = preview(question);
    const m = pre.materials[1];
    expect(m.fileScope).toBe('focused');
    expect(m.focusAt).toBeGreaterThan(2500);
    expect(m.text).toContain(original);
    expect(m.text).toContain(revised);
    expect(m.text).toContain('[邮箱]');
    expect(m.text.length).toBeLessThanOrEqual(1200);
    expect(verifyCitations(m.id, '【中间省略】', [m]).invalid).toBe(1);
    const run = { ids, question, mode, hash: pre.hash, include: ['S1', m.id], confirmed: ['S1', m.id], grant: true };
    const { models } = latticeRequest(pre, run);
    const { report } = await runLattice(store, content, id, run, cfg, async messages => {
      expect(JSON.parse(String(messages[1].content)).materials).toEqual([{ id: m.id, text: m.text }]);
      return JSON.stringify({ rows: [original, revised].map((quote, i) => ({
        model: models[i]?.id, category: '数据', judgment: i ? '修订金额需核对生效日期' : '原始金额需核对条款', quote, ref: m.id,
      })) });
    });
    const overview = metricOverview(report!);
    expect(overview.charts).toHaveLength(0);
    expect(overview.notes.some(n => n.reason.includes('修订'))).toBe(true);
    const board = addReport(getBoard(store, id), report!, () => 'link');
    expect(board.edges).toHaveLength(1);
    expect(analysisLink(board.edges[0], board.items.at(-1))?.support).toBe(2);
    if (mode === 'grid') {
      const { draft } = await runLattice(store, content, id, { ...run, extract: true }, cfg, async () =>
        JSON.stringify({ name: '修订核查', method: '检查修订生效日', limit: '需要版本依据', quote: revised, ref: m.id }));
      reviewLens(store, draft!.id, true, content);
    }
  }
});

it('finds phrases across sliding windows in unbroken text and rechecks approval on edits', async () => {
  const { store, content, root, rescan, file } = await demoLibrary();
  const name = '边界.txt';
  fs.writeFileSync(path.join(root, name), '文件样本');
  await rescan();
  const id = createProject(store, '边界').id;
  const f = file(name);
  const { itemIds: ids } = addFilesToProject(store, id, [f.id]);
  const cfg = { baseUrl: 'http://localhost:8080', model: 'test', enabled: true, budgetChars: 12000 };
  const question = '验收期限';
  const quote = '验收期限延至下月';
  const input = { ids, question };
  const preview = () => previewLattice(store, content, id, input, cfg);
  for (const at of [1200, 1478, 1998, 59000]) {
    content.set(f.id, '甲'.repeat(at) + quote + '乙'.repeat(900), 'text');
    const pre = preview();
    expect(pre.local).toBe(true);
    expect(pre.materials[1].text).toContain(quote);
    expect(pre.materials[1].text.length).toBeLessThanOrEqual(1200);
  }
  const run = { ...input, hash: preview().hash, include: ['S1', 'S2'], confirmed: [], grant: false, extract: true };
  const { draft } = await runLattice(store, content, id, run, cfg, async () =>
    JSON.stringify({ name: '验收核查', method: '复核期限', limit: '需正式确认', quote, ref: 'S2' }));
  content.set(f.id, '甲'.repeat(59000) + '验收期限取消' + '乙'.repeat(900), 'text');
  expect(() => reviewLens(store, draft!.id, true, content)).toThrow(/来源已变化/);
});
