import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { demoLibrary } from './kbhelpers';
import { createProject, addFilesToProject } from '../src/core/projects';
import { previewLattice, latticeRequest } from '../src/core/lattice-service';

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
