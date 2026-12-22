import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runSealPreflight } from '../src/core/seal-preflight';
import { Store } from '../src/core/store';
import { saveOrder } from '../src/core/trade';
import { tmpDir, WASM } from './helpers';

function addIndexedFile(store: Store, rootId: number, filePath: string, name: string, ext: string) {
  store.run(
    "INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, status, added_at) VALUES (?,?,?,?,?, 'doc', 256, 1000, 'active', 1000)",
    [rootId, filePath, name, name, ext],
  );
  return store.lastId();
}

describe('Batch B2: Pre-stamp consistency & clause risk preflight', () => {
  it('flags unmasked secrets, checks order amount/party consistency, checks clauses, and warns on empty text', async () => {
    const dir = tmpDir('suku-preflight-');
    const store = await Store.open(path.join(dir, 'suku.db'), WASM);
    const root = store.addRoot(dir, 'readonly', 'off');

    const orderId = saveOrder(store, {
      kind: '销售',
      company: '文枢贸易',
      party: 'KS Rock Trade LLC',
      number: 'HZ-2026-901',
      currency: 'USD',
      amount: '12500.00',
      date: '2026-12-20',
      due: '2027-01-15',
      owner: 'Bob',
      products: 'Forged Wheel Set',
      delivery: '待发货',
      note: '',
    });

    const badSecretFile = path.join(dir, '外贸销售合同_泄密版.txt');
    const rawSecret = 'sk-proj-superSecretKey9876543210';
    fs.writeFileSync(
      badSecretFile,
      `销售合同 HZ-2026-901\n买方：另一家公司\n总额：USD 9,999.00\nAPI Key: ${rawSecret}\n身份证: 110105199001011234`,
      'utf8',
    );
    const badId = addIndexedFile(store, root.id, badSecretFile, '外贸销售合同_泄密版.txt', 'txt');
    const badReport = runSealPreflight(store, null, { fileId: badId, orderId, contractKind: '销售合同' });
    expect(badReport.ok).toBe(false);
    expect(badReport.errors).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(badReport)).not.toContain(rawSecret);

    const goodFile = path.join(dir, '正式销售合同.txt');
    fs.writeFileSync(
      goodFile,
      '销售合同 HZ-2026-901\n买方：KS Rock Trade LLC\n合同总金额：USD 12,500.00\n付款方式：T/T 30% 定金\n交货期限：2027-01-15\n违约责任：如逾期交付按约定处理争议仲裁。',
      'utf8',
    );
    const goodId = addIndexedFile(store, root.id, goodFile, '正式销售合同.txt', 'txt');
    const goodReport = runSealPreflight(store, null, { fileId: goodId, orderId, contractKind: '销售合同' });
    expect(goodReport.ok).toBe(true);
    expect(goodReport.errors).toBe(0);
    expect(goodReport.warnings).toBe(0);

    const pdfPath = path.join(dir, 'scanned.pdf');
    fs.writeFileSync(pdfPath, '%PDF-1.4\n', 'utf8');
    const pdfId = addIndexedFile(store, root.id, pdfPath, 'scanned.pdf', 'pdf');
    const pdfReport = runSealPreflight(store, null, { fileId: pdfId });
    expect(pdfReport.warnings).toBeGreaterThanOrEqual(1);
    expect(pdfReport.checks.find((c) => c.id === 'text')?.severity).toBe('warn');

    store.close();
  });
});
