import { describe, expect, it } from 'vitest';
import { compareClauses, findClauseLink } from '../src/core/clause-comparison';
import { analyzePairRelation } from '../src/core/boardai';
import { scanRoot } from '../src/core/indexer';
import { addFilesToProject, createProject, getBoard, updateProject } from '../src/core/projects';
import { Store } from '../src/core/store';
import { makeTree, tmpDir, WASM } from './helpers';

const quote = (sentence: string, header = '华元 RX18-24 供应商报价单') => ({
  name: '采购资料.txt', text: `${header}\n${sentence}`,
});
function compare(one: string, two: string, headers?: [string, string]) {
  return compareClauses(quote(one, headers?.[0]), quote(two, headers?.[1]), one, two);
}

describe('sourced procurement clauses', () => {
  it('detects mutually exclusive claims on the same item and basis', () => {
    expect(compare('单价为 480 元，运费已包含在报价中。', '单价为 510 元，买方另行支付运费。')).toMatchObject({ kind: 'conflict', key: 'freight' });
    expect(compare('收到订金后 15 天以内交货。', '收到订金后至少 22 天交货。')).toMatchObject({ kind: 'conflict', key: 'delivery' });
    expect(compare('合同签订后订金为 30%。', '合同签订后订金为 40%。')).toMatchObject({ kind: 'conflict', key: 'deposit' });
    expect(compare('发货前结清尾款。', '验收后结清尾款。')).toMatchObject({ kind: 'conflict', key: 'balance' });
    expect(compare('抽检合格率为 98%。', '抽检合格率为 100%。', [
      '华元 RX18-24 质检报告\n报告编号：QC-201', '华元 RX18-24 质检报告\n报告编号：QC-201',
    ])).toMatchObject({ kind: 'conflict', key: 'quality' });
    expect(compare('允許退貨。', '不得退貨。')).toMatchObject({ kind: 'conflict', key: 'returns' });
    expect(compare('供方必须提供第三方验货报告。', '供方无需提供第三方验货报告。')).toMatchObject({ kind: 'conflict', key: 'policy' });
    expect(compare('Freight is included.', 'Freight is excluded.', ['Order\nContract No: C-103', 'Contract No: C-103']))
      .toMatchObject({ kind: 'conflict', key: 'freight' });
  });

  it('distinguishes changes in subject, order, product, versions and calculation basis', () => {
    expect(compare('检验合格率为 99%。', '检验合格率为 96%。', ['华元 RX18-24 质检报告', '迅达 RX18-24 质检报告']))
      .toMatchObject({ kind: 'difference', reason: 'subject' });
    expect(compare('订金为 30%。', '订金为 20%。', ['订单号：PO-301', '订单号：PO-302']))
      .toMatchObject({ kind: 'difference', reason: 'order' });
    expect(compare('保修期限为 12 个月。', '保修期限为 6 个月。', ['华元 RX18-24 报价单', '华元 RX19-24 报价单']))
      .toMatchObject({ kind: 'difference', reason: 'product' });
    expect(compare('运费已包含在报价中。', '运费由买方承担。', ['华元 RX18-24 报价单', '华元 RX18-24 报价单\n本报价替代原报价。']))
      .toMatchObject({ kind: 'difference', reason: 'revision' });
    expect(compare('第一批收到订金后 15 天交货。', '第二批收到订金后 22 天交货。'))
      .toMatchObject({ kind: 'difference', reason: 'condition' });
    expect(compare('合同签署后 15 天交货。', '收到订金后 22 天交货。')).toMatchObject({ kind: 'difference', reason: 'basis' });
    expect(compare('FOB 价不含运费。', 'CIF 价已包含运费。')).toMatchObject({ kind: 'difference', reason: 'condition' });
    expect(compare('含税单价为 510 元。', '未税单价为 460 元。')).toMatchObject({ kind: 'difference', reason: 'basis' });
    expect(compare('收到订金后最多 20 天交货。', '收到订金后 22 天交货。', ['RX18-24 到货需求', '华元 RX18-24 合同']))
      .toMatchObject({ kind: 'difference', reason: 'condition' });
    expect(compare('抽检合格率为 98%。', '复检合格率为 100%。', ['华元 RX18-24 质检报告', '华元 RX18-24 质检报告']))
      .toMatchObject({ kind: 'difference', reason: 'condition' });
  });

  it('avoids casting incomplete, complementary and unrelated claims as a conflict', () => {
    expect(compare('付款条款为订金 30%。', '订金为 30%，发货前结清。')).toMatchObject({ kind: 'compatible' });
    expect(compare('收到订金后最多 20 天交货。', '收到订金后 15 天交货。')).toMatchObject({ kind: 'difference', reason: 'bound' });
    expect(compare('承诺交货需要 22 天。', '收到订金后 22 天交货。')).toMatchObject({ kind: 'compatible' });
    expect(compare('承诺交货需要 15–22 天。', '承诺交货需要 18 天。').kind).not.toBe('conflict');
    expect(compare('报价已经包含运费。', '报价未包含运费。', ['普通报价', '另一份草案'])).toMatchObject({ kind: 'difference', reason: 'scope' });
    expect(compare('保修期限为 12 个月。', '两批货均由供应商安排运输。')).toMatchObject({ kind: 'unrelated' });
    expect(compare('第一批数量为 200 件。', '订金为 30%，发货前结清。')).toMatchObject({ kind: 'unrelated' });
    expect(compare('买方无需支付运费。', '卖方承担运费。').kind).not.toBe('conflict');
  });

  it('recovers an actual same-scope conflict from exact source lines', () => {
    const a = quote('报价有效期至 2026-12-21。\nR18 含税单价为 480 元，运费已包含在报价中。');
    const b = quote('R18 含税单价为 510 元，运费由采购方另行支付。\n付款条款为订金 30%。');
    const link = findClauseLink(a, b);
    expect(link).toMatchObject({ comparison: { kind: 'conflict', key: 'freight' } });
    expect(a.text).toContain(link?.from);
    expect(b.text).toContain(link?.to);
  });

  it('applies the same conflict check to manual two-card analysis and drops the unsupported impact', async () => {
    const store = await Store.open(null, WASM);
    try {
      const library = tmpDir();
      const statements = {
        'a.txt': { title: '华元 RX18-24 报价单', quote: '含税单价为 480 元。' },
        'b.txt': { title: '迅达 RX18-24 报价单', quote: '含税单价为 510 元。' },
        'c.txt': { title: '迅达 RX18-24 售后承诺', quote: '保修期限为 12 个月。' },
      };
      const fullText = (name: string) => {
        const row = statements[name as keyof typeof statements];
        return `${row.title}\n${row.quote}`;
      };
      makeTree(library, Object.fromEntries(Object.keys(statements).map((name) => [name, fullText(name)])));
      const root = store.addRoot(library, 'readonly');
      await scanRoot(store, root);
      const files = store.query({ rootId: root.id, allVersions: true });
      const project = createProject(store, '手动核对报价');
      updateProject(store, project.id, { boardSkin: 'clue' });
      addFilesToProject(store, project.id, files.map((file) => file.id));
      const cards = getBoard(store, project.id).items;
      const id = (name: string) => cards.find((card) => card.fileName === name)!.id;
      const reply = (to: 'b.txt' | 'c.txt') => async () => JSON.stringify({
        relationType: '矛盾冲突', conclusion: '要根据冲突修改评分', impact: '错误的推断',
        fromQuote: statements['a.txt'].quote, toQuote: statements[to].quote,
      });
      const fromFile = (file: (typeof files)[number]) => ({ text: fullText(file.name) });
      const result = await analyzePairRelation(store, null, project.id, id('a.txt'), id('b.txt'), {}, reply('b.txt'), fromFile);
      expect(result.edge.meta).toMatchObject({ relationType: '对比差异', status: 'suggested', summary: expect.stringContaining('供应商不同') });
      expect(result.edge.meta?.impact).toBeUndefined();
      expect(result.card.text).not.toContain('修改评分');
      await expect(analyzePairRelation(store, null, project.id, id('a.txt'), id('c.txt'), {}, reply('c.txt'), fromFile))
        .rejects.toThrow('没有对应的互斥条款');
      expect(getBoard(store, project.id).edges).toHaveLength(1);
    } finally { store.close(); }
  });
});
