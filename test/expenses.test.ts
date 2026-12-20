import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildExpenseFormDraft,
  collectExpenseReminders,
  deleteAdvance,
  deleteExpense,
  ensureExpensesSchema,
  expenseSummary,
  exportExpensesCsv,
  getExpense,
  listAdvances,
  listExpenses,
  normalizeInvoiceNo,
  saveAdvance,
  saveExpense,
  SCHEMA_EXPENSES,
  setExpenseFormKey,
  setExpenseStatus,
  settleAdvanceDirect,
  unlinkExpenseFiles,
} from '../src/core/expenses';
import { archiveInvoice, deleteInvoice, exportInvoicesCsv, listInvoiceClaimMap } from '../src/core/invoices';
import { computeReminders } from '../src/core/reminders';
import { Store } from '../src/core/store';
import { tmpDir, WASM } from './helpers';

async function makeStoreWithFile() {
  const dir = tmpDir('suku-exp-');
  const fp = path.join(dir, '高铁电子发票.pdf');
  fs.writeFileSync(fp, 'dummy invoice pdf');
  const store = await Store.open(path.join(dir, 'suku.db'), WASM);
  ensureExpensesSchema(store);
  const root = store.addRoot(dir, 'readonly', 'off');
  store.run(
    "INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, status, added_at) VALUES (?,?,?,?,?,?,?,?, 'active', ?)",
    [root.id, fp, '高铁电子发票.pdf', '高铁电子发票.pdf', 'pdf', 'doc', 17, 1000, 1000],
  );
  const fileId = store.lastId();
  return { store, fileId };
}

