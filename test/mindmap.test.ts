import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeBackup, readBackup, backupDbBytes } from '../src/core/backup';
import { scanRoot } from '../src/core/indexer';
import { saveEntry } from '../src/core/knowledge';
import {
  addFilesToMindmap,
  ancestorBinding,
  createMindmap,
  deleteMindmap,
  deleteSubtree,
  detectMindmapRelations,
  ensureMindmapSchema,
  getMindmap,
  listMindmaps,
  normalizeMindmapData,
  reparentNode,
  saveMindmap,
  unlinkMindmapFiles,
  type MindmapData,
} from '../src/core/mindmap';
import { Store } from '../src/core/store';
import { makeTree, tmpDir, WASM } from './helpers';

describe('mindmap core module', () => {
  it('initializes schema idempotently and enforces tree invariants (cycles & root deletion)', async () => {
    const store = await Store.open(null, WASM);
    ensureMindmapSchema(store);
    ensureMindmapSchema(store);

    const rec = createMindmap(store, '产品线索树', '按客户拆解');
    expect(rec.name).toBe('产品线索树');
    expect(rec.data.nodes).toHaveLength(1);
    expect(rec.data.rootId).toBe('root');

    const data: MindmapData = {
      rootId: 'root',
      autoSyncMeta: true,
      nodes: [
        { id: 'root', parentId: null, title: '产品线索树', order: 0 },
        { id: 'b1', parentId: 'root', title: '报价分支', order: 0, bindCategory: '合同单据', bindTag: '重点客户' },
        { id: 'b1_1', parentId: 'b1', title: '细分条款', order: 0 },
        { id: 'b2', parentId: 'root', title: '交付分支', order: 1 },
      ],
      links: [{ id: 'l1', fromId: 'b1_1', toId: 'b2', label: '前置', kind: 'depends' }],
    };
    const saved = saveMindmap(store, rec.id, { data });
    expect(saved.nodeCount).toBe(4);
    expect(ancestorBinding(saved.data, 'b1_1')).toEqual({ bindCategory: '合同单据', bindTag: '重点客户' });

    // Cycle prevention: moving b1 under its descendant b1_1 must be a no-op
    const cyclic = reparentNode(saved.data, 'b1', 'b1_1');
    expect(cyclic.nodes.find((n) => n.id === 'b1')?.parentId).toBe('root');

    // Valid reparent: moving b2 under b1 succeeds
    const reparented = reparentNode(saved.data, 'b2', 'b1');
    expect(reparented.nodes.find((n) => n.id === 'b2')?.parentId).toBe('b1');

    // Root cannot be deleted; deleting b1 removes b1 + b1_1 + dangling link l1
    expect(deleteSubtree(saved.data, 'root').nodes).toHaveLength(4);
    const pruned = deleteSubtree(saved.data, 'b1');
    expect(pruned.nodes.map((n) => n.id)).toEqual(['root', 'b2']);
    expect(pruned.links).toEqual([]);

    // Corrupt/cyclic raw normalization recovers gracefully
    const norm = normalizeMindmapData(
      {
        rootId: 'r',
        nodes: [
          { id: 'r', parentId: 'x', title: 'Root' },
          { id: 'a', parentId: 'b', title: 'A' },
          { id: 'b', parentId: 'a', title: 'B' },
        ],
        links: [{ id: 'ok', fromId: 'r', toId: 'a', kind: 'bad-kind' }, { id: 'self', fromId: 'a', toId: 'a' }],
      },
      'Fallback',
    );
    expect(norm.nodes.find((n) => n.id === 'r')?.parentId).toBeNull();
    expect(norm.nodes.find((n) => n.id === 'a')?.parentId).toBe('r');
    expect(norm.links).toHaveLength(1);
    expect(norm.links[0].kind).toBe('relates');

    expect(listMindmaps(store)).toHaveLength(1);
    deleteMindmap(store, rec.id);
    expect(listMindmaps(store)).toHaveLength(0);
    store.close();
  });

  it('attaches files across branches, preserves missing refs on deletion, detects real relations, and survives backup restore', async () => {
    const dir = tmpDir('suku-mm-');
    makeTree(dir, {
      '报价单_A.txt': '报价 100 元',
      '合同_A.txt': '合同条款 RY26-0832',
      '报价单_A_v2.txt': '报价 95 元',
    });

    const store = await Store.open(null, WASM);
    const root = store.addRoot(dir, 'readonly', '导图测试盘');
    await scanRoot(store, store.getRoot(root.id)!);

    const files = store.query({ allVersions: true, content: false });
    const fQuote = files.find((f) => f.name === '报价单_A.txt')!;
    const fContract = files.find((f) => f.name === '合同_A.txt')!;
    const fQuoteV2 = files.find((f) => f.name === '报价单_A_v2.txt')!;

    // 1. Order field relation between fQuote & fContract
    const orderField = store.listFields().find((f) => f.name === '订单号') ?? store.upsertField({ name: '订单号', type: 'text', options: [], categories: [], required: false, patterns: [], sort: 10 });
    store.setFieldValue([fQuote.id, fContract.id], orderField.id, 'RY26-0832');

    // 2. Version group relation between fQuote & fQuoteV2
    store.createVersionGroup([fQuote.id, fQuoteV2.id], '报价单_A');

    // 3. Shared knowledge relation (company vs personal)
    saveEntry(store, {
      question: 'RY26-0832 付款约定',
      answer: 'T/T 30%',
      type: '客户习惯',
      owner: 'company',
      status: 'active',
      sources: [{ fileId: fQuote.id }, { fileId: fContract.id }],
    });
    saveEntry(store, {
      question: '个人隐私备注',
      answer: '个人提醒',
      type: '踩坑经验',
      owner: 'personal',
      status: 'active',
      sources: [{ fileId: fQuote.id }, { fileId: fQuoteV2.id }],
    });

    const mm = createMindmap(store, 'RY26 关系导图');
    const branched = saveMindmap(store, mm.id, {
      data: {
        rootId: 'root',
        autoSyncMeta: true,
        nodes: [
          { id: 'root', parentId: null, title: 'RY26 关系导图', order: 0 },
          { id: 'b1', parentId: 'root', title: '商务报价', order: 0, bindCategory: '合同单据' },
          { id: 'b2', parentId: 'root', title: '正式合同', order: 1 },
        ],
        links: [],
      },
    });

    // Attach files to different branches; same file allowed across two branches, same parent deduped
    const r1 = addFilesToMindmap(store, branched.id, [fQuote.id, fQuoteV2.id], 'b1');
    expect(r1.added).toBe(2);
    const r1Dup = addFilesToMindmap(store, branched.id, [fQuote.id], 'b1');
    expect(r1Dup.added).toBe(0);
    const r2 = addFilesToMindmap(store, branched.id, [fContract.id, fQuote.id], 'b2');
    expect(r2.added).toBe(2);

    // Detect relations: full vs privacy mode
    const allRels = detectMindmapRelations(store, [fQuote.id, fContract.id, fQuoteV2.id], { excludePersonal: false });
    expect(allRels.some((r) => r.kind === 'order' && r.label.includes('RY26-0832'))).toBe(true);
    expect(allRels.some((r) => r.kind === 'version' && r.label.includes('报价单_A'))).toBe(true);
    expect(allRels.some((r) => r.kind === 'knowledge' && r.label.includes('RY26-0832'))).toBe(true);
    expect(allRels.some((r) => r.kind === 'knowledge' && r.label.includes('个人隐私备注'))).toBe(true);

    const safeRels = detectMindmapRelations(store, [fQuote.id, fContract.id, fQuoteV2.id], { excludePersonal: true });
    expect(safeRels.some((r) => r.label.includes('个人隐私备注'))).toBe(false);
    expect(safeRels.some((r) => r.label.includes('RY26-0832 付款约定'))).toBe(true);

    // Backup round-trip includes mindmaps
    const bakBuf = makeBackup(store.export(), '0.10.0');
    const bakPath = path.join(dir, 'test.sukubak');
    fs.writeFileSync(bakPath, bakBuf);
    const restoredBytes = backupDbBytes(readBackup(fs.readFileSync(bakPath)));
    const restored = await Store.open(null, WASM, restoredBytes);
    const restoredMap = getMindmap(restored, mm.id);
    expect(restoredMap?.name).toBe('RY26 关系导图');
    expect(restoredMap?.fileCount).toBe(3);
    restored.close();

    // Removing indexed file keeps node with preserved fileName/filePath (non-destructive)
    unlinkMindmapFiles(store, [fContract.id]);
    store.deleteFileRecords([fContract.id]);
    const afterDelete = getMindmap(store, mm.id)!;
    const missingNode = afterDelete.data.nodes.find((n) => n.fileName === '合同_A.txt');
    expect(missingNode).toBeTruthy();
    expect(missingNode?.fileId).toBeNull();
    expect(missingNode?.filePath).toBe(fContract.path);

    store.close();
  });
});
