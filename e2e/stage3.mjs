import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { strFromU8, unzipSync } from 'fflate';

const root = fs.mkdtempSync(path.join(tmpdir(), 'vektor-stage3-'));
const dataDir = path.join(root, 'data');
const libDir = path.join(root, 'files');
const docsDir = path.join(root, 'intake-docs');
const outDir = path.join(root, 'exports');
fs.mkdirSync(dataDir);
fs.mkdirSync(libDir);
fs.mkdirSync(docsDir);
fs.mkdirSync(outDir);

const contractPath = path.join(libDir, 'contract.pdf');
const secretPath = path.join(libDir, 'prod.env');
fs.writeFileSync(contractPath, '%PDF-1.4\n%vektor-stage3-clean-contract\n', 'utf8');
fs.writeFileSync(secretPath, 'SECRET_KEY=top-secret-value\n', 'utf8');

const trainPath = path.join(docsDir, 'train.txt');
const hotelPath = path.join(docsDir, 'hotel.txt');
const salesInvPath = path.join(docsDir, 'nordic_invoice.txt');
fs.writeFileSync(trainPath, '铁路电子客票 高铁\n票号：G1024\n日期：2026-12-10\n合计金额：¥553.00', 'utf8');
fs.writeFileSync(hotelPath, '差旅住宿水单\n发票号码：HTL-8899\n日期：2026-12-11\n价税合计：¥680.00', 'utf8');
fs.writeFileSync(
  salesInvPath,
  '商业发票\n客户名称：Nordic AB\n订单号：SO-2026-S3\n开票日期：2026-12-12\n币种：USD\n价税合计：12,000.00\n发票号码：INV-S3-01',
  'utf8',
);

