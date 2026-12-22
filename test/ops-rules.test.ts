import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkoutAdminItem, recordSealUsage, saveAdminItem } from '../src/core/admin';
import {
  OPS_RULE_TEMPLATES,
  deleteOpsRule,
  dryRunOpsRules,
  listOpsRuleRuns,
  listOpsRules,
  runOpsRules,
  saveOpsRule,
  setOpsRuleEnabled,
  undoOpsRuleRun,
} from '../src/core/ops-rules';
import { listRequisitions } from '../src/core/procurement';
import { listPublish } from '../src/core/publish';
import { listReminders } from '../src/core/reminders';
import { Store } from '../src/core/store';
import { saveOrder } from '../src/core/trade';
import { tmpDir, WASM } from './helpers';

describe('Stage 3: Cross-Module Ops Event Rules Engine (Ops Triggers)', () => {
  it('supports rule CRUD, template instantiation, and respects enabled toggle', async () => {
    const dir = tmpDir('vektor-ops-crud-');
    const store = await Store.open(path.join(dir, 'suku.db'), WASM);

    const tpl = OPS_RULE_TEMPLATES[0];
    const saved = saveOpsRule(store, tpl);
    expect(saved.id).toBeGreaterThan(0);
    expect(saved.enabled).toBe(true);
    expect(listOpsRules(store)).toHaveLength(1);

    setOpsRuleEnabled(store, saved.id, false);
    expect(listOpsRules(store)[0].enabled).toBe(false);

    // Create a matching shipped unpaid sales order; disabled rule must not match in dryRun or run
    saveOrder(store, {
      kind: '销售',
      company: 'Vektor Co',
      party: 'Nordic Buyer AB',
      number: 'SO-2026-001',
      currency: 'USD',
      amount: '12000.00',
      date: '2026-12-01',
      due: '2026-12-20',
      owner: 'Alice',
      products: 'Alloy Housing',
      delivery: '已出货',
      note: '',
    });

    expect(dryRunOpsRules(store, { today: '2026-12-10' })).toHaveLength(0);
    const disabledRun = runOpsRules(store, { today: '2026-12-10' });
    expect(disabledRun.fired).toBe(0);

    deleteOpsRule(store, saved.id);
    expect(listOpsRules(store)).toHaveLength(0);
  });

  it('triggers idempotent payment reminders on shipped orders and supports full undo', async () => {
    const dir = tmpDir('vektor-ops-trade-');
    const store = await Store.open(path.join(dir, 'suku.db'), WASM);

    saveOrder(store, {
      kind: '销售',
      company: 'Vektor Co',
      party: 'Atlas Robotics',
      number: 'SO-2026-088',
      currency: 'USD',
      amount: '8500.00',
      date: '2026-12-02',
      due: '2026-12-25',
      owner: 'Bob',
      products: 'Motor Mount',
      delivery: '已出货',
      note: '',
    });

    const rule = saveOpsRule(store, OPS_RULE_TEMPLATES[0]);

    // Dry-run previews without creating reminders
    const dry = dryRunOpsRules(store, { ruleId: rule.id, today: '2026-12-10' });
    expect(dry).toHaveLength(1);
    expect(dry[0].plannedTitle).toContain('Atlas Robotics');
    expect(dry[0].dueDate).toBe('2026-12-09');
    expect(listReminders(store, '2026-12-10').filter((r) => r.title.includes('Atlas Robotics'))).toHaveLength(0);

    // First run fires once
    const run1 = runOpsRules(store, { ruleId: rule.id, today: '2026-12-10' });
    expect(run1.fired).toBe(1);
    expect(run1.runs).toHaveLength(1);
    expect(listReminders(store, '2026-12-10').filter((r) => r.title.includes('Atlas Robotics'))).toHaveLength(1);
    expect(listOpsRules(store)[0].runCount).toBe(1);

    // Second run is idempotent — skips already-fired event
    const run2 = runOpsRules(store, { ruleId: rule.id, today: '2026-12-10' });
    expect(run2.fired).toBe(0);
    expect(run2.skipped).toBe(1);
    expect(listReminders(store, '2026-12-10').filter((r) => r.title.includes('Atlas Robotics'))).toHaveLength(1);

    // Undo deletes created reminder and marks run undone
    const undone = undoOpsRuleRun(store, run1.runs[0].id);
    expect(undone.undone).toBe(true);
    expect(listReminders(store, '2026-12-10').filter((r) => r.title.includes('Atlas Robotics'))).toHaveLength(0);
    expect(listOpsRuleRuns(store)[0].undone).toBe(true);
  });

  it('triggers social schedule on sample dispatch, draft requisition on low stock, and reminder on unarchived seal use — all undoable', async () => {
    const dir = tmpDir('vektor-ops-multi-');
    const store = await Store.open(path.join(dir, 'suku.db'), WASM);

    // 1. Sample dispatch
    const sampleItem = saveAdminItem(store, {
      code: 'SMP-01',
      name: '样品礼盒',
      category: '样品与礼盒',
      mode: 'consumable',
      totalQty: 50,
      availableQty: 50,
      minStock: 0,
    });
    checkoutAdminItem(store, {
      itemId: sampleItem.id,
      qty: 2,
      person: 'Cathy',
      counterparty: 'Creator Studio X',
      trackingNo: 'SF998877',
      sampleStatus: 'shipped',
      purpose: 'KOL测评',
    });

    // 2. Low-stock item
    const toner = saveAdminItem(store, {
      code: 'SUP-02',
      name: 'A4 打印纸',
      category: '办公耗材',
      mode: 'consumable',
      unit: '箱',
      totalQty: 10,
      availableQty: 1,
      minStock: 5,
    });

    // 3. Unarchived seal usage
    const seal = saveAdminItem(store, {
      code: 'GZ-09',
      name: 'Vektor 公章',
      category: '证件印章',
      mode: 'reusable',
      totalQty: 1,
      availableQty: 1,
    });
    recordSealUsage(store, {
      itemId: seal.id,
      person: 'David',
      counterparty: 'Shenzhen Supplier',
      purpose: '框架采购协议',
      mode: 'cabinet',
    });

    saveOpsRule(store, OPS_RULE_TEMPLATES[1]); // sample_sent -> create_social_schedule
    saveOpsRule(store, OPS_RULE_TEMPLATES[2]); // low_stock -> draft_requisition
    saveOpsRule(store, OPS_RULE_TEMPLATES[3]); // seal_used -> add_reminder

    const summary = runOpsRules(store, { today: '2026-12-12' });
    expect(summary.fired).toBe(3);

    const pubs = listPublish(store, { platform: 'TikTok' });
    expect(pubs).toHaveLength(1);
    expect(pubs[0].note).toContain('Creator Studio X');
    expect(pubs[0].status).toBe('待剪');

    const reqs = listRequisitions(store, { status: 'draft' });
    expect(reqs).toHaveLength(1);
    expect(reqs[0].items[0].adminItemId).toBe(toner.id);
    expect(reqs[0].items[0].qty).toBe(9); // minStock(5)*2 - avail(1)

    const rems = listReminders(store, '2026-12-12');
    expect(rems.some((r) => r.reminderId !== null && r.title.includes('Vektor 公章'))).toBe(true);

    // Dry-run while open requisition exists must yield 0 new items
    expect(dryRunOpsRules(store, { today: '2026-12-12' })).toHaveLength(0);

    // Undo all 3 runs cleanly
    for (const r of summary.runs) {
      expect(undoOpsRuleRun(store, r.id).undone).toBe(true);
    }
    expect(listPublish(store, { platform: 'TikTok' })).toHaveLength(0);
    expect(listRequisitions(store, { status: 'draft' })).toHaveLength(0);
    expect(listReminders(store, '2026-12-12').filter((r) => r.reminderId !== null)).toHaveLength(0);
  });
});
