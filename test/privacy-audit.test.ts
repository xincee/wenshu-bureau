import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { autoBackup } from '../src/core/backup';
import { scanRoot } from '../src/core/indexer';
import { saveEntry } from '../src/core/knowledge';
import { createMindmap, saveMindmap } from '../src/core/mindmap';
import {
  buildMigrationChecklist,
  formatMigrationChecklistMarkdown,
  isValidCnId18,
  luhnValid,
  maskSecret,
  runPrivacyAudit,
} from '../src/core/privacy-audit';
import { createProject, saveBoard } from '../src/core/projects';
import { Store } from '../src/core/store';
import { makeTree, tmpDir, WASM } from './helpers';

describe('privacy audit and migration checklist', () => {
  it('masks secrets and validates ID / bank card checksums without false positives on order numbers', () => {
    expect(maskSecret('123456')).toBe('****');
    expect(maskSecret('sk-abcdefgh1234567890wxyz')).toBe('sk-****xyz');
    expect(isValidCnId18('11010519491231002X')).toBe(true);
    expect(isValidCnId18('110105194912310029')).toBe(false);
    expect(isValidCnId18('202612210000001234')).toBe(false);
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
  });

  it('audits files, KB, mind maps, project boards, and unlocked vault without leaking raw secrets', async () => {
    const dir = tmpDir('suku-audit-');
    const rawApiKey = 'sk-testsecretkey1234567890abcd';
    const rawPriv = '-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA';
    const rawId = '11010519491231002X';
    const rawBank = '4111111111111111';

    makeTree(dir, {
      '客户账号密码.txt': 'admin / pass',
      'prod.env': 'TOKEN=123',
      '正常报价单.txt': '普通报价说明',
    });

    const store = await Store.open(null, WASM);
    const root = store.addRoot(dir, 'readonly', '体检测试目录');
    await scanRoot(store, store.getRoot(root.id)!);

    // Company vs personal KB entry
    saveEntry(store, {
      question: '接口调试密钥记录',
      answer: `临时密钥 ${rawApiKey}，银行卡收款卡号 ${rawBank}`,
      type: '踩坑经验',
      owner: 'company',
      status: 'active',
      sources: [],
    });
    saveEntry(store, {
      question: '个人隐私凭据',
      answer: '个人密钥 sk-personalonly99999999999999',
      type: '踩坑经验',
      owner: 'personal',
      status: 'active',
      sources: [],
    });

    // Mindmap node with valid ID
    const mm = createMindmap(store, '法人资料树');
    saveMindmap(store, mm.id, {
      data: {
        rootId: 'root',
        nodes: [
          { id: 'root', parentId: null, title: '法人资料树', order: 0 },
          { id: 'n1', parentId: 'root', title: '身份证核验', note: `身份证号 ${rawId}`, order: 0 },
        ],
        links: [],
      },
    });

    // Project board item with private key header
    const proj = createProject(store, '部署看板');
    saveBoard(store, proj.id, {
      items: [
        { id: 'c1', type: 'note', x: 10, y: 10, w: 180, h: 90, z: 1, color: '', text: rawPriv, fileId: null, fileName: '', filePath: '', kbId: null },
      ],
      edges: [],
      viewport: null,
    });

    const full = runPrivacyAudit(store, { excludePersonal: false, vaultUnlocked: true });
    expect(full.high).toBeGreaterThanOrEqual(3); // prod.env, rawApiKey, personal key, rawPriv
    expect(full.medium).toBeGreaterThanOrEqual(3); // vault_unlocked, 客户账号密码.txt, rawId, rawBank
    expect(full.findings.some((f) => f.category === 'vault_unlocked')).toBe(true);
    expect(full.findings.some((f) => f.category === 'secret_file' && f.title === 'prod.env')).toBe(true);
    expect(full.findings.some((f) => f.category === 'secret_file' && f.title === '客户账号密码.txt')).toBe(true);
    expect(full.findings.some((f) => f.category === 'api_key')).toBe(true);
    expect(full.findings.some((f) => f.category === 'private_key')).toBe(true);
    expect(full.findings.some((f) => f.category === 'id_card')).toBe(true);
    expect(full.findings.some((f) => f.category === 'bank_card')).toBe(true);
    expect(full.counts.totalFiles).toBe(full.counts.files);
    expect(full.counts.truncatedFiles).toBe(false);

    // Masking verification: no finding emits any raw secret
    const joinedFindings = JSON.stringify(full.findings);
    expect(joinedFindings).not.toContain(rawApiKey);
    expect(joinedFindings).not.toContain('sk-personalonly99999999999999');
    expect(joinedFindings).not.toContain(rawId);
    expect(joinedFindings).not.toContain(rawBank);
    expect(joinedFindings).not.toContain('MIIEpAIBAAKCAQEA');

    // Privacy Mode excludes personal KB entries
    const safe = runPrivacyAudit(store, { excludePersonal: true, vaultUnlocked: false });
    expect(safe.findings.some((f) => f.title === '个人隐私凭据')).toBe(false);
    expect(safe.findings.some((f) => f.category === 'vault_unlocked')).toBe(false);

    // Migration checklist & Markdown formatting
    const bakDir = path.join(dir, 'backups');
    autoBackup(bakDir, () => store.export(), '0.10.1', { force: true });
    const checklist = buildMigrationChecklist(store, {
      appVersion: '0.10.1',
      dataDir: dir,
      backupsDir: bakDir,
      vaultExists: true,
      vaultUnlocked: true,
      vaultPath: path.join(dir, 'vault.kdbx'),
    });
    expect(checklist.items).toHaveLength(6);
    expect(checklist.items.find((i) => i.id === 'db')?.status).toBe('ok');
    expect(checklist.items.find((i) => i.id === 'backup')?.status).toBe('ok');
    expect(checklist.items.find((i) => i.id === 'vault')?.status).toBe('warn');
    expect(checklist.items.find((i) => i.id === 'privacy')?.status).toBe('warn');

    const md = formatMigrationChecklistMarkdown(checklist, full, 'deadbeefcafe');
    expect(md).toContain('# Vektor · 换电脑迁移与还电脑检查单');
    expect(md).toContain('SHA-256: `deadbeefcafe`');
    expect(md).toContain('vault.kdbx');
    expect(md).not.toContain(rawApiKey);
    expect(md).not.toContain(rawId);
    expect(md).not.toContain(rawBank);

    const truncatedMd = formatMigrationChecklistMarkdown(checklist, {
      ...full,
      counts: { ...full.counts, totalFiles: 5000, truncatedFiles: true },
    });
    expect(truncatedMd).toContain('5000');
    expect(truncatedMd).toContain('抽检');

    store.close();
  });
});
