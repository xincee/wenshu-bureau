import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { recordSealUsage, saveAdminItem } from '../src/core/admin';
import { ContentIndex } from '../src/core/content';
import {
  buildDeliveryPackZip,
  deleteDeliveryPack,
  listDeliveryPacks,
  previewDeliveryPack,
  recordDeliveryPack,
  sanitizePackFileName,
} from '../src/core/delivery-pack';
import { scanRoot } from '../src/core/indexer';
import { Store } from '../src/core/store';
import { makeTree, tmpDir, WASM } from './helpers';

describe('Stage 3: Zero-Cloud Verifiable Delivery Pack', () => {
  it('blocks secret credential files, guards sensitive text, prevents path leakage, and embeds seal + SHA-256 verification', async () => {
    const dir = tmpDir('vektor-pack-');
    const cleanPdfContent = '%PDF-1.4\n%clean-sealed-contract\n';
    const cleanPdfBytes = Buffer.from(cleanPdfContent, 'utf8');
    const stampedSha256 = createHash('sha256').update(cleanPdfBytes).digest('hex');

    makeTree(dir, {
      'prod.env': 'SECRET=123456',
      'vault.kdbx': 'keepass-binary',
      'server.key': '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
      'subA/contract.pdf': cleanPdfContent,
      'subB/contract.pdf': 'Secondary schedule appendix',
      'leaky_notes.txt': '内部备案\nAPI_KEY=sk-proj-TestSecretKey9876543210\n法人身份证 11010519491231002X',
    });

    const store = await Store.open(path.join(dir, 'suku.db'), WASM);
    const content = await ContentIndex.open(null, WASM);
    const root = store.addRoot(dir, 'readonly', '交付测试库');
    await scanRoot(store, store.getRoot(root.id)!);

    const allFiles = store.query({ limit: 50 });
    const byRel = new Map(allFiles.map((f) => [f.relPath.replaceAll('\\', '/'), f]));

    const envFile = byRel.get('prod.env')!;
    const kdbxFile = byRel.get('vault.kdbx')!;
    const keyFile = byRel.get('server.key')!;
    const contractA = byRel.get('subA/contract.pdf')!;
    const contractB = byRel.get('subB/contract.pdf')!;
    const leakyFile = byRel.get('leaky_notes.txt')!;

    content.set(
      leakyFile.id,
      fs.readFileSync(leakyFile.path, 'utf8'),
      'text',
    );

    const seal = saveAdminItem(store, {
      code: 'GZ-88',
      name: 'Vektor 合同专用章',
      category: '证件印章',
      mode: 'reusable',
      totalQty: 1,
    });
    recordSealUsage(store, {
      itemId: seal.id,
      mode: 'digital',
      person: '张外贸',
      counterparty: 'KS Rock Trade LLC',
      purpose: '正式合同签署',
      outputSha256: stampedSha256,
      fileId: contractA.id,
    });

    const used = new Set<string>();
    expect(sanitizePackFileName('../../etc/passwd', used)).toBe('passwd');
    expect(sanitizePackFileName('subA/contract.pdf', used)).toBe('contract.pdf');
    expect(sanitizePackFileName('subB/contract.pdf', used)).toBe('contract-2.pdf');

    const preview = previewDeliveryPack(store, content, {
      fileIds: [envFile.id, kdbxFile.id, keyFile.id, contractA.id, contractB.id, leakyFile.id],
      vaultPath: kdbxFile.path,
    });

    expect(preview.blockedCount).toBe(3);
    expect(preview.sensitiveCount).toBe(1);
    expect(preview.includedCount).toBe(3);

    const prevA = preview.items.find((x) => x.fileId === contractA.id)!;
    const prevB = preview.items.find((x) => x.fileId === contractB.id)!;
    expect(prevA.safeName).toBe('contract.pdf');
    expect(prevB.safeName).toBe('contract-2.pdf');
    expect(prevA.sealVerified?.sealName).toBe('Vektor 合同专用章');
    expect(prevA.sealVerified?.counterparty).toBe('KS Rock Trade LLC');

    // Refuses when sensitive-text file is selected without explicit allowSensitive confirmation
    expect(() =>
      buildDeliveryPackZip(store, content, {
        title: 'SO-2026-088 交付',
        recipient: 'KS Rock',
        fileIds: [envFile.id, contractA.id, leakyFile.id],
      }),
    ).toThrow(/敏感信息/);

    // Explicit allowSensitive permits sensitive text file while STILL hard-blocking secret files
    const built = buildDeliveryPackZip(store, content, {
      title: 'SO-2026-088 正式交付包',
      recipient: 'KS Rock Trade LLC',
      reference: 'SO-2026-088',
      note: '请离线核验 VERIFY.txt',
      fileIds: [envFile.id, kdbxFile.id, keyFile.id, contractA.id, contractB.id, leakyFile.id],
      allowSensitive: true,
      vaultPath: kdbxFile.path,
    });

    expect(built.items.map((x) => x.safeName)).toEqual(['contract.pdf', 'contract-2.pdf', 'leaky_notes.txt']);
    const unzipped = unzipSync(new Uint8Array(built.zipBuffer));
    const entryNames = Object.keys(unzipped).sort();
    expect(entryNames).toEqual([
      'MANIFEST.html',
      'VERIFY.txt',
      'files/contract-2.pdf',
      'files/contract.pdf',
      'files/leaky_notes.txt',
    ]);

    // Zero host path leakage across archive entries & manifests
    const manifestHtml = strFromU8(unzipped['MANIFEST.html']);
    const verifyTxt = strFromU8(unzipped['VERIFY.txt']);
    expect(manifestHtml).not.toContain(dir);
    expect(verifyTxt).not.toContain(dir);
    expect(entryNames.join('\n')).not.toContain(dir);

    // SHA-256 checksums inside VERIFY.txt and MANIFEST.html match actual extracted ZIP bytes
    for (const name of ['contract.pdf', 'contract-2.pdf', 'leaky_notes.txt']) {
      const actualSha = createHash('sha256').update(unzipped[`files/${name}`]).digest('hex');
      expect(verifyTxt).toContain(`${actualSha}  files/${name}`);
      expect(manifestHtml).toContain(actualSha);
    }
    expect(manifestHtml).toContain('Vektor 合同专用章');

    // Persists, lists, and deletes audit history cleanly
    const rec = recordDeliveryPack(store, {
      title: 'SO-2026-088 正式交付包',
      recipient: 'KS Rock Trade LLC',
      reference: 'SO-2026-088',
      totalBytes: built.totalBytes,
      zipSha256: built.zipSha256,
      outputPath: path.join(dir, 'pack.zip'),
      items: built.items,
    });
    expect(rec.id).toBeGreaterThan(0);
    expect(listDeliveryPacks(store)).toHaveLength(1);
    expect(listDeliveryPacks(store)[0].zipSha256).toBe(built.zipSha256);

    deleteDeliveryPack(store, rec.id);
    expect(listDeliveryPacks(store)).toHaveLength(0);

    content.close();
    store.close();
  });
});
