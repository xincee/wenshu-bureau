import { describe, expect, it } from 'vitest';
import { prefillFromMindmapBranch } from '../src/core/kbcanvas';
import { saveEntry } from '../src/core/knowledge';
import { createMindmap, generateMindmap, mindmapsForFile, saveMindmap } from '../src/core/mindmap';
import { Store } from '../src/core/store';
import { WASM } from './helpers';

describe('Batch B4: MindMap Branch <-> Knowledge Base loop', () => {
  it('prefills a KB draft from a mind map branch and expands a KB entry into a mind map', async () => {
    const store = await Store.open(null, WASM);
    const root = store.addRoot('D:\\KBMapTest', 'readonly', 'off');
    store.run(
      "INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, category, status, added_at) VALUES (?,?,?, '沙特报价表.xlsx', 'xlsx', 'sheet', 100, 1000, '工作文件', 'active', 1000)",
      [root.id, 'D:\\KBMapTest\\沙特报价表.xlsx', '沙特报价表.xlsx'],
    );
    const f1 = store.lastId();
    store.run(
      "INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, category, status, added_at) VALUES (?,?,?, '物流方案.pdf', 'pdf', 'doc', 100, 1000, '工作文件', 'active', 1000)",
      [root.id, 'D:\\KBMapTest\\物流方案.pdf', '物流方案.pdf'],
    );
    const f2 = store.lastId();
    store.addTags([f1, f2], ['中东出货']);

    // 1. MindMap branch -> KB prefill
    const mm = createMindmap(store, '中东客户出货树');
    const updated = saveMindmap(store, mm.id, {
      data: {
        rootId: 'root',
        nodes: [
          { id: 'root', parentId: null, title: '中东客户出货树', order: 0 },
          { id: 'b1', parentId: 'root', title: '沙特清关与报价规范', note: '统一按 CIF Dammam 核价', order: 0 },
          { id: 'c1', parentId: 'b1', title: '核对装箱清单与产地证', note: '箱单重量需与提单一致', order: 0, fileId: f1, fileName: '沙特报价表.xlsx' },
        ],
        links: [],
        autoSyncMeta: true,
      },
    });
    expect(updated.nodeCount).toBe(3);

    const pre = prefillFromMindmapBranch(store, null, mm.id, 'b1');
    expect(pre.question).toBe('沙特清关与报价规范');
    expect(pre.answer).toContain('统一按 CIF Dammam 核价');
    expect(pre.answer).toContain('核对装箱清单与产地证');
    expect(pre.sources.map((s) => s.fileId)).toEqual([f1]);

    // 2. KB entry -> Knowledge Mind Map (and privacy guard)
    const companyEntry = saveEntry(store, {
      question: '中东出货标准报价流程',
      answer: '先核对 [1] 的 CIF 运费再安排订舱。',
      type: '流程',
      owner: 'company',
      status: 'active',
      tags: ['中东出货'],
      sources: [{ fileId: f1, snippet: 'CIF Dammam', location: 'Sheet1' }],
    });
    const personalEntry = saveEntry(store, {
      question: '私人备注',
      answer: '仅个人查看',
      owner: 'personal',
      status: 'active',
      sources: [{ fileId: f2, snippet: '', location: '' }],
    });

    const gen = generateMindmap(store, { mode: 'knowledge', entryId: companyEntry.id, excludePersonal: true });
    expect(gen.data.nodes.some((n) => n.fileId === f1)).toBe(true);
    expect(gen.data.nodes.some((n) => n.fileId === f2)).toBe(true); // Same-tag file attached
    expect(mindmapsForFile(store, f1).some((x) => x.id === gen.id)).toBe(true);

    expect(() =>
      generateMindmap(store, { mode: 'knowledge', entryId: personalEntry.id, excludePersonal: true }),
    ).toThrow(/投屏保护/);
    store.close();
  });
});