let app;
try {
  app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: ['--no-sandbox', '--disable-dev-shm-usage', path.resolve('.')],
    env: { ...process.env, SUKU_E2E: '1', SUKU_NO_OCR: '1', SUKU_DATA_DIR: dataDir, LANG: 'zh_CN.UTF-8' },
    timeout: 60000,
  });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined);
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const call = (method, ...args) => page.evaluate(([m, a]) => window.suku.call(m, ...a), [method, args]);

  await page.waitForFunction(() => Boolean(window.suku));
  await call('addRoot', libDir, 'readonly', '交付测试库');
  let indexedIds = [];
  for (let i = 0; i < 60; i++) {
    const r = await call('fileIdsByPaths', [contractPath, secretPath]);
    if (r.ids.length === 2) {
      indexedIds = r.ids;
      break;
    }
    await delay(100);
  }
  assert.equal(indexedIds.length, 2, 'Expected both test files to be indexed');

  // 1. Zero-Cloud Verifiable Delivery Pack
  const preview = await call('deliveryPackPreview', { fileIds: indexedIds });
  assert.equal(preview.blockedCount, 1, 'prod.env must be blocked by sensitive file guard');
  const packOut = path.join(outDir, 'vektor-pack.zip');
  const packRes = await call('deliveryPackExport', {
    title: 'Stage 3 E2E Delivery',
    recipient: 'Nordic Precision AB',
    fileIds: indexedIds,
    targetPath: packOut,
  });
  assert.ok(packRes?.file && fs.existsSync(packOut), 'Delivery pack zip must be written');
  const zipBytes = fs.readFileSync(packOut);
  assert.equal(zipBytes.subarray(0, 4).toString('binary'), 'PK\x03\x04');
  const entries = unzipSync(new Uint8Array(zipBytes));
  assert.ok(entries['VERIFY.txt'], 'VERIFY.txt must exist in delivery pack');
  assert.ok(entries['MANIFEST.html'], 'MANIFEST.html must exist in delivery pack');
  const manifestHtml = strFromU8(entries['MANIFEST.html']);
  assert.ok(!manifestHtml.includes(libDir), 'Host path must not leak inside manifest');

  // 2. Ops Triggers UI Flow
  await call('tradeSave', {
    kind: '销售',
    company: 'Vektor Co',
    party: 'Nordic AB',
    number: 'SO-2026-S3',
    currency: 'USD',
    amount: '12000.00',
    date: '2026-12-01',
    due: '2026-12-10',
    owner: 'Alice',
    products: 'Precision Bearing',
    delivery: '已出货',
    note: '',
  });

  await page.keyboard.press('Control+k');
  await page.getByTestId('palette-input').fill('自动规则');
  await page.locator('[data-testid="palette-item"]', { hasText: '自动规则' }).first().click();
  await page.getByTestId('rules').waitFor();

  await page.getByTestId('rule-ops-tab').click();
  await page.getByTestId('ops-template-select').selectOption('0');
  await page.getByTestId('ops-rule-save').click();
  await page.getByTestId('ops-rule-item').first().waitFor();

  await page.getByTestId('ops-rule-dry').click();
  await page.getByTestId('ops-dry-row').first().waitFor();
  assert.ok((await page.getByTestId('ops-dry-row').count()) >= 1, 'Dry-run must preview shipped order');
  await page.getByTestId('ops-dry-apply').click();

  await page.getByTestId('ops-rule-run-row').first().waitFor();
  await page.getByTestId('ops-rule-undo').first().click();
  await page.locator('[data-testid="ops-rule-run-row"]', { hasText: /已撤销|Undone/ }).first().waitFor();

  // 3. Counterparty CRM/SRM & SOA UI Flow
  await page.keyboard.press('Control+k');
  await page.getByTestId('palette-input').fill('行政台账');
  await page.locator('[data-testid="palette-item"]', { hasText: /行政台账|Admin Registry/ }).first().click();
  await page.getByTestId('admin').waitFor();
  await page.getByTestId('domain-sales').click();
  await page.getByTestId('admin-tab-counterparties').click();
  await page.getByTestId('admin-counterparties-pane').waitFor();

  await page.getByTestId('cp-new-master').click();
  await page.getByTestId('cp-master-name').fill('Nordic Precision AB');
  await page.getByTestId('cp-master-aliases').fill('Nordic AB');
  await page.getByTestId('cp-master-save').click();

  const cpCard = page.getByTestId('admin-cp-card').filter({ hasText: 'Nordic Precision AB' }).first();
  await cpCard.waitFor();
  await cpCard.getByTestId('admin-cp-jump-trade').waitFor();

  await cpCard.getByTestId('cp-soa-btn').click();
  await page.locator('.v5-soa-body').filter({ hasText: 'SO-2026-S3' }).waitFor();
  const soaOut = path.join(outDir, 'nordic-soa.docx');
  const soaRes = await call('counterpartyExportSoa', {
    partyName: 'Nordic Precision AB',
    format: 'docx',
    locale: 'zh',
    targetPath: soaOut,
  });
  assert.ok(soaRes?.file && fs.existsSync(soaOut), 'SOA docx must be written');
  const soaBuf = fs.readFileSync(soaOut);
  assert.ok(soaBuf.length > 1000 && soaBuf.subarray(0, 4).toString('binary') === 'PK\x03\x04', 'Valid DOCX header');
  await page.keyboard.press('Escape');

  // 4. Batch Document Intake Queue & Merged Expense Flow
  const queued = await call('intakeEnqueuePaths', [trainPath, hotelPath, salesInvPath]);
  assert.equal(queued.added.length, 3, 'All 3 intake docs must enqueue cleanly');

  await page.getByTestId('admin-tab-intake').click();
  await page.getByTestId('admin-intake-pane').waitFor();
  await page.getByTestId('intake-rematch-all').click();
  assert.equal(await page.getByTestId('intake-row').count(), 3);

  const trainRow = page.getByTestId('intake-row').filter({ hasText: 'train.txt' }).first();
  const hotelRow = page.getByTestId('intake-row').filter({ hasText: 'hotel.txt' }).first();
  await trainRow.getByTestId('intake-select-cb').check();
  await hotelRow.getByTestId('intake-select-cb').check();
  await page.getByTestId('intake-merge-expense').click();

  await delay(300);
  const expList = await call('expList', { status: 'draft' });
  assert.equal(expList.length, 1, 'Expected 1 merged draft expense');
  assert.equal(expList[0].totalCents, 123300, 'Expected combined 553.00 + 680.00 = 1233.00 CNY');
  assert.equal(expList[0].items.length, 2, 'Expected 2 expense line items');

  await page.getByTestId('intake-commit-batch').click();
  await delay(300);
  const orders = await call('tradeList');
  assert.equal(orders[0].files.length, 1, 'Sales order must now hold attached sales invoice');

  assert.deepEqual(errors, []);
  console.log('PASS: Stage 3 E2E (Delivery Pack, Ops Triggers, Counterparty CRM/SOA, Batch Intake & Merged Expense)');
} finally {
  await app?.close();
  fs.rmSync(root, { recursive: true, force: true });
}
