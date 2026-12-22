import { describe, expect, it } from 'vitest';
import { Store } from '../src/core/store';
import { WASM } from './helpers';

describe('10k file performance baseline', () => {
  it('computes counts, category filters, and text search across 10,000 files quickly', async () => {
    const store = await Store.open(null, WASM);
    const root = store.addRoot('D:\\PerfTest10K', 'managed', '万级压测目录');
    const categories = ['合同单据', '工作文件', '原始视频', '品牌素材', null] as const;

    const tInsertStart = performance.now();
    store.transaction(() => {
      for (let i = 0; i < 10000; i++) {
        const cat = categories[i % categories.length];
        const status = cat === null ? 'inbox' : 'ok';
        const hash = i < 200 ? `dup_hash_${Math.floor(i / 2)}` : `uniq_hash_${i}`;
        const name = i === 9999 ? 'RY26-0832_VIP终版报价单.pdf' : `asset_${String(i).padStart(5, '0')}.pdf`;
        store.db.run(
          `INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, hash_partial, category, status, original_name, added_at)
           VALUES (?, ?, ?, ?, 'pdf', 'doc', ?, ?, ?, ?, ?, ?, ?)`,
          [
            root.id,
            `D:\\PerfTest10K\\dir_${i % 50}\\${name}`,
            `dir_${i % 50}\\${name}`,
            name,
            1024 + i,
            1700000000000 + i * 1000,
            hash,
            cat,
            status,
            name,
            1700000000000,
          ],
        );
      }
    });
    const insertMs = performance.now() - tInsertStart;

    const tCountsStart = performance.now();
    const counts = store.counts();
    const countsMs = performance.now() - tCountsStart;

    expect(counts.all).toBe(10000);
    expect(counts.inbox).toBe(2000);
    expect(counts.dupes).toBe(100);
    expect(counts.categories['合同单据']).toBe(2000);
    expect(countsMs).toBeLessThan(2000);

    const tCatStart = performance.now();
    const contractRows = store.query({ category: '合同单据', content: false, limit: 200 });
    const catMs = performance.now() - tCatStart;
    expect(contractRows).toHaveLength(200);
    expect(catMs).toBeLessThan(2000);

    const tSearchStart = performance.now();
    const searchHits = store.query({ q: 'VIP终版', content: false, allVersions: true });
    const searchMs = performance.now() - tSearchStart;
    expect(searchHits).toHaveLength(1);
    expect(searchHits[0].name).toBe('RY26-0832_VIP终版报价单.pdf');
    expect(searchMs).toBeLessThan(2000);

    console.info(
      `PERF 10k baseline: insert=${insertMs.toFixed(1)}ms counts=${countsMs.toFixed(1)}ms catQuery=${catMs.toFixed(1)}ms search=${searchMs.toFixed(1)}ms`,
    );
    store.close();
  });
});
