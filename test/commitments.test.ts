import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SCHEMA_COMMITMENTS, addMonthsClamped, advanceCommitmentDate, collectCommitmentReminders,
  commitmentsSummary, completeCommitmentPeriod, deleteCommitment, ensureCommitmentsSchema,
  exportCommitmentsCsv, listCommitmentLogs, listCommitments, saveCommitment, unlinkCommitmentFiles,
} from '../src/core/commitments';
import { computeReminders, loadStates, markDone } from '../src/core/reminders';
import { Store } from '../src/core/store';
import { tmpDir, WASM } from './helpers';

async function makeStoreWithFiles() {
  const dir = tmpDir();
  const f1 = path.join(dir, '2026写字楼租赁合同.pdf');
  const f2 = path.join(dir, '2026-01房租银行回单.pdf');
  fs.writeFileSync(f1, 'lease contract');
  fs.writeFileSync(f2, 'bank receipt');
  const s = await Store.open(path.join(dir, 'suku.db'), WASM);
  ensureCommitmentsSchema(s);
  const root = s.addRoot(dir, 'readonly', 'off');
  s.run(
    "INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, status, added_at) VALUES (?,?,?,?,?,?,?,?, 'active', ?)",
    [root.id, f1, '2026写字楼租赁合同.pdf', '2026写字楼租赁合同.pdf', 'pdf', 'doc', 14, 1000, 1000],
  );
  const contractFileId = s.lastId();
  s.run(
    "INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, status, added_at) VALUES (?,?,?,?,?,?,?,?, 'active', ?)",
    [root.id, f2, '2026-01房租银行回单.pdf', '2026-01房租银行回单.pdf', 'pdf', 'doc', 12, 2000, 2000],
  );
  const receiptFileId = s.lastId();
  return { s, contractFileId, receiptFileId };
}

