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

  // 4. Test Auto Build (By Category & By Order No.)
  await page.getByTestId('mm-auto-build').click();
  await page.getByTestId('mm-generate-modal').waitFor();
  await page.getByTestId('mm-gen-mode-category').click();
  await page.getByTestId('mm-gen-submit').click();
  await page.getByText('按分类自动导图', { exact: true }).first().waitFor();
  await page.locator('.mm-node-title', { hasText: '合同单据' }).waitFor();

  await page.getByTestId('mm-auto-build').click();
  await page.getByTestId('mm-generate-modal').waitFor();
  await page.getByTestId('mm-gen-mode-order').click();
  await page.getByTestId('mm-gen-name').fill('订单自动汇聚图');
  await page.getByTestId('mm-gen-submit').click();
  await page.locator('.mm-node', { hasText: 'RY26-0832' }).first().waitFor();

  // 5. Test Ctrl+K live Mind Map node search -> jumps directly to node in first map
  await page.keyboard.press('Control+k');
  await page.getByTestId('palette-input').fill('合同归档分支');
  const nodeHit = page.locator('[data-testid="palette-item"]', { hasText: '合同归档分支' }).first();
  await nodeHit.waitFor();
  await nodeHit.click();
  await page.locator('.mm-node.is-selected', { hasText: '合同归档分支' }).waitFor();

  // 5b. Test P1 branch apply-meta, save-branch-rule, and in-map Ctrl+F search
  await page.getByTestId('mm-apply-branch-meta').click();
  await delay(200);
  await page.getByTestId('mm-save-branch-rule').click();
  await page.locator('.modal input').last().waitFor();
  await page.keyboard.press('Enter');
  await page.locator('.modal').waitFor({ state: 'hidden' });
  const rulesAfter = await call('listRules');
  assert.ok(rulesAfter.some((r) => r.name.includes('合同归档分支')), 'Branch rule should be persisted');

  await page.keyboard.press('Control+f');
  await page.getByTestId('mm-search-input').fill('报价');
  await page.getByTestId('mm-search-count').waitFor();
  await page.locator('.mm-node.is-match-active').waitFor();
  await page.getByTestId('mm-search-next').click();
  await page.getByTestId('mm-search-input').fill('');

  // 6. Test Markdown outline & standalone SVG exports via UI buttons + save dialog stub
  const mdOut = path.join(root, 'export-outline.md');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, mdOut);
  await page.getByTestId('mm-export-md').click();
  await delay(300);
  const mdText = fs.readFileSync(mdOut, 'utf8');
  assert.ok(mdText.includes('# RY26-0832 证据树'));
  assert.ok(mdText.includes('合同归档分支'));
  assert.ok(mdText.includes('报价对应合同'));

  const svgOut = path.join(root, 'export-diagram.svg');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, svgOut);
  await page.getByTestId('mm-export-svg').click();
  await delay(300);
  const svgText = fs.readFileSync(svgOut, 'utf8');
  assert.ok(svgText.startsWith('<svg '));
  assert.ok(svgText.includes('合同归档分支'));
  assert.ok(svgText.includes('</svg>'));

  // 7. Test Folder -> Mind Map one-click conversion & preview -> execute -> undo organization
  const managedDir = path.join(root, 'managed-org');
  fs.mkdirSync(managedDir);
  const pendingPath = path.join(managedDir, '待归档合同.txt');
  const pendingContent = '待按导图移动归档然后撤销';
  const keepPath = path.join(managedDir, '不移动合同.txt');
  fs.writeFileSync(pendingPath, pendingContent, 'utf8');
  fs.writeFileSync(keepPath, 'keep-at-root', 'utf8');
  await call('addRoot', managedDir, 'managed', 'text');
  for (let i = 0; i < 50; i++) {
    const r = await call('fileIdsByPaths', [pendingPath, keepPath]);
    if (r.ids.length === 2) break;
    await delay(100);
  }
  await page.reload();
  await page.getByTestId('nav-workbench').waitFor();
  await page.keyboard.press('Control+k');
  await page.getByTestId('palette-input').fill('managed-org');
  await page.locator('[data-testid="palette-item"]', { hasText: 'managed-org' }).first().click();
  await page.getByTestId('folder-to-mindmap').click();
  await page.getByTestId('mindmap-view').waitFor();

  await page.getByTestId('mm-node-root').click();
  await page.getByTestId('mm-add-child').click();
  await page.getByTestId('mm-inline-input').fill('已分类归档');
  await page.getByTestId('mm-inline-input').press('Enter');
  await page.locator('.mm-node-title', { hasText: '已分类归档' }).waitFor();

  const fileNode = page.locator('.mm-node', { hasText: '待归档合同.txt' });
  const keepNode = page.locator('.mm-node', { hasText: '不移动合同.txt' });
  const branchNode = page.locator('.mm-node', { hasText: '已分类归档' });
  await fileNode.dragTo(branchNode);
  await delay(250);
  await keepNode.dragTo(branchNode);
  await delay(350);

  // Verify real right-click context menu on node card
  await fileNode.click({ button: 'right' });
  await page.getByTestId('ctx-menu').waitFor();
  await page.keyboard.press('Escape');
  await page.getByTestId('ctx-menu').waitFor({ state: 'hidden' });

  await page.getByTestId('mm-organize-btn').click();
  await page.getByTestId('mm-organize-modal').waitFor();
  await page.getByTestId('mm-org-move-row').first().waitFor();
  await page.getByTestId('mm-org-tab-dirs').click();
  await page.getByTestId('mm-org-dir-row').waitFor();
  await page.getByTestId('mm-org-tab-skipped').click();
  await page.getByTestId('mm-org-tab-moves').click();
  const keepCheckbox = page.locator('[data-testid="mm-org-move-row"]', { hasText: '不移动合同.txt' }).locator('input[type="checkbox"]');
  await keepCheckbox.uncheck();
  assert.equal(await page.getByTestId('mm-organize-confirm').isDisabled(), false, 'Unchecking 1 of 2 files leaves Apply enabled');
  await page.getByTestId('mm-organize-confirm').click();
  await page.getByTestId('mm-organize-modal').waitFor({ state: 'hidden' });

  const movedPath = path.join(managedDir, '已分类归档', '待归档合同.txt');
  assert.equal(fs.existsSync(movedPath), true, 'Checked file should move into mind map branch folder');
  assert.equal(fs.existsSync(pendingPath), false, 'Old path of checked file should be moved');
  assert.equal(fs.existsSync(keepPath), true, 'Unchecked file must remain untouched at original path');

  const batches = await call('listBatches');
  assert.ok(batches.length >= 1, 'Mind map organize must record an undoable batch');
  await call('undoOrganize', batches[0].id);
  assert.equal(fs.existsSync(pendingPath), true, 'Undo should restore file back to original path');
  assert.equal(fs.readFileSync(pendingPath, 'utf8'), pendingContent);

  // 8. Verify Detail "In Mind Maps" jump back to node + Mind Map Pending Files Pool (+)
  await page.getByTestId('nav-all').click();
  await page.getByText('合同_RY26-0832.txt').first().click();
  await page.getByTestId('detail-mindmaps').waitFor();
  const mapChip = page.locator('[data-testid="detail-mindmap-chip"]', { hasText: 'RY26-0832 证据树' });
  await mapChip.waitFor();
  await mapChip.click();
  await page.getByTestId('mindmap-view').waitFor();
  await page.locator('.mm-node.is-selected', { hasText: '合同_RY26-0832.txt' }).waitFor();

  await page.getByTestId('mm-side-tab-pool').click();
  await page.getByTestId('mm-pool-pane').waitFor();
  await page.getByTestId('mm-pool-search').fill('待归档合同');
  const poolAdd = page.locator('[data-testid^="mm-pool-add-"]').first();
  await poolAdd.waitFor();
  await poolAdd.click();
  await page.locator('.mm-node', { hasText: '待归档合同.txt' }).waitFor();

  // Confirm read-only disk files were never modified or moved
  assert.equal(fs.readFileSync(quotePath, 'utf8'), quoteContent);
  assert.equal(fs.readFileSync(contractPath, 'utf8'), contractContent);
  assert.deepEqual(errors, []);
  console.log('PASS: HelpCenter, Ctrl+K intents+node search, MindMap CRUD+AutoBuild+Organize+Undo, Drag+Sync, Links, Implicit Relations, MD/SVG Export & Persistence');
} finally {
  await app?.close();
  fs.rmSync(root, { recursive: true, force: true });
}
