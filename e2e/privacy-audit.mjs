import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = fs.mkdtempSync(path.join(tmpdir(), 'bureau-audit-'));
const dataDir = path.join(root, 'data');
const libDir = path.join(root, 'files');
fs.mkdirSync(dataDir);
fs.mkdirSync(libDir);

const credPath = path.join(libDir, '测试账号密码.txt');
const credContent = '仅供端到端验证，不会被改动或删除。';
fs.writeFileSync(credPath, credContent, 'utf8');

const rawKey = 'sk-fakeauditkey1234567890abcd';
const rawId = '11010519491231002X';

let app;
try {
  app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [path.resolve('.')],
    env: { ...process.env, SUKU_E2E: '1', SUKU_NO_OCR: '1', SUKU_DATA_DIR: dataDir, LANG: 'zh_CN.UTF-8' },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const call = (method, ...args) => page.evaluate(([m, a]) => window.suku.call(m, ...a), [method, args]);

  await page.waitForFunction(() => Boolean(window.suku));
  await call('addRoot', libDir, 'readonly', '体检测试盘');
  for (let i = 0; i < 50; i++) {
    const r = await call('fileIdsByPaths', [credPath]);
    if (r.ids.length === 1) break;
    await delay(100);
  }

  await call('kbSave', {
    question: '临时测试密钥笔记',
    answer: `测试串：${rawKey}`,
    type: '踩坑经验',
    owner: 'company',
    status: 'active',
    sources: [],
  });
  const mm = await call('mindmapCreate', '敏感字段导图', '');
  await call('mindmapSave', mm.id, {
    data: {
      rootId: 'root',
      nodes: [
        { id: 'root', parentId: null, title: '敏感字段导图', order: 0 },
        { id: 'n1', parentId: 'root', title: '核验记录', note: `身份证：${rawId}`, order: 0 },
      ],
      links: [],
    },
  });

  // 1. Open via Ctrl+K colloquial intent
  await page.keyboard.press('Control+k');
  await page.getByTestId('palette-input').fill('体检');
  const intent = page.locator('[data-testid="palette-item"]', { hasText: '敏感信息体检与换电脑 / 还电脑检查单' });
  await intent.waitFor();
  await intent.click();
  await page.getByTestId('privacy-audit-card').waitFor();

  // 2. Run privacy audit and confirm masked UI output (never raw secret)
  await page.getByTestId('privacy-audit-run').click();
  await page.getByTestId('privacy-audit-summary').waitFor();
  assert.ok((await page.getByTestId('audit-finding-row').count()) >= 3);
  const cardText = await page.getByTestId('privacy-audit-card').innerText();
  assert.ok(cardText.includes('测试账号密码.txt'));
  assert.ok(!cardText.includes(rawKey), 'UI must never display raw API key');
  assert.ok(!cardText.includes(rawId), 'UI must never display raw ID card');

  // 3. Build migration checklist & export masked Markdown checklist
  await page.getByTestId('migration-check-run').click();
  await page.getByTestId('migration-item-db').waitFor();
  await page.getByTestId('migration-item-privacy').waitFor();

  const mdOut = path.join(root, 'migration-checklist.md');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, mdOut);
  await page.getByTestId('migration-export-md').click();
  await delay(300);
  const md = fs.readFileSync(mdOut, 'utf8');
  assert.ok(md.includes('# Vektor · 换电脑迁移与还电脑检查单'));
  assert.ok(md.includes('测试账号密码.txt'));
  assert.ok(!md.includes(rawKey), 'Exported checklist must mask API key');
  assert.ok(!md.includes(rawId), 'Exported checklist must mask ID card');

  // Verify original disk file untouched
  assert.equal(fs.readFileSync(credPath, 'utf8'), credContent);
  assert.deepEqual(errors, []);
  console.log('PASS: Privacy Audit, Secret Masking, Migration Checklist & Export');
} finally {
  await app?.close();
  fs.rmSync(root, { recursive: true, force: true });
}
