import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  hashSealPin,
  isLegacySealPinHash,
  recordSealUsage,
  saveAdminItem,
  sealLedgerLogs,
  verifySealFileHash,
  verifySealPin,
} from '../src/core/admin';
import { askMessages, classifyAiEndpoint, isBlockedSensitiveFile } from '../src/core/ai';
import {
  collectExpenseReminders,
  deleteAdvance,
  ensureExpensesSchema,
  expenseSummary,
  saveAdvance,
  saveExpense,
} from '../src/core/expenses';
import { buildFileContext } from '../src/core/fileai';
import { Store } from '../src/core/store';
import { versionHint } from '../src/core/versions';
import { tmpDir, WASM } from './helpers';

describe('Batch A P0 hardening', () => {
  it('enforces same-currency advance offsets, blocks submitted advance deletion, and summarizes multi-currency expenses', async () => {
    const store = await Store.open(null, WASM);
    ensureExpensesSchema(store);

    const cnyAdv = saveAdvance(store, {
      applicant: '林青',
      department: '销售部',
      kind: 'travel',
      purpose: '差旅预支',
      amountCents: 200000,
      currency: 'CNY',
      issuedDate: '2026-12-01',
      expectedSettleDate: '2026-12-20',
    });

    // Reject USD expense offsetting CNY advance
    expect(() =>
      saveExpense(store, {
        applicant: '林青',
        department: '销售部',
        category: 'travel',
        title: '美元住宿费',
        currency: 'USD',
        claimDate: '2026-12-05',
        offsetAdvanceId: cnyAdv.id,
        offsetCents: 10000,
        items: [{ itemDate: '2026-12-04', feeType: '住宿', description: 'Hotel', amountCents: 30000 }],
      }),
    ).toThrow(/币种一致/);

    // Block deletion when referenced by a submitted expense
    saveExpense(store, {
      applicant: '林青',
      department: '销售部',
      category: 'travel',
      title: '国内机票',
      currency: 'CNY',
      status: 'submitted',
      claimDate: '2026-12-05',
      offsetAdvanceId: cnyAdv.id,
      offsetCents: 50000,
      items: [{ itemDate: '2026-12-04', feeType: '机票', description: 'SHA-PEK', amountCents: 120000 }],
    });
    expect(() => deleteAdvance(store, cnyAdv.id)).toThrow(/待审批报销单|无法删除/);

    // Multi-currency breakdown & reminders
    saveAdvance(store, {
      applicant: '张敏',
      department: '外贸部',
      kind: 'travel',
      purpose: '海外参展',
      amountCents: 50000,
      currency: 'USD',
      issuedDate: '2026-12-02',
      expectedSettleDate: '2026-12-22',
    });
    saveExpense(store, {
      applicant: '张敏',
      department: '外贸部',
      category: 'travel',
      title: '海外展位餐费',
      currency: 'USD',
      status: 'submitted',
      claimDate: '2026-12-06',
      items: [{ itemDate: '2026-12-06', feeType: '餐饮', description: 'Lunch', amountCents: 15000 }],
    });

    const summary = expenseSummary(store, '2026-12');
    expect(summary.monthTotalByCurrency).toEqual({ CNY: 120000, USD: 15000 });
    expect(summary.monthNetPayByCurrency).toEqual({ CNY: 70000, USD: 15000 });
    expect(summary.categoryByCurrency?.travel).toEqual({ CNY: 120000, USD: 15000 });
    expect(summary.departmentByCurrency?.['销售部']).toEqual({ CNY: 120000 });
    expect(summary.departmentByCurrency?.['外贸部']).toEqual({ USD: 15000 });

    const reminders = collectExpenseReminders(store, '2026-12-10');
    const usdAdvReminder = reminders.find((r) => r.title.includes('张敏') && r.fieldName === '备用金核销')!;
    const usdExpReminder = reminders.find((r) => r.title.includes('海外展位餐费'))!;
    expect(usdAdvReminder.title).toContain('$500.00');
    expect(usdExpReminder.title).toContain('$150.00');
    store.close();
  });

  it('keeps seal logs unbounded beyond 500 rows, matches extraSeals, and transparently upgrades legacy SHA-256 PINs to scrypt', async () => {
    const store = await Store.open(null, WASM);
    const primarySeal = saveAdminItem(store, {
      name: '公司公章',
      category: '证件印章',
      mode: 'reusable',
      sealPin: '2468',
    });
    const secondarySeal = saveAdminItem(store, {
      name: '法人财务章',
      category: '证件印章',
      mode: 'reusable',
    });
    const supply = saveAdminItem(store, {
      name: 'A4 纸',
      category: '办公耗材',
      mode: 'consumable',
      totalQty: 1000,
    });

    // Check scrypt format
    const pinRow = store.get<{ seal_pin_hash: string }>('SELECT seal_pin_hash FROM admin_items WHERE id = ?', [primarySeal.id])!;
    expect(pinRow.seal_pin_hash.startsWith('scrypt:')).toBe(true);
    expect(verifySealPin(pinRow.seal_pin_hash, '2468')).toBe(true);
    expect(verifySealPin(pinRow.seal_pin_hash, '9999')).toBe(false);

    // Plant a legacy unsalted SHA-256 PIN hash and confirm transparent upgrade on valid use
    const legacyHash = crypto.createHash('sha256').update('suku:admin-seal:v1:1357').digest('hex');
    expect(isLegacySealPinHash(legacyHash)).toBe(true);
    store.run('UPDATE admin_items SET seal_pin_hash = ? WHERE id = ?', [legacyHash, secondarySeal.id]);
    expect(verifySealPin(legacyHash, '1357')).toBe(true);

    const sha = 'a'.repeat(64);
    recordSealUsage(store, {
      itemId: secondarySeal.id,
      mode: 'digital',
      person: '李四',
      purpose: '外贸合同用印',
      copies: 1,
      outputSha256: sha,
      extraSeals: [{ id: primarySeal.id, name: primarySeal.name }],
      sealPin: '1357',
    });

    const upgraded = store.get<{ seal_pin_hash: string }>('SELECT seal_pin_hash FROM admin_items WHERE id = ?', [secondarySeal.id])!;
    expect(upgraded.seal_pin_hash.startsWith('scrypt:')).toBe(true);
    expect(verifySealPin(upgraded.seal_pin_hash, '1357')).toBe(true);

    // Insert 510 newer non-seal logs so total admin_logs exceeds 500
    const now = Date.now() + 10_000;
    store.transaction(() => {
      for (let i = 0; i < 510; i++) {
        store.db.run(
          `INSERT INTO admin_logs (item_id, action, qty, person, department, purpose, due_date, returned_qty, note, counterparty, tracking_no, seal_meta, created_at)
           VALUES (?, 'restock', 1, '仓库', '', '补货', '', 0, '', '', '', '', ?)`,
          [supply.id, now + i],
        );
      }
    });

    expect(sealLedgerLogs(store)).toHaveLength(1);
    expect(sealLedgerLogs(store, { itemId: primarySeal.id })).toHaveLength(1);
    expect(verifySealFileHash(store, sha)).toHaveLength(1);
    store.close();
  });

  it('blocks sensitive credential files from AI context, gates disk reads, classifies endpoints, and uses Vektor branding', () => {
    const dir = tmpDir('suku-ai-guard-');
    const vaultPath = path.join(dir, 'vault.kdbx');
    const txtPath = path.join(dir, 'notes.txt');
    fs.writeFileSync(txtPath, '公开会议纪要正文', 'utf8');

    expect(isBlockedSensitiveFile(vaultPath, vaultPath)).toBeTruthy();
    expect(isBlockedSensitiveFile(path.join(dir, '.env'))).toBeTruthy();
    expect(isBlockedSensitiveFile(path.join(dir, '.env.production'))).toBeTruthy();
    expect(isBlockedSensitiveFile(path.join(dir, 'private.key'))).toBeTruthy();
    expect(isBlockedSensitiveFile(path.join(dir, 'server.pem'))).toBeTruthy();
    expect(isBlockedSensitiveFile(path.join(dir, 'prod_passwords.txt'))).toBeTruthy();
    expect(isBlockedSensitiveFile(path.join(dir, 'api_key.json'))).toBeTruthy();
    expect(isBlockedSensitiveFile(path.join(dir, '密码锁采购合同.pdf'))).toBeNull();
    expect(isBlockedSensitiveFile(path.join(dir, '报价单.xlsx'))).toBeNull();

    const blockedRead = buildFileContext(
      { path: txtPath, ext: 'txt', size: 100, textSnippet: '' },
      { allowDiskRead: false },
    );
    expect(blockedRead.text).toBe('');
    const allowedRead = buildFileContext(
      { path: txtPath, ext: 'txt', size: 100, textSnippet: '' },
      { allowDiskRead: true },
    );
    expect(allowedRead.text).toContain('公开会议纪要正文');

    expect(classifyAiEndpoint('http://127.0.0.1:11434/v1')).toBe('loopback');
    expect(classifyAiEndpoint('http://192.168.1.50:11434/v1')).toBe('lan');
    expect(classifyAiEndpoint('https://api.openai.com/v1')).toBe('cloud');

    const sysPrompt = askMessages('资料', '总结')[0].content as string;
    expect(sysPrompt).toContain('Vektor');
    expect(sysPrompt).not.toContain('文枢');
    expect(sysPrompt).not.toContain('素库');
    expect(sysPrompt).not.toContain('锻造轮毂工厂');
  });

  it('recovers corrupted primary DB from .lastgood, blocks schema downgrade, and compares dotted version numbers', async () => {
    const dir = tmpDir('suku-recover-');
    const dbPath = path.join(dir, 'suku.db');
    const s1 = await Store.open(dbPath, WASM);
    s1.setKv('marker', 'v1');
    s1.save();
    s1.setKv('marker', 'v2');
    s1.save(); // Creates .lastgood from v1
    s1.close();

    expect(fs.existsSync(`${dbPath}.lastgood`)).toBe(true);
    fs.writeFileSync(dbPath, Buffer.from('CORRUPTED_SQLITE_BYTES'));

    const recovered = await Store.open(dbPath, WASM);
    expect(recovered.recoveredFromLastGood).toBe(true);
    expect(recovered.getKv('marker')).toBe('v1');
    recovered.close();

    const newerPath = path.join(dir, 'newer.db');
    const s2 = await Store.open(newerPath, WASM);
    s2.setKv('schema', '99');
    s2.save();
    s2.close();

    await expect(Store.open(newerPath, WASM)).rejects.toThrow(/高于当前应用支持的版本/);

    expect(versionHint('spec_v1.10.pdf')).toBeGreaterThan(versionHint('spec_v1.2.pdf'));
  });
});
