import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeBackup, readBackup, backupDbBytes } from '../src/core/backup';
import { scanRoot } from '../src/core/indexer';
import { saveEntry } from '../src/core/knowledge';
import { createProject, saveBoard } from '../src/core/projects';
import { runPlan, undoBatch } from '../src/core/service';
import { buildMindmapOrganizePlans } from '../src/core/mindmap-organize';
import {
  addFilesToMindmap,
  ancestorBinding,
  createMindmap,
  deleteMindmap,
  deleteSubtree,
  detectMindmapRelations,
  ensureMindmapSchema,
  formatMindmapMarkdown,
  generateMindmap,
  getMindmap,
  listMindmaps,
  mindmapsForFile,
  normalizeMindmapData,
  reparentNode,
  saveMindmap,
  searchMindmapNodes,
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

  it('auto-generates mind maps by category, folder, order, and project board; formats Markdown outline; searches nodes', async () => {
    const dir = tmpDir('suku-mm-gen-');
    makeTree(dir, {
      '报价/2026/报价单_A.txt': '报价 A',
      '合同_B.txt': '合同 B',
      '说明书.txt': '产品说明书',
    });

    const store = await Store.open(null, WASM);
    const root = store.addRoot(dir, 'readonly', '导图生成库');
    await scanRoot(store, store.getRoot(root.id)!);

    const files = store.query({ allVersions: true, content: false });
    const fQuote = files.find((f) => f.name === '报价单_A.txt')!;
    const fContract = files.find((f) => f.name === '合同_B.txt')!;
    const fManual = files.find((f) => f.name === '说明书.txt')!;

    store.setCategory([fQuote.id], '报价单据');
    store.setCategory([fContract.id], '合同单据');

    // Empty order fields -> clear error
    expect(() => generateMindmap(store, { mode: 'order' })).toThrow(/订单号/);

    const orderField = store.listFields().find((f) => f.name === '订单号')!;
    store.setFieldValue([fQuote.id, fContract.id], orderField.id, 'ORD-7788');

    // 1. Category mode
    const catMap = generateMindmap(store, { mode: 'category' });
    expect(catMap.name).toBe('按分类自动导图');
    expect(catMap.fileCount).toBe(3);
    const catBranch = catMap.data.nodes.find((n) => n.title === '报价单据');
    expect(catBranch?.bindCategory).toBe('报价单据');
    expect(catMap.data.nodes.some((n) => n.title === '未分类')).toBe(true);

    // 2. Folder mode (single root nested subfolders + 根目录 bucket)
    const folderMap = generateMindmap(store, { mode: 'folder', rootId: root.id });
    expect(folderMap.name).toContain('导图生成库');
    const bQuoteDir = folderMap.data.nodes.find((n) => n.title === '报价');
    const bYearDir = folderMap.data.nodes.find((n) => n.title === '2026' && n.parentId === bQuoteDir?.id);
    expect(bYearDir).toBeTruthy();
    expect(folderMap.data.nodes.some((n) => n.parentId === bYearDir?.id && n.fileId === fQuote.id)).toBe(true);
    expect(folderMap.data.nodes.some((n) => n.title === '根目录')).toBe(true);

    // 3. Order mode
    const orderMap = generateMindmap(store, { mode: 'order' });
    const ordBranch = orderMap.data.nodes.find((n) => n.title === 'ORD-7788');
    expect(ordBranch?.note).toContain('订单号：ORD-7788');
    expect(orderMap.fileCount).toBe(2);

    // 4. Project board mode
    const proj = createProject(store, '中东客户专项', '迪拜采购跟进');
    const entry = saveEntry(store, {
      question: '迪拜货柜付款比例',
      answer: '30% 前TT',
      type: '客户习惯',
      owner: 'company',
      status: 'active',
      sources: [{ fileId: fQuote.id }],
    });
    saveBoard(store, proj.id, {
      items: [
        { id: 'i1', type: 'file', x: 10, y: 10, w: 180, h: 90, z: 1, color: '', text: fManual.name, fileId: fManual.id, fileName: fManual.name, filePath: fManual.path, kbId: null },
        { id: 'i2', type: 'note', x: 240, y: 10, w: 180, h: 90, z: 2, color: 'amber', text: '客户要求下周确认柜型\n补充防潮包装说明', fileId: null, fileName: '', filePath: '', kbId: null },
        { id: 'i3', type: 'knowledge', x: 460, y: 10, w: 180, h: 90, z: 3, color: '', text: entry.question, fileId: null, fileName: '', filePath: '', kbId: entry.id },
      ],
      edges: [
        { id: 'e1', from: 'i1', to: 'i2', label: '关键结论', arrow: 'end', color: '', kind: 'synthesis' },
      ],
      viewport: null,
    });
    const projMap = generateMindmap(store, { mode: 'project', projectId: proj.id });
    expect(projMap.name).toBe('中东客户专项 · 思维导图');
    expect(projMap.data.nodes.some((n) => n.title === '关联文件')).toBe(true);
    expect(projMap.data.nodes.some((n) => n.title === '便签与要点')).toBe(true);
    expect(projMap.data.nodes.some((n) => n.title === '知识卡片')).toBe(true);
    expect(projMap.data.links).toHaveLength(1);
    expect(projMap.data.links[0]).toMatchObject({ kind: 'supports', label: '关键结论' });

    // 5. Markdown outline export formatting
    const md = formatMindmapMarkdown(projMap, []);
    expect(md).toContain('# 中东客户专项 · 思维导图');
    expect(md).toContain('## 手动跨分支关联');
    expect(md).toContain('关键结论');

    // 6. Global node search
    const hitsOrder = searchMindmapNodes(store, 'ORD-7788');
    expect(hitsOrder.some((h) => h.mindmapId === orderMap.id && h.nodeId === ordBranch?.id)).toBe(true);
    const hitsNote = searchMindmapNodes(store, '防潮包装');
    expect(hitsNote.some((h) => h.mindmapId === projMap.id && h.matchIn === 'note')).toBe(true);
    const hitsFile = searchMindmapNodes(store, '报价单_A.txt');
    expect(hitsFile.length).toBeGreaterThanOrEqual(2);

    store.close();
  });

  it('plans, executes, and cleanly undoes folder moves driven by mind map branch hierarchy', async () => {
    const dir = tmpDir('suku-mm-org-');
    const managedDir = path.join(dir, 'managed');
    const roDir = path.join(dir, 'readonly');
    makeTree(managedDir, {
      '待整理合同.txt': 'contract-body',
      '双分支文件.txt': 'ambiguous-body',
    });
    makeTree(roDir, {
      '只读参考.txt': 'readonly-body',
    });

    const store = await Store.open(null, WASM);
    const managedRoot = store.addRoot(managedDir, 'managed', '托管目录');
    const roRoot = store.addRoot(roDir, 'readonly', '只读目录');
    await scanRoot(store, store.getRoot(managedRoot.id)!);
    await scanRoot(store, store.getRoot(roRoot.id)!);

    const files = store.query({ allVersions: true, content: false });
    const fContract = files.find((f) => f.name === '待整理合同.txt')!;
    const fDup = files.find((f) => f.name === '双分支文件.txt')!;
    const fRo = files.find((f) => f.name === '只读参考.txt')!;

    const mm = createMindmap(store, '目录整理导图');
    saveMindmap(store, mm.id, {
      data: {
        rootId: 'root',
        nodes: [
          { id: 'root', parentId: null, title: '目录整理导图', order: 0 },
          { id: 'c1', parentId: 'root', title: '客户A', order: 0 },
          { id: 'c1_sub', parentId: 'c1', title: '正式合同', order: 0 },
          { id: 'b_dup1', parentId: 'root', title: '分支甲', order: 1 },
          { id: 'b_dup2', parentId: 'root', title: '分支乙', order: 2 },
          { id: 'b_ro', parentId: 'root', title: '只读分组', order: 3 },
          { id: 'fc', parentId: 'c1_sub', title: fContract.name, order: 0, fileId: fContract.id, fileName: fContract.name, filePath: fContract.path },
          { id: 'fd1', parentId: 'b_dup1', title: fDup.name, order: 0, fileId: fDup.id, fileName: fDup.name, filePath: fDup.path },
          { id: 'fd2', parentId: 'b_dup2', title: fDup.name, order: 0, fileId: fDup.id, fileName: fDup.name, filePath: fDup.path },
          { id: 'fro', parentId: 'b_ro', title: fRo.name, order: 0, fileId: fRo.id, fileName: fRo.name, filePath: fRo.path },
        ],
        links: [],
      },
    });

    const preview = await buildMindmapOrganizePlans(store, mm.id);
    expect(preview.totalMoves).toBe(1);
    expect(preview.totalSkipped).toBe(2); // 1 readonly + 1 ambiguous multi-branch

    const managedPlan = preview.rootPlans.find((rp) => rp.rootId === managedRoot.id)!;
    const roPlan = preview.rootPlans.find((rp) => rp.rootId === roRoot.id)!;
    expect(roPlan.plan.skipped[0]?.reason).toContain('只读');
    expect(managedPlan.plan.skipped.some((s) => s.reason.includes('多个'))).toBe(true);

    const expectedDest = path.join(managedDir, '客户A', '正式合同', '待整理合同.txt');
    expect(path.resolve(managedPlan.plan.moves[0].to)).toBe(path.resolve(expectedDest));

    const log = await runPlan(store, managedPlan.plan);
    expect(fs.existsSync(expectedDest)).toBe(true);
    expect(fs.existsSync(path.join(managedDir, '待整理合同.txt'))).toBe(false);
    expect(fs.existsSync(path.join(roDir, '只读参考.txt'))).toBe(true);

    await undoBatch(store, log.batchId);
    expect(fs.existsSync(path.join(managedDir, '待整理合同.txt'))).toBe(true);
    expect(fs.existsSync(expectedDest)).toBe(false);
    expect(fs.readFileSync(path.join(managedDir, '待整理合同.txt'), 'utf8')).toBe('contract-body');

    store.close();
  });

  it('preserves 4-level folders by default and avoids double-nesting multi-root containers on organize', async () => {
    const store = await Store.open(null, WASM);
    const rootDirA = tmpDir('suku-mm-multi-a-');
    const rootDirB = tmpDir('suku-mm-multi-b-');
    makeTree(rootDirA, {
      'L1/L2/L3/L4/deep.txt': 'deep-4',
    });
    makeTree(rootDirB, {
      'DirB/nested.txt': 'b-body',
      'loose.txt': 'loose-body',
    });

    const rA = store.addRoot(rootDirA, 'managed', 'RootAlpha');
    const rB = store.addRoot(rootDirB, 'managed', 'RootBeta');
    await scanRoot(store, rA);
    await scanRoot(store, rB);

    // Default maxDepth (4) keeps L1 -> L2 -> L3 -> L4 instead of collapsing at 2 levels
    const mmDefault = generateMindmap(store, { mode: 'folder', name: '多目录不重套测试' });
    const l1 = mmDefault.data.nodes.find((n) => n.title === 'L1');
    const l2 = mmDefault.data.nodes.find((n) => n.title === 'L2' && n.parentId === l1?.id);
    const l3 = mmDefault.data.nodes.find((n) => n.title === 'L3' && n.parentId === l2?.id);
    const l4 = mmDefault.data.nodes.find((n) => n.title === 'L4' && n.parentId === l3?.id);
    const deepNode = mmDefault.data.nodes.find((n) => n.fileName === 'deep.txt');
    expect(l1 && l2 && l3 && l4 && deepNode).toBeTruthy();
    expect(deepNode!.parentId).toBe(l4!.id);

    // Explicit maxDepth: 2 caps folder branches at depth 2
    const mmShallow = generateMindmap(store, { mode: 'folder', rootId: rA.id, maxDepth: 2 });
    expect(mmShallow.data.nodes.some((n) => n.title === 'L3')).toBe(false);

    // Multi-root container nodes are tagged with rootId, so planning immediately sees 0 false moves
    const rootNodeB = mmDefault.data.nodes.find((n) => n.rootId === rB.id);
    expect(rootNodeB).toBeTruthy();
    const cleanPreview = await buildMindmapOrganizePlans(store, mmDefault.id);
    expect(cleanPreview.planId).toBeTruthy();
    expect(cleanPreview.totalMoves).toBe(0);
    expect(cleanPreview.totalUnchanged).toBe(3);

    // Move loose.txt under DirB in the mind map -> destination must be rootDirB/DirB/loose.txt (NOT rootDirB/RootBeta/DirB/loose.txt)
    const dirBNode = mmDefault.data.nodes.find((n) => n.title === 'DirB' && n.parentId === rootNodeB!.id)!;
    const looseNode = mmDefault.data.nodes.find((n) => n.fileName === 'loose.txt')!;
    const updatedData = reparentNode(mmDefault.data, looseNode.id, dirBNode.id);
    saveMindmap(store, mmDefault.id, { data: updatedData });

    const preview = await buildMindmapOrganizePlans(store, mmDefault.id);
    expect(preview.totalMoves).toBe(1);
    const planB = preview.rootPlans.find((rp) => rp.rootId === rB.id)!;
    expect(path.resolve(planB.plan.moves[0].to)).toBe(path.resolve(path.join(rootDirB, 'DirB', 'loose.txt')));

    store.close();
  });

  it('tracks mindmapsForFile with nodeId in updated_at DESC order and cleans up on unlink or delete', async () => {
    const store = await Store.open(null, WASM);
    const dir = tmpDir('suku-mm-file-refs-');
    makeTree(dir, { 'contract.txt': 'body' });
    const rt = store.addRoot(dir, 'managed');
    await scanRoot(store, rt);
    const [file] = store.query({ allVersions: true, content: false });

    const m1 = createMindmap(store, '早期导图');
    const added1 = addFilesToMindmap(store, m1.id, [file.id]);
    const m2 = createMindmap(store, '最新导图');
    const added2 = addFilesToMindmap(store, m2.id, [file.id]);
    // Ensure m2 has a strictly newer updated_at even inside the same millisecond
    store.run('UPDATE mindmaps SET updated_at = ? WHERE id = ?', [Date.now() - 5000, m1.id]);

    const refs = mindmapsForFile(store, file.id);
    expect(refs).toHaveLength(2);
    expect(refs[0].id).toBe(m2.id);
    expect(refs[0].name).toBe('最新导图');
    expect(refs[0].nodeId).toBe(added2.nodeIds[0]);
    expect(refs[1].id).toBe(m1.id);
    expect(refs[1].nodeId).toBe(added1.nodeIds[0]);

    unlinkMindmapFiles(store, [file.id]);
    expect(mindmapsForFile(store, file.id)).toEqual([]);

    // Re-attach and verify deleteMindmap removes references
    addFilesToMindmap(store, m2.id, [file.id]);
    expect(mindmapsForFile(store, file.id)).toHaveLength(1);
    deleteMindmap(store, m2.id);
    expect(mindmapsForFile(store, file.id)).toEqual([]);

    store.close();
  });
});