describe('Module 3: Expense Claims, Travel Advances & Invoice Deduplication', () => {
  it('initializes schema idempotently and unlinks deleted files while preserving fileName', async () => {
    const { store, fileId } = await makeStoreWithFile();
    expect(SCHEMA_EXPENSES).toContain('admin_advances');
    expect(SCHEMA_EXPENSES).toContain('admin_expenses');
    expect(SCHEMA_EXPENSES).toContain('admin_expense_items');
    // Calling again is a safe no-op
    ensureExpensesSchema(store);

    const exp = saveExpense(store, {
      applicant: '林青',
      department: '销售部',
      category: 'travel',
      title: '杭州出差高铁票',
      claimDate: '2026-11-10',
      items: [
        { itemDate: '2026-11-09', feeType: '高铁', description: '上海虹桥-杭州东', amountCents: 7300, fileId },
      ],
    });
    expect(exp.items[0].fileId).toBe(fileId);
    expect(exp.items[0].fileName).toBe('高铁电子发票.pdf');

    unlinkExpenseFiles(store, [fileId]);
    const after = getExpense(store, exp.id)!;
    expect(after.items[0].fileId).toBeNull();
    expect(after.items[0].fileName).toBe('高铁电子发票.pdf');
    store.close();
  });

  it('supports advance CRUD, auto-numbering ADV-YYYYMM-NNN, filtering, and paid-expense delete guard', async () => {
    const store = await Store.open(null, WASM);
    ensureExpensesSchema(store);

    const a1 = saveAdvance(store, {
      applicant: '林青',
      empCode: 'E001',
      department: '销售部',
      kind: 'travel',
      purpose: '广州展会预支',
      amountCents: 200000,
      issuedDate: '2026-11-02',
      expectedSettleDate: '2026-11-20',
    });
    const a2 = saveAdvance(store, {
      applicant: '周明',
      department: '行政部',
      kind: 'petty_cash',
      purpose: '前台零星采买',
      amountCents: 50000,
      issuedDate: '2026-11-05',
      expectedSettleDate: '2026-11-30',
    });

    expect(a1.code).toBe('ADV-202611-001');
    expect(a2.code).toBe('ADV-202611-002');
    expect(a1.status).toBe('open');
    expect(a1.remainingCents).toBe(200000);

    // Update advance
    const a1Updated = saveAdvance(store, {
      ...a1,
      purpose: '广州秋季展会差旅预支',
      amountCents: 250000,
    });
    expect(a1Updated.purpose).toBe('广州秋季展会差旅预支');
    expect(a1Updated.remainingCents).toBe(250000);

    // Filter advances
    expect(listAdvances(store, { kind: 'petty_cash' }).map((a) => a.id)).toEqual([a2.id]);
    expect(listAdvances(store, { q: '广州' }).map((a) => a.id)).toEqual([a1.id]);

    // Unused advance can be deleted cleanly
    deleteAdvance(store, a2.id);
    expect(listAdvances(store).map((a) => a.id)).toEqual([a1.id]);

    // Link a1 to a paid expense -> deleteAdvance must refuse
    const exp = saveExpense(store, {
      applicant: '林青',
      department: '销售部',
      category: 'travel',
      title: '广州展会报销',
      claimDate: '2026-11-18',
      offsetAdvanceId: a1.id,
      offsetCents: 100000,
      items: [{ itemDate: '2026-11-12', feeType: '住宿', description: '酒店 3 晚', amountCents: 150000 }],
    });
    setExpenseStatus(store, exp.id, 'paid', { approver: '陈总', paidDate: '2026-11-19' });

    expect(() => deleteAdvance(store, a1.id)).toThrow(/已付款报销单|无法删除/);
    store.close();
  });

  it('creates multi-item expenses with auto EXP-YYYYMM-NNN code, totals, and offset validation', async () => {
    const store = await Store.open(null, WASM);
    ensureExpensesSchema(store);

    const adv = saveAdvance(store, {
      applicant: '王芳',
      department: '市场部',
      kind: 'travel',
      purpose: '深圳客户拜访',
      amountCents: 100000,
      issuedDate: '2026-12-01',
      expectedSettleDate: '2026-12-15',
    });

    // Reject offset exceeding remaining advance
    expect(() =>
      saveExpense(store, {
        applicant: '王芳',
        department: '市场部',
        title: '超额冲账测试',
        claimDate: '2026-12-08',
        offsetAdvanceId: adv.id,
        offsetCents: 120000,
        items: [{ feeType: '机票', amountCents: 150000 }],
      }),
    ).toThrow(/超过.*余额/);

    // Reject offset exceeding totalCents
    expect(() =>
      saveExpense(store, {
        applicant: '王芳',
        department: '市场部',
        title: '冲账大于报销测试',
        claimDate: '2026-12-08',
        offsetAdvanceId: adv.id,
        offsetCents: 80000,
        items: [{ feeType: '打车', amountCents: 50000 }],
      }),
    ).toThrow(/不能超过报销总额/);

    const e1 = saveExpense(store, {
      applicant: '王芳',
      empCode: 'E008',
      department: '市场部',
      category: 'travel',
      title: '深圳客户拜访差旅',
      claimDate: '2026-12-08',
      offsetAdvanceId: adv.id,
      offsetCents: 100000,
      items: [
        { itemDate: '2026-12-02', feeType: '机票', description: '往返航班', amountCents: 128000, invoiceNo: 'inv-2026 0001' },
        { itemDate: '2026-12-03', feeType: '住宿', description: '福田酒店', amountCents: 62000, invoiceNo: 'INV-20260002' },
        { itemDate: '2026-12-04', feeType: '打车', description: '机场快车', amountCents: 10000 },
      ],
    });
    const e2 = saveExpense(store, {
      applicant: '李雷',
      department: '行政部',
      category: 'office',
      title: '办公文具采购',
      claimDate: '2026-12-09',
      items: [{ itemDate: '2026-12-09', feeType: '耗材', description: 'A4 打印纸', amountCents: 18500 }],
    });

    expect(e1.code).toBe('EXP-202612-001');
    expect(e2.code).toBe('EXP-202612-002');
    expect(e1.totalCents).toBe(200000);
    expect(e1.offsetCents).toBe(100000);
    expect(e1.netPayCents).toBe(100000);
    expect(e1.offsetAdvanceCode).toBe(adv.code);
    expect(e1.items).toHaveLength(3);
    expect(e1.items[0].invoiceNo).toBe('INV-20260001');
    expect(normalizeInvoiceNo(' inv-2026 0001 ')).toBe('INV-20260001');
    store.close();
  });

  it('enforces strict duplicate invoiceId & normalized invoiceNo checks and allows reuse after rejection', async () => {
    const store = await Store.open(null, WASM);
    ensureExpensesSchema(store);

    // Reject duplicate invoiceNo within the same expense
    expect(() =>
      saveExpense(store, {
        applicant: '林青',
        title: '同单重复发票',
        claimDate: '2026-11-10',
        items: [
          { feeType: '餐饮', amountCents: 10000, invoiceNo: '2411000099' },
          { feeType: '餐饮', amountCents: 20000, invoiceNo: ' 2411 000099 ' },
        ],
      }),
    ).toThrow(/重复发票号/);

    const e1 = saveExpense(store, {
      applicant: '林青',
      title: '客户接待餐费',
      claimDate: '2026-11-10',
      items: [
        {
          feeType: '餐饮',
          description: '晚宴发票',
          amountCents: 88000,
          invoiceId: 'inv-hash-aaa111',
          invoiceNo: '2411-889900',
        },
      ],
    });

    // Reject duplicate invoiceId in another expense
    expect(() =>
      saveExpense(store, {
        applicant: '周明',
        title: '重复使用同 ID 发票',
        claimDate: '2026-11-11',
        items: [{ feeType: '餐饮', amountCents: 88000, invoiceId: 'inv-hash-aaa111', invoiceNo: 'OTHER-NO' }],
      }),
    ).toThrow(/已被报销单.*EXP-202611-001/);

    // Reject duplicate normalized invoiceNo (case/space insensitive) in another expense
    expect(() =>
      saveExpense(store, {
        applicant: '周明',
        title: '重复使用同票号发票',
        claimDate: '2026-11-11',
        items: [{ feeType: '餐饮', amountCents: 88000, invoiceNo: '  2411-889900 ' }],
      }),
    ).toThrow(/发票号 2411-889900 已被报销单.*EXP-202611-001/);

    // Updating the SAME expense with its own invoice must succeed
    const e1Updated = saveExpense(store, {
      id: e1.id,
      applicant: '林青',
      title: '客户接待餐费（补充说明）',
      claimDate: '2026-11-10',
      items: [
        {
          feeType: '餐饮',
          description: '晚宴发票（含酒水）',
          amountCents: 88000,
          invoiceId: 'inv-hash-aaa111',
          invoiceNo: '2411-889900',
        },
      ],
    });
    expect(e1Updated.title).toContain('补充说明');

    // Reject e1 -> invoiceId and invoiceNo are released for reuse!
    setExpenseStatus(store, e1.id, 'rejected', { approver: '财务', note: '发票抬头错误，请重新提单' });

    const e2 = saveExpense(store, {
      applicant: '林青',
      title: '重新提交-客户接待餐费',
      claimDate: '2026-11-12',
      items: [
        {
          feeType: '餐饮',
          description: '晚宴发票',
          amountCents: 88000,
          invoiceId: 'inv-hash-aaa111',
          invoiceNo: '2411-889900',
        },
      ],
    });
    expect(e2.id).toBeGreaterThan(e1.id);

    // Trying to reopen rejected e1 now that e2 owns the invoice MUST fail
    expect(() => setExpenseStatus(store, e1.id, 'draft')).toThrow(/已被报销单/);
    store.close();
  });

  it('atomically applies advance offset on paid and reverses on status change or delete', async () => {
    const store = await Store.open(null, WASM);
    ensureExpensesSchema(store);

    const adv = saveAdvance(store, {
      applicant: '陈雪',
      department: '销售部',
      kind: 'travel',
      purpose: '北京拜访预支',
      amountCents: 300000,
      issuedDate: '2026-11-01',
      expectedSettleDate: '2026-11-30',
    });

    // Draft / submitted / approved do NOT deduct advance yet
    const exp1 = saveExpense(store, {
      applicant: '陈雪',
      department: '销售部',
      category: 'travel',
      title: '北京行程第1笔',
      claimDate: '2026-11-10',
      offsetAdvanceId: adv.id,
      offsetCents: 120000,
      items: [{ feeType: '机票酒店', amountCents: 150000 }],
    });
    setExpenseStatus(store, exp1.id, 'submitted');
    setExpenseStatus(store, exp1.id, 'approved', { approver: '李总' });
    expect(listAdvances(store)[0].settledCents).toBe(0);
    expect(listAdvances(store)[0].status).toBe('open');

    // Mark exp1 paid -> advance becomes partial (1200 / 3000 settled)
    const exp1Paid = setExpenseStatus(store, exp1.id, 'paid', { paidDate: '2026-11-12' });
    expect(exp1Paid.paidDate).toBe('2026-11-12');
    let curAdv = listAdvances(store)[0];
    expect(curAdv.settledCents).toBe(120000);
    expect(curAdv.remainingCents).toBe(180000);
    expect(curAdv.status).toBe('partial');

    // Second expense offsets remaining 1800 -> advance becomes settled
    const exp2 = saveExpense(store, {
      applicant: '陈雪',
      department: '销售部',
      category: 'travel',
      title: '北京行程第2笔',
      claimDate: '2026-11-14',
      offsetAdvanceId: adv.id,
      offsetCents: 180000,
      items: [{ feeType: '交通餐饮', amountCents: 180000 }],
    });
    setExpenseStatus(store, exp2.id, 'paid', { paidDate: '2026-11-15' });
    curAdv = listAdvances(store)[0];
    expect(curAdv.settledCents).toBe(300000);
    expect(curAdv.remainingCents).toBe(0);
    expect(curAdv.status).toBe('settled');

    // Transition exp2 out of paid -> reverses 1800, advance returns to partial
    const exp2Reverted = setExpenseStatus(store, exp2.id, 'approved');
    expect(exp2Reverted.paidDate).toBe('');
    curAdv = listAdvances(store)[0];
    expect(curAdv.settledCents).toBe(120000);
    expect(curAdv.remainingCents).toBe(180000);
    expect(curAdv.status).toBe('partial');

    // Delete paid exp1 -> reverses 1200, advance returns to open with 0 settled
    deleteExpense(store, exp1.id);
    curAdv = listAdvances(store)[0];
    expect(curAdv.settledCents).toBe(0);
    expect(curAdv.remainingCents).toBe(300000);
    expect(curAdv.status).toBe('open');
    expect(getExpense(store, exp1.id)).toBeNull();
    store.close();
  });

  it('emits both advance settlement and pending-approval expense reminders', async () => {
    const store = await Store.open(null, WASM);
    ensureExpensesSchema(store);

    const openAdv = saveAdvance(store, {
      applicant: '赵敏',
      department: '市场部',
      kind: 'travel',
      purpose: '成都出差',
      amountCents: 150000,
      issuedDate: '2026-11-01',
      expectedSettleDate: '2026-11-20',
      status: 'open',
    });
    saveAdvance(store, {
      applicant: '钱程',
      department: '行政部',
      kind: 'petty_cash',
      purpose: '已结清备用金',
      amountCents: 50000,
      settledCents: 50000,
      issuedDate: '2026-11-01',
      expectedSettleDate: '2026-11-20',
      status: 'settled',
    });
    saveAdvance(store, {
      applicant: '孙悦',
      department: '研发部',
      kind: 'loan',
      purpose: '草稿借款',
      amountCents: 80000,
      issuedDate: '2026-11-01',
      expectedSettleDate: '2026-11-20',
      status: 'draft',
    });

    const submittedExp = saveExpense(store, {
      applicant: '赵敏',
      department: '市场部',
      category: 'travel',
      title: '成都差旅报销',
      claimDate: '2026-11-10',
      status: 'submitted',
      items: [{ feeType: '机票', amountCents: 95000 }],
    });
    saveExpense(store, {
      applicant: '周明',
      department: '行政部',
      category: 'office',
      title: '草稿报销',
      claimDate: '2026-11-10',
      status: 'draft',
      items: [{ feeType: '快递', amountCents: 3500 }],
    });

    const sources = collectExpenseReminders(store, '2026-11-15');
    expect(sources).toHaveLength(2);

    const advRem = sources.find((s) => s.key === `admin-advance:${openAdv.id}:2026-11-20`);
    expect(advRem).toBeDefined();
    expect(advRem?.remindDays).toEqual([7, 1, 0]);
    expect(advRem?.title).toContain('赵敏');
    expect(advRem?.title).toContain('1500.00');

    const expRem = sources.find((s) => s.key === `admin-expense-pending:${submittedExp.id}:2026-11-15`);
    expect(expRem).toBeDefined();
    expect(expRem?.remindDays).toEqual([0]);
    expect(expRem?.dueDate).toBe('2026-11-15');
    expect(expRem?.title).toContain('成都差旅报销');

    // Verify compatibility with computeReminders
    const computed = computeReminders(sources, new Map(), '2026-11-15');
    expect(computed.find((c) => c.key === expRem!.key)?.status).toBe('due');
    expect(computed.find((c) => c.key === advRem!.key)?.status).toBe('active');
    store.close();
  });

  it('computes monthly summary by category & department and exports UTF-8 BOM CSV', async () => {
    const store = await Store.open(null, WASM);
    ensureExpensesSchema(store);

    saveAdvance(store, {
      applicant: '林青',
      department: '销售部',
      amountCents: 200000,
      issuedDate: '2026-11-01',
      expectedSettleDate: '2026-11-30',
    });

    const e1 = saveExpense(store, {
      applicant: '林青',
      empCode: 'E001',
      department: '销售部',
      category: 'travel',
      title: '华东客户拜访, 含高铁与酒店',
      claimDate: '2026-11-06',
      status: 'submitted',
      items: [{ itemDate: '2026-11-05', feeType: '差旅', amountCents: 120000, invoiceNo: 'FP-001' }],
    });
    const e2 = saveExpense(store, {
      applicant: '周明',
      department: '行政部',
      category: 'office',
      title: '11月快递费',
      claimDate: '2026-11-08',
      status: 'approved',
      items: [{ itemDate: '2026-11-08', feeType: '快递', amountCents: 30000, invoiceNo: 'FP-002' }],
    });
    setExpenseStatus(store, e2.id, 'paid', { approver: '张总', paidDate: '2026-11-09' });

    // Rejected claim in same month should NOT count toward monthly total
    saveExpense(store, {
      applicant: '李雷',
      department: '行政部',
      category: 'office',
      title: '驳回单据',
      claimDate: '2026-11-10',
      status: 'rejected',
      items: [{ feeType: '其他', amountCents: 99900 }],
    });

    // Paid claim in an earlier month of same year counts toward yearPaidCents
    const ePrev = saveExpense(store, {
      applicant: '林青',
      department: '销售部',
      category: 'exhibition',
      title: '9月展会搭台',
      claimDate: '2026-09-12',
      items: [{ feeType: '展会', amountCents: 500000 }],
    });
    setExpenseStatus(store, ePrev.id, 'paid', { paidDate: '2026-09-20' });

    const sum = expenseSummary(store, '2026-11');
    expect(sum.month).toBe('2026-11');
    expect(sum.monthTotalCents).toBe(150000);
    expect(sum.monthPaidCents).toBe(30000);
    expect(sum.yearPaidCents).toBe(530000);
    expect(sum.pendingApprovalCount).toBe(1);
    expect(sum.openAdvanceCount).toBe(1);
    expect(sum.openAdvanceBalanceCents).toBe(200000);
    expect(sum.byCategory).toEqual([
      { category: 'travel', count: 1, totalCents: 120000 },
      { category: 'office', count: 1, totalCents: 30000 },
    ]);
    expect(sum.byDepartment).toEqual([
      { department: '销售部', count: 1, totalCents: 120000 },
      { department: '行政部', count: 1, totalCents: 30000 },
    ]);

    // Filter listExpenses by month
    expect(listExpenses(store, { month: '2026-11' })).toHaveLength(3);

    // CSV export with UTF-8 BOM and proper escaping
    const csv = exportExpensesCsv(store, { month: '2026-11' });
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('单号,申请日期,申请人');
    expect(csv).toContain(e1.code);
    expect(csv).toContain('"华东客户拜访, 含高铁与酒店"');
    expect(csv).toContain('1200.00');
    expect(csv).toContain('FP-001');
    store.close();
  });

  it('tracks multi-currency summaries, direct cash advance settlement, form draft prefill, and invoice claim/delete/CSV', async () => {
    const dir = tmpDir('suku-exp-v2-');
    const store = await Store.open(path.join(dir, 'suku.db'), WASM);
    ensureExpensesSchema(store);

    // Multi-currency advances & direct cash settlement
    const advUsd = saveAdvance(store, {
      applicant: '林青',
      empCode: 'E001',
      department: '海外部',
      kind: 'travel',
      purpose: '德国展会备用金',
      amountCents: 100000,
      currency: 'USD',
      issuedDate: '2026-11-01',
    });
    const advCny = saveAdvance(store, {
      applicant: '周明',
      department: '行政部',
      kind: 'petty_cash',
      purpose: '日常零星备用金',
      amountCents: 50000,
      currency: 'CNY',
      issuedDate: '2026-11-02',
    });
    const advDraft = saveAdvance(store, {
      applicant: '王五',
      amountCents: 10000,
      status: 'draft',
    });

    expect(() => settleAdvanceDirect(store, advDraft.id, 5000)).toThrow(/草稿/);
    expect(() => settleAdvanceDirect(store, advUsd.id, 150000)).toThrow(/超过未冲余额/);
    expect(() => settleAdvanceDirect(store, advUsd.id, 0)).toThrow(/大于 0/);

    const partial = settleAdvanceDirect(store, advUsd.id, 40000, '退回部分美元现金');
    expect(partial.status).toBe('partial');
    expect(partial.settledCents).toBe(40000);
    expect(partial.remainingCents).toBe(60000);
    expect(partial.note).toContain('退回部分美元现金');

    const full = settleAdvanceDirect(store, advCny.id, 50000, '银行转账退回');
    expect(full.status).toBe('settled');
    expect(full.remainingCents).toBe(0);
    expect(() => settleAdvanceDirect(store, advCny.id, 100)).toThrow(/已全部结清/);

    // Multi-currency expenses
    const expTravel = saveExpense(store, {
      applicant: '林青',
      empCode: 'E001',
      department: '海外部',
      category: 'travel',
      title: '慕尼黑差旅报销',
      currency: 'USD',
      claimDate: '2026-11-10',
      items: [
        { itemDate: '2026-11-05', feeType: '机票', description: '往返机票', amountCents: 120000, invoiceNo: 'INV-USD-001' },
        { itemDate: '2026-11-08', feeType: '酒店', description: '展会酒店', amountCents: 80000 },
      ],
    });
    setExpenseStatus(store, expTravel.id, 'paid', { paidDate: '2026-11-12' });

    const expOffice = saveExpense(store, {
      applicant: '周明',
      department: '行政部',
      category: 'office',
      title: '11月办公采买',
      currency: 'CNY',
      claimDate: '2026-11-11',
      items: [
        { itemDate: '2026-11-11', feeType: '耗材', description: '打印纸', amountCents: 35000, invoiceNo: 'FP-CNY-888' },
      ],
    });

    const sum = expenseSummary(store, '2026-11');
    expect(sum.byCurrency).toEqual({ USD: 200000, CNY: 35000 });
    expect(sum.monthTotalByCurrency).toEqual({ USD: 200000, CNY: 35000 });
    expect(sum.yearPaidByCurrency).toEqual({ USD: 200000 });
    expect(sum.openAdvanceBalanceByCurrency).toEqual({ USD: 60000 });

    // Form draft prefill
    const travelForm = buildExpenseFormDraft(store, expTravel.id);
    expect(travelForm.title).toBe('差旅费报销单');
    expect(travelForm.values[travelForm.fields.indexOf('申请人')]).toBe('林青');
    expect(travelForm.values[travelForm.fields.indexOf('部门')]).toBe('海外部');
    expect(travelForm.values[travelForm.fields.indexOf('出差期间')]).toBe('2026-11-05 ~ 2026-11-08');
    expect(travelForm.rows).toHaveLength(2);
    expect(travelForm.rows[0][3]).toBe('1200.00');

    const officeForm = buildExpenseFormDraft(store, expOffice.id);
    expect(officeForm.title).toBe('费用报销单');
    expect(officeForm.values[officeForm.fields.indexOf('票据张数')]).toBe('1');
    expect(officeForm.rows[0][3]).toBe('350.00');

    setExpenseFormKey(store, expOffice.id, 'form-key-abc');
    expect(getExpense(store, expOffice.id)?.formKey).toBe('form-key-abc');

    // Invoices: claim map, delete guard (claimed / linked order), standalone delete, and CSV export
    const invPath1 = path.join(dir, 'inv1.txt');
    const invPath2 = path.join(dir, 'inv2.txt');
    const invPath3 = path.join(dir, 'inv3.txt');
    fs.writeFileSync(invPath1, '发票号码: FP-CNY-888\n开票日期: 2026-11-11\n价税合计: 350.00');
    fs.writeFileSync(invPath2, '发票号码: FP-ORD-999\n开票日期: 2026-11-12\n价税合计: 500.00');
    fs.writeFileSync(invPath3, '发票号码: FP-DEL-777\n开票日期: 2026-11-13\n价税合计: 100.00');

    const inv1 = await archiveInvoice(store, dir, invPath1, 'inv1.txt', fs.readFileSync(invPath1, 'utf8'), { company: '测试公司', party: '得力办公' });
    const inv2 = await archiveInvoice(store, dir, invPath2, 'inv2.txt', fs.readFileSync(invPath2, 'utf8'), { company: '测试公司', party: '某供应商' }, 'ord-123');
    const inv3 = await archiveInvoice(store, dir, invPath3, 'inv3.txt', fs.readFileSync(invPath3, 'utf8'), { company: '测试公司', party: '零散供应商' });

    const claimMap = listInvoiceClaimMap(store);
    expect(claimMap['FP-CNY-888']?.code).toBe(expOffice.code);
    expect(claimMap['INV-USD-001']?.code).toBe(expTravel.code);

    expect(() => deleteInvoice(store, inv1.id)).toThrow(/已被报销单/);
    expect(() => deleteInvoice(store, inv2.id)).toThrow(/已关联/);

    const invCsv = exportInvoicesCsv(store);
    expect(invCsv.startsWith('\uFEFF开票日期,方向,本方公司')).toBe(true);
    expect(invCsv).toContain(expOffice.code);
    expect(invCsv).toContain('FP-CNY-888');

    deleteInvoice(store, inv3.id);
    expect(store.getKv('invoice:record:' + inv3.id)).toBeUndefined();

    store.close();
  });
});