describe('commitments core module', () => {
  it('supports idempotent schema init, CRUD, typed meta_json, filters & validation', async () => {
    const { s, contractFileId } = await makeStoreWithFiles();
    expect(SCHEMA_COMMITMENTS).toContain('CREATE TABLE IF NOT EXISTS admin_commitments');
    expect(SCHEMA_COMMITMENTS).toContain('CREATE TABLE IF NOT EXISTS admin_commitment_logs');
    // Calling ensureCommitmentsSchema multiple times is additive and idempotent
    ensureCommitmentsSchema(s);

    const lease = saveCommitment(s, {
      category: 'lease',
      title: '总部A座办公室房租',
      vendor: '星光物业集团',
      accountRef: 'HT-2026-001',
      owner: '陈行政',
      cycle: 'monthly',
      amountCents: 1850000,
      currency: 'cny',
      nextDueDate: '2026-05-31',
      remindDays: [15, 7, 1],
      meta: { address: '高新区A座12楼', depositCents: 3700000 },
      fileId: contractFileId,
      note: '含物业费，需开专票',
    });

    expect(lease.id).toBeGreaterThan(0);
    expect(lease.currency).toBe('CNY');
    expect(lease.remindDays).toEqual([15, 7, 1]);
    expect(lease.meta).toEqual({ address: '高新区A座12楼', depositCents: 3700000 });
    expect(lease.fileId).toBe(contractFileId);
    expect(lease.fileName).toBe('2026写字楼租赁合同.pdf');

    const vehicle = saveCommitment(s, {
      category: 'vehicle',
      title: '商务车年检与商业险',
      vendor: '中国平安',
      owner: '赵司机',
      cycle: 'yearly',
      amountCents: 480000,
      nextDueDate: '2026-06-15',
      meta: { plateNo: '浙A·88888', insuranceCo: '平安车险', mileageKm: 42800 },
    });
    expect(vehicle.remindDays).toEqual([30, 7, 1]);
    expect(vehicle.meta).toEqual({ plateNo: '浙A·88888', insuranceCo: '平安车险', mileageKm: 42800 });

    const compliance = saveCommitment(s, {
      category: 'compliance',
      title: 'ISO9001 年度监督审核',
      vendor: 'SGS通标',
      owner: '王质量',
      cycle: 'yearly',
      amountCents: 1200000,
      nextDueDate: '2026-09-01',
      meta: { regNo: 'CN2024-ISO-991', authority: 'SGS 认证中心' },
    });
    expect(compliance.meta).toEqual({ regNo: 'CN2024-ISO-991', authority: 'SGS 认证中心' });

    // Update existing commitment preserves fileId if omitted, updates fields cleanly
    const updatedLease = saveCommitment(s, {
      id: lease.id,
      category: 'lease',
      title: '总部A座办公室房租（续约）',
      vendor: '星光物业集团',
      owner: '陈行政',
      cycle: 'monthly',
      amountCents: 1900000,
      nextDueDate: '2026-05-31',
      remindDays: [30, 7, 1],
      meta: { address: '高新区A座12楼', depositCents: 3800000 },
    });
    expect(updatedLease.title).toBe('总部A座办公室房租（续约）');
    expect(updatedLease.amountCents).toBe(1900000);
    expect(updatedLease.fileId).toBe(contractFileId);

    // Filtering by category, q (including meta fields), owner
    expect(listCommitments(s, { category: 'vehicle' })).toHaveLength(1);
    expect(listCommitments(s, { q: '浙A·88888' }).map((x) => x.id)).toEqual([vehicle.id]);
    expect(listCommitments(s, { q: 'CN2024-ISO' }).map((x) => x.id)).toEqual([compliance.id]);
    expect(listCommitments(s, { owner: '陈行政' }).map((x) => x.id)).toEqual([lease.id]);

    // Validation guards
    expect(() => saveCommitment(s, { title: '   ' })).toThrow(/不能为空/);
    expect(() => saveCommitment(s, { title: '坏日期', nextDueDate: '2026-99-01' })).toThrow(/格式不正确/);
    expect(() => saveCommitment(s, { title: '负金额', amountCents: -100 })).toThrow(/非负/);

    // Delete cascades cleanly
    deleteCommitment(s, compliance.id);
    expect(listCommitments(s)).toHaveLength(2);

    s.close();
  });

  it('rolls over due dates across monthly/quarterly/semiannual/yearly/once with month-end clamping', async () => {
    // Pure date helper assertions
    expect(addMonthsClamped('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsClamped('2024-01-31', 1)).toBe('2024-02-29'); // leap year
    expect(advanceCommitmentDate('2026-01-31', 'quarterly')).toBe('2026-04-30');
    expect(advanceCommitmentDate('2026-08-31', 'semiannual')).toBe('2027-02-28');
    expect(advanceCommitmentDate('2024-02-29', 'yearly')).toBe('2025-02-28');
    expect(advanceCommitmentDate('2026-06-01', 'once')).toBe('2026-06-01');

    const { s, receiptFileId } = await makeStoreWithFiles();

    const monthly = saveCommitment(s, {
      category: 'lease',
      title: '月付房租',
      owner: '林行政',
      cycle: 'monthly',
      amountCents: 1000000,
      nextDueDate: '2026-01-31',
    });
    const quarterly = saveCommitment(s, {
      category: 'utility',
      title: '季度园区物业费',
      owner: '林行政',
      cycle: 'quarterly',
      amountCents: 300000,
      nextDueDate: '2026-01-31',
    });
    const yearly = saveCommitment(s, {
      category: 'insurance',
      title: '雇主责任险',
      owner: '周财务',
      cycle: 'yearly',
      amountCents: 600000,
      nextDueDate: '2024-02-29',
    });
    const once = saveCommitment(s, {
      category: 'compliance',
      title: '新厂区环评一次性验收',
      owner: '张经理',
      cycle: 'once',
      amountCents: 250000,
      nextDueDate: '2026-03-15',
    });

    // Monthly Jan 31 -> Feb 28
    const rMonthly = completeCommitmentPeriod(s, {
      commitmentId: monthly.id,
      completedDate: '2026-01-30',
      amountCents: 1020000,
      handler: '李出纳',
      fileId: receiptFileId,
      note: '含200元公摊电费',
    });
    expect(rMonthly.previousDueDate).toBe('2026-01-31');
    expect(rMonthly.nextDueDate).toBe('2026-02-28');
    expect(rMonthly.commitment.nextDueDate).toBe('2026-02-28');
    expect(rMonthly.commitment.status).toBe('active');
    expect(rMonthly.log.periodDueDate).toBe('2026-01-31');
    expect(rMonthly.log.completedDate).toBe('2026-01-30');
    expect(rMonthly.log.amountCents).toBe(1020000);
    expect(rMonthly.log.handler).toBe('李出纳');
    expect(rMonthly.log.fileId).toBe(receiptFileId);
    expect(rMonthly.log.fileName).toBe('2026-01房租银行回单.pdf');

    // Quarterly Jan 31 -> Apr 30
    const rQuarterly = completeCommitmentPeriod(s, {
      commitmentId: quarterly.id,
      completedDate: '2026-01-31',
    });
    expect(rQuarterly.commitment.nextDueDate).toBe('2026-04-30');
    expect(rQuarterly.log.amountCents).toBe(300000);
    expect(rQuarterly.log.handler).toBe('林行政'); // defaults to owner

    // Yearly leap day Feb 29 -> next year Feb 28
    const rYearly = completeCommitmentPeriod(s, {
      commitmentId: yearly.id,
      completedDate: '2024-02-28',
    });
    expect(rYearly.commitment.nextDueDate).toBe('2025-02-28');

    // Once -> marks status = 'ended'
    const rOnce = completeCommitmentPeriod(s, {
      commitmentId: once.id,
      completedDate: '2026-03-14',
    });
    expect(rOnce.commitment.status).toBe('ended');
    expect(rOnce.commitment.nextDueDate).toBe('2026-03-15');

    // Logs query: all vs filtered by commitmentId
    expect(listCommitmentLogs(s)).toHaveLength(4);
    expect(listCommitmentLogs(s, monthly.id)).toHaveLength(1);
    expect(listCommitmentLogs(s, once.id)).toHaveLength(1);

    // Deleting commitment cascades its logs
    deleteCommitment(s, monthly.id);
    expect(listCommitmentLogs(s, monthly.id)).toHaveLength(0);
    expect(listCommitmentLogs(s)).toHaveLength(3);

    s.close();
  });

  it('re-arms collectCommitmentReminders under the new date key after rollover', async () => {
    const { s } = await makeStoreWithFiles();
    const sub = saveCommitment(s, {
      category: 'subscription',
      title: '企业邮箱与域名',
      vendor: '阿里云',
      owner: 'IT小吴',
      cycle: 'monthly',
      amountCents: 50000,
      nextDueDate: '2026-05-31',
      remindDays: [10, 3, 1],
    });
    saveCommitment(s, {
      category: 'subscription',
      title: '已暂停的测试软件',
      cycle: 'monthly',
      amountCents: 10000,
      nextDueDate: '2026-05-20',
      status: 'paused',
    });

    // Only active item with valid date is emitted
    const src1 = collectCommitmentReminders(s, '2026-05-25');
    expect(src1).toHaveLength(1);
    expect(src1[0].key).toBe(`admin-commit:${sub.id}:2026-05-31`);
    expect(src1[0].remindDays).toEqual([10, 3, 1]);

    // Marking current period reminder done sets its state to 'done'
    markDone(s, src1[0].key);
    const itemsBefore = computeReminders(src1, loadStates(s), '2026-05-25');
    expect(itemsBefore[0].status).toBe('done');

    // Complete period -> rolls over to 2026-06-30 -> brand new reminder key re-arms!
    completeCommitmentPeriod(s, { commitmentId: sub.id, completedDate: '2026-05-25' });
    const src2 = collectCommitmentReminders(s, '2026-06-25');
    expect(src2).toHaveLength(1);
    expect(src2[0].key).toBe(`admin-commit:${sub.id}:2026-06-30`);

    const itemsAfter = computeReminders(src2, loadStates(s), '2026-06-25');
    expect(itemsAfter[0].status).toBe('active');
    expect(itemsAfter[0].daysLeft).toBe(5);
    expect(itemsAfter[0].threshold).toBe(10);

    s.close();
  });

  it('computes monthly normalized fixed burn, due30, overdue & active summary accurately', async () => {
    const { s } = await makeStoreWithFiles();
    const refToday = '2026-06-01';

    // Monthly: 1000 CNY/mo (100000 cents), due in 10 days -> in due30
    saveCommitment(s, {
      category: 'lease', title: '仓库月租', cycle: 'monthly', amountCents: 100000, nextDueDate: '2026-06-11',
    });
    // Quarterly: 3000 CNY/qtr -> 100000 cents/mo, overdue by 2 days -> in overdue
    saveCommitment(s, {
      category: 'utility', title: '季度水电', cycle: 'quarterly', amountCents: 300000, nextDueDate: '2026-05-30',
    });
    // Semiannual: 6000 CNY/6mo -> 100000 cents/mo, due in 30 days -> in due30 (boundary inclusive)
    saveCommitment(s, {
      category: 'subscription', title: '半年ERP费', cycle: 'semiannual', amountCents: 600000, nextDueDate: '2026-07-01',
    });
    // Yearly: 12000 CNY/yr -> 100000 cents/mo, due in 60 days -> not due30
    saveCommitment(s, {
      category: 'insurance', title: '年度团意险', cycle: 'yearly', amountCents: 1200000, nextDueDate: '2026-07-31',
    });
    // Once: 500 CNY -> 0 monthly burn, due today -> in due30
    saveCommitment(s, {
      category: 'compliance', title: '一次性认证费', cycle: 'once', amountCents: 50000, nextDueDate: '2026-06-01',
    });
    // Paused & Ended: excluded from active/burn/due/overdue
    saveCommitment(s, {
      category: 'subscription', title: '暂停SaaS', cycle: 'monthly', amountCents: 99900, nextDueDate: '2026-06-05', status: 'paused',
    });
    saveCommitment(s, {
      category: 'vehicle', title: '已处置旧车', cycle: 'yearly', amountCents: 500000, nextDueDate: '2026-05-01', status: 'ended',
    });

    const sum = commitmentsSummary(s, refToday);
    expect(sum.monthlyFixedBurnCents).toBe(400000); // 100k + 100k + 100k + 100k + 0
    expect(sum.monthlyBurnByCurrency).toEqual({ CNY: 400000 });
    expect(sum.due30Count).toBe(3); // 06-11, 07-01, 06-01
    expect(sum.due30Cents).toBe(100000 + 600000 + 50000);
    expect(sum.overdueCount).toBe(1); // 05-30
    expect(sum.overdueCents).toBe(300000);
    expect(sum.activeCount).toBe(5);
    expect(sum.pausedCount).toBe(1);
    expect(sum.endedCount).toBe(1);
    expect(sum.totalCount).toBe(7);

    s.close();
  });

  it('unlinks deleted file records cleanly while preserving file_name on commitments and logs', async () => {
    const { s, contractFileId, receiptFileId } = await makeStoreWithFiles();

    const item = saveCommitment(s, {
      category: 'lease',
      title: '写字楼租赁',
      cycle: 'monthly',
      amountCents: 500000,
      nextDueDate: '2026-05-01',
      fileId: contractFileId,
    });
    const done = completeCommitmentPeriod(s, {
      commitmentId: item.id,
      completedDate: '2026-05-01',
      fileId: receiptFileId,
    });
    expect(item.fileId).toBe(contractFileId);
    expect(done.log.fileId).toBe(receiptFileId);

    // Unlink files then delete file records from index
    unlinkCommitmentFiles(s, [contractFileId, receiptFileId]);
    s.deleteFileRecords([contractFileId, receiptFileId]);

    const reloadedItem = listCommitments(s)[0];
    expect(reloadedItem.fileId).toBeNull();
    expect(reloadedItem.fileName).toBe('2026写字楼租赁合同.pdf');

    const reloadedLog = listCommitmentLogs(s, item.id)[0];
    expect(reloadedLog.fileId).toBeNull();
    expect(reloadedLog.fileName).toBe('2026-01房租银行回单.pdf');

    s.close();
  });

  it('exports UTF-8 BOM CSV with escaped values, meta extras, and active filters', async () => {
    const { s, contractFileId } = await makeStoreWithFiles();
    saveCommitment(s, {
      category: 'vehicle',
      title: '商务车, "GL8" 年检',
      vendor: '上汽通用',
      accountRef: 'VIN-8899',
      owner: '赵司机',
      cycle: 'yearly',
      amountCents: 358050,
      currency: 'CNY',
      nextDueDate: '2026-10-01',
      meta: { plateNo: '沪A88888', insuranceCo: '人保', mileageKm: 51200 },
      fileId: contractFileId,
      note: '含交强险与商业险',
    });
    saveCommitment(s, {
      category: 'subscription',
      title: 'Adobe Creative Cloud',
      vendor: 'Adobe',
      cycle: 'monthly',
      amountCents: 60000,
      currency: 'USD',
      nextDueDate: '2026-07-01',
    });

    const fullCsv = exportCommitmentsCsv(s);
    expect(fullCsv.startsWith('\uFEFF')).toBe(true);
    expect(fullCsv).toContain('类别,事项名称,供应商/收款方');
    expect(fullCsv).toContain('公司车辆,"商务车, ""GL8"" 年检",上汽通用,VIN-8899,赵司机,按年,3580.50,CNY,2026-10-01');
    expect(fullCsv).toContain('车牌 沪A88888 / 承保 人保 / 里程 51200km');
    expect(fullCsv).toContain('2026写字楼租赁合同.pdf');
    expect(fullCsv).toContain('Adobe Creative Cloud');

    const filteredCsv = exportCommitmentsCsv(s, { category: 'vehicle' });
    expect(filteredCsv).toContain('沪A88888');
    expect(filteredCsv).not.toContain('Adobe Creative Cloud');

    s.close();
  });

  it('computes multi-currency due30ByCurrency, overdueByCurrency, and monthlyBurnByCurrency', async () => {
    const { s } = await makeStoreWithFiles();
    saveCommitment(s, {
      category: 'lease',
      title: '国内办公室租金',
      cycle: 'monthly',
      amountCents: 1000000,
      currency: 'CNY',
      nextDueDate: '2026-06-10', // due in 9d
    });
    saveCommitment(s, {
      category: 'subscription',
      title: 'AWS Cloud',
      cycle: 'monthly',
      amountCents: 20000,
      currency: 'USD',
      nextDueDate: '2026-06-20', // due in 19d
    });
    saveCommitment(s, {
      category: 'subscription',
      title: 'EU ERP License',
      cycle: 'yearly',
      amountCents: 120000,
      currency: 'EUR',
      nextDueDate: '2026-05-20', // overdue by 12d
    });

    const sum = commitmentsSummary(s, '2026-06-01');
    expect(sum.monthlyBurnByCurrency).toEqual({ CNY: 1000000, USD: 20000, EUR: 10000 });
    expect(sum.due30Count).toBe(2);
    expect(sum.due30ByCurrency).toEqual({ CNY: 1000000, USD: 20000 });
    expect(sum.overdueCount).toBe(1);
    expect(sum.overdueByCurrency).toEqual({ EUR: 120000 });
    s.close();
  });
});
