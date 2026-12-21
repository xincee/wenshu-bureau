import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = fs.mkdtempSync(path.join(tmpdir(), 'bureau-mindmap-'));
const dataDir = path.join(root, 'data');
const libDir = path.join(root, 'files');
fs.mkdirSync(dataDir);
fs.mkdirSync(libDir);

const quotePath = path.join(libDir, '报价单_RY26-0832.txt');
const contractPath = path.join(libDir, '合同_RY26-0832.txt');
const quoteContent = '报价单 RY26-0832：FOB 宁波，30% 定金。';
const contractContent = '正式合同 RY26-0832：18寸锻造轮毂。';
fs.writeFileSync(quotePath, quoteContent, 'utf8');
fs.writeFileSync(contractPath, contractContent, 'utf8');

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
  await call('addRoot', libDir, 'readonly', '导图演练库');
  let fids = [];
  for (let i = 0; i < 60; i++) {
    const r = await call('fileIdsByPaths', [quotePath, contractPath]);
    fids = r.ids;
    if (fids.length === 2) break;
    await delay(100);
  }
  assert.equal(fids.length, 2, 'Both sample files should index cleanly');
  const [quoteId, contractId] = fids;

  // Bind shared 订单号 + shared knowledge entry for offline implicit relation detection
  const state0 = await call('getState');
  const orderField = state0.fields.find((f) => f.name === '订单号');
  assert.ok(orderField, 'Default 订单号 field exists');
  await call('setFieldValue', [quoteId, contractId], orderField.id, 'RY26-0832');
  await call('kbSave', {
    question: 'RY26-0832 核心付款约定',
    answer: 'T/T 30% 定金，见提单付尾款。',
    type: '客户习惯',
    owner: 'company',
    status: 'active',
    sources: [{ fileId: quoteId }, { fileId: contractId }],
  });

  // 1. Verify '?' Help Center modal & navigation to MindMapView
  await page.getByTestId('help-open').click();
  await page.getByTestId('help-map-pane').waitFor();
  await page.getByTestId('help-tab-keys').click();
  await page.getByTestId('help-keys-pane').waitFor();
  await page.getByTestId('help-tab-map').click();
  await page.getByTestId('help-node-mindmap').click();
  await page.getByTestId('mindmap-view').waitFor();

  // 2. Verify Ctrl+K colloquial intent discovery
  await page.keyboard.press('Control+k');
  await page.getByTestId('palette-input').fill('盖章');
  await page.getByText('给合同 / PDF 盖公章或骑缝章').waitFor();
  await page.keyboard.press('Escape');

  // 3. Create mind map and edit tree with Tab / Enter / IME-safe inline input
  await page.getByTestId('mm-empty-new').click();
  const promptInput = page.locator('.modal input').last();
  await promptInput.fill('RY26-0832 证据树');
  await page.keyboard.press('Enter');
  await page.getByTestId('mm-node-root').waitFor();

  await page.getByTestId('mm-add-child').click();
  await page.getByTestId('mm-inline-input').fill('合同归档分支');
  await page.getByTestId('mm-inline-input').press('Enter');
  await page.getByText('合同归档分支', { exact: true }).first().waitFor();

  // Bind category & tag to '合同归档分支'
  await page.getByTestId('mm-bind-category').selectOption('合同单据');
  await page.getByTestId('mm-bind-tag').fill('重点客户');

  // Add sibling branch using toolbar button
  await page.getByTestId('mm-add-sibling').click();
  await page.getByTestId('mm-inline-input').fill('报价比对分支');
  await page.getByTestId('mm-inline-input').press('Enter');

  // Select root & attach both indexed files
  await page.getByTestId('mm-node-root').click();
  await page.getByTestId('mm-attach-files').click();
  const checkboxes = page.locator('.mm-picker-row input[type=checkbox]');
  await checkboxes.nth(0).check();
  await checkboxes.nth(1).check();
  await page.getByTestId('mm-attach-confirm').click();
  await page.locator('.mm-node', { hasText: '报价单_RY26-0832.txt' }).waitFor();
  await page.locator('.mm-node', { hasText: '合同_RY26-0832.txt' }).waitFor();

  // Drag 合同_RY26-0832.txt onto 合同归档分支 and confirm category & tag auto-synced
  const contractNode = page.locator('.mm-node', { hasText: '合同_RY26-0832.txt' });
  const contractBranch = page.locator('.mm-node', { hasText: '合同归档分支' });
  await contractNode.dragTo(contractBranch);
  await page.waitForFunction(async (fid) => {
    const d = await window.suku.call('getFile', fid);
    return d?.file?.category === '合同单据' && Array.isArray(d?.file?.tags) && d.file.tags.includes('重点客户');
  }, contractId);

  // Verify implicit cross-branch relations auto-discovered (同订单号 & 同知识引用)
  await page.getByTestId('mm-implicit-pill-order').first().waitFor();
  await page.getByTestId('mm-implicit-pill-knowledge').first().waitFor();

  // Create manual cross-branch link between Quote and Contract
  await page.locator('.mm-node', { hasText: '报价单_RY26-0832.txt' }).click();
  await page.getByTestId('mm-link-mode').click();
  await contractNode.click();
  await page.getByTestId('mm-link-kind').selectOption('supports');
  await page.getByTestId('mm-link-label').fill('报价对应合同');
  await page.getByTestId('mm-link-save').click();
  await page.getByText('报价对应合同', { exact: true }).waitFor();

  // Flush debounce save, reload, and verify full persistence
  await delay(500);
  await page.reload();
  await page.getByTestId('nav-mindmap').click();
  await page.getByTestId('mm-node-root').waitFor();
  await page.getByText('合同归档分支', { exact: true }).first().waitFor();
  await page.getByText('报价对应合同', { exact: true }).waitFor();

  // Confirm disk files were never modified or moved
  assert.equal(fs.readFileSync(quotePath, 'utf8'), quoteContent);
  assert.equal(fs.readFileSync(contractPath, 'utf8'), contractContent);
  assert.deepEqual(errors, []);
  console.log('PASS: HelpCenter, Ctrl+K intents, MindMap CRUD, Drag+Sync, Links, Implicit Relations & Persistence');
} finally {
  await app?.close();
  fs.rmSync(root, { recursive: true, force: true });
}
