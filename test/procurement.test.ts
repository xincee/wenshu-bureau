import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { listAdminItems, listAdminLogs, saveAdminItem } from '../src/core/admin';
import {
  buildProcurementFormDraft,
  collectProcurementReminders,
  deleteRequisition,
  deleteRequisitionQuote,
  ensureProcurementSchema,
  exportRequisitionsCsv,
  getRequisition,
  listRequisitions,
  procurementSummary,
  receiveRequisition,
  saveRequisition,
  saveRequisitionQuote,
  selectRequisitionQuote,
  setRequisitionFormKey,
  setRequisitionStatus,
  unlinkProcurementFiles,
} from '../src/core/procurement';
import { computeReminders, ymd } from '../src/core/reminders';
import { Store } from '../src/core/store';
import { tmpDir, WASM } from './helpers';

async function makeStoreWithFiles() {
  const dir = tmpDir();
  const fp1 = path.join(dir, '报价单-顺达.pdf');
  const fp2 = path.join(dir, '到货签收单.pdf');
  fs.writeFileSync(fp1, 'quote pdf');
  fs.writeFileSync(fp2, 'receipt pdf');
  const s = await Store.open(path.join(dir, 'suku.db'), WASM);
  ensureProcurementSchema(s);
  const root = s.addRoot(dir, 'readonly', 'off');
  s.run(
    "INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, status, added_at) VALUES (?,?,?,?,?,?,?,?, 'active', ?)",
    [root.id, fp1, '报价单-顺达.pdf', '报价单-顺达.pdf', 'pdf', 'doc', 9, 1000, 1000],
  );
  const quoteFileId = s.lastId();
  s.run(
    "INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, status, added_at) VALUES (?,?,?,?,?,?,?,?, 'active', ?)",
    [root.id, fp2, '到货签收单.pdf', '到货签收单.pdf', 'pdf', 'doc', 11, 2000, 2000],
  );
  const receiptFileId = s.lastId();
  return { s, quoteFileId, receiptFileId };
}

describe('procurement requisitions, quote comparison & auto-restock', () => {
  it('supports requisition CRUD, REQ-YYYYMM-NNN auto-numbering, item replacement, filtering & cascade delete', async () => {
    const { s } = await makeStoreWithFiles();
    // Idempotent schema call
    ensureProcurementSchema(s);

    const ym = ymd().slice(0, 7).replace('-', '');
    const r1 = saveRequisition(s, {
      title: '12月办公耗材补货',
      requester: '王行政',
      department: '行政部',
      urgency: 'urgent',
      neededDate: '2026-12-20',
      items: [
        { name: 'A4复印纸 80g', spec: '5包/箱', category: '办公耗材', unit: '箱', qty: 10, estUnitCents: 12000 },
        { name: '中性笔 0.5mm', spec: '黑色 12支/盒', category: '办公耗材', unit: '盒', qty: 5, estUnitCents: 1800 },
      ],
    });
    expect(r1.code).toBe(`REQ-${ym}-001`);
    expect(r1.status).toBe('draft');
    expect(r1.urgency).toBe('urgent');
    expect(r1.items).toHaveLength(2);
    expect(r1.totalCents).toBe(10 * 12000 + 5 * 1800);

    const r2 = saveRequisition(s, {
      title: '拍摄棚补光灯添置',
      requester: '李拍摄',
      department: '内容组',
      items: [{ name: 'LED 柔光灯', category: '拍摄器材', unit: '套', qty: 2, estUnitCents: 65000 }],
    });
    expect(r2.code).toBe(`REQ-${ym}-002`);

    // Update r1 replacing its items
    const r1Updated = saveRequisition(s, {
      id: r1.id,
      title: '12月办公耗材与文具补货',
      requester: '王行政',
      department: '行政部',
      urgency: 'urgent',
      neededDate: '2026-12-22',
      items: [{ name: 'A4复印纸 80g', spec: '5包/箱', category: '办公耗材', unit: '箱', qty: 12, estUnitCents: 11500 }],
    });
    expect(r1Updated.code).toBe(`REQ-${ym}-001`);
    expect(r1Updated.items).toHaveLength(1);
    expect(r1Updated.items[0].qty).toBe(12);
    expect(r1Updated.totalCents).toBe(12 * 11500);

    // Filter by q, urgency, department
    expect(listRequisitions(s, { urgency: 'urgent' }).map((x) => x.id)).toEqual([r1.id]);
    expect(listRequisitions(s, { q: '柔光灯' }).map((x) => x.id)).toEqual([r2.id]);
    expect(listRequisitions(s, { department: '行政' }).map((x) => x.id)).toEqual([r1.id]);

    // Delete cascades items & quotes; next code stays monotonic (003)
    deleteRequisition(s, r1.id);
    expect(getRequisition(s, r1.id)).toBeNull();
    const r3 = saveRequisition(s, { title: '展会展架补充', items: [{ name: '易拉宝', qty: 4 }] });
    expect(r3.code).toBe(`REQ-${ym}-003`);

    s.close();
  });

  it('compares 3 quotes, selects winner, progresses statuses & atomically restocks existing + creates new admin_items', async () => {
    const { s, quoteFileId, receiptFileId } = await makeStoreWithFiles();

    // Pre-existing low-stock supply item
    const existingPaper = saveAdminItem(s, {
      code: 'MAT-A4',
      name: 'A4复印纸 80g',
      category: '办公耗材',
      mode: 'consumable',
      spec: '5包/箱',
      unit: '箱',
      totalQty: 2,
      availableQty: 2,
      minStock: 5,
      supplier: '旧供应商',
      unitPrice: '¥130.00/箱',
    });
    expect(existingPaper.lowStock).toBe(true);

    // Create requisition with 1 existing item + 1 brand-new item
    const req = saveRequisition(s, {
      title: '行政纸张与新品标签机采购',
      requester: '周小敏',
      department: '行政部',
      urgency: 'normal',
      neededDate: '2026-12-20',
      currency: 'CNY',
      fileId: quoteFileId,
      items: [
        {
          adminItemId: existingPaper.id,
          name: existingPaper.name,
          spec: existingPaper.spec,
          category: '办公耗材',
          unit: '箱',
          qty: 10,
          estUnitCents: 11200,
        },
        {
          adminItemId: null,
          name: '精臣热敏标签打印机',
          spec: 'B21S 蓝牙版',
          category: '办公设备',
          unit: '台',
          qty: 2,
          estUnitCents: 19900,
        },
      ],
    });
    expect(req.totalCents).toBe(10 * 11200 + 2 * 19900);

    // Move to quoting and add 3 vendor quotes
    const quoting = setRequisitionStatus(s, req.id, 'quoting');
    expect(quoting.status).toBe('quoting');

    const q1 = saveRequisitionQuote(s, {
      reqId: req.id,
      vendor: '得力企业直供',
      contact: '陈经理 13800001111',
      totalCents: 158000,
      leadDays: 2,
      taxIncluded: true,
      paymentTerms: '月结30天',
    });
    const q2 = saveRequisitionQuote(s, {
      reqId: req.id,
      vendor: '顺达办公批发行',
      contact: '林老板 13900002222',
      totalCents: 146000,
      leadDays: 4,
      taxIncluded: true,
      paymentTerms: '货到付款',
      fileId: quoteFileId,
      note: '满千包邮送标签纸2卷',
    });
    const q3 = saveRequisitionQuote(s, {
      reqId: req.id,
      vendor: '京东企业购',
      contact: '在线客服',
      totalCents: 162000,
      leadDays: 1,
      taxIncluded: true,
      paymentTerms: '现结',
    });

    // Select lowest-price vendor (q2)
    const afterSelect = selectRequisitionQuote(s, req.id, q2.id);
    expect(afterSelect.chosenQuoteId).toBe(q2.id);
    expect(afterSelect.totalCents).toBe(146000);
    expect(afterSelect.quotes).toHaveLength(3);
    expect(afterSelect.quotes.filter((q) => q.selected).map((q) => q.id)).toEqual([q2.id]);
    expect(afterSelect.quotes.find((q) => q.id === q2.id)?.fileName).toBe('报价单-顺达.pdf');

    // Editing selected quote syncs requisition total_cents
    saveRequisitionQuote(s, {
      id: q2.id,
      reqId: req.id,
      vendor: '顺达办公批发行',
      contact: '林老板 13900002222',
      totalCents: 145000,
      leadDays: 3,
      taxIncluded: true,
      paymentTerms: '货到付款',
      fileId: quoteFileId,
    });
    expect(getRequisition(s, req.id)?.totalCents).toBe(145000);

    // Deleting a non-selected quote preserves selection
    deleteRequisitionQuote(s, q3.id);
    expect(getRequisition(s, req.id)?.chosenQuoteId).toBe(q2.id);
    expect(getRequisition(s, req.id)?.quotes).toHaveLength(2);
    expect(q1.id).toBeGreaterThan(0);

    // Reminder: pre-order emits admin-req-need
    const needRems = collectProcurementReminders(s, '2026-12-18');
    expect(needRems).toHaveLength(1);
    expect(needRems[0].key).toBe(`admin-req-need:${req.id}:2026-12-20`);
    expect(needRems[0].remindDays).toEqual([3, 1]);
    const computedNeed = computeReminders(needRems, new Map(), '2026-12-18');
    expect(computedNeed[0].status).toBe('active');

    // Progress: approved -> ordered
    const approved = setRequisitionStatus(s, req.id, 'approved', { approver: '张总' });
    expect(approved.status).toBe('approved');
    expect(approved.approver).toBe('张总');
    expect(approved.approvedAt).not.toBeNull();

    const ordered = setRequisitionStatus(s, req.id, 'ordered', {
      orderedDate: '2026-12-15',
      expectedDelivery: '2026-12-18',
    });
    expect(ordered.status).toBe('ordered');
    expect(ordered.orderedDate).toBe('2026-12-15');
    expect(ordered.expectedDelivery).toBe('2026-12-18');

    // Reminder: once ordered, admin-req-need stops and admin-req-delivery fires
    const deliveryRems = collectProcurementReminders(s, '2026-12-17');
    expect(deliveryRems).toHaveLength(1);
    expect(deliveryRems[0].key).toBe(`admin-req-delivery:${req.id}:2026-12-18`);
    expect(deliveryRems[0].remindDays).toEqual([3, 1, 0]);
    expect(deliveryRems[0].note).toContain('顺达办公批发行');

    // Summary while ordered
    const sumOrdered = procurementSummary(s, '2026-12-17');
    expect(sumOrdered.pendingCount).toBe(0);
    expect(sumOrdered.orderedCount).toBe(1);
    expect(sumOrdered.receivedCount).toBe(0);
    expect(sumOrdered.monthTotalCents).toBe(145000);

    // Receive & auto-restock atomically
    const receivedRes = receiveRequisition(s, req.id, {
      receiver: '李仓管',
      receivedDate: '2026-12-18',
      fileId: receiptFileId,
      note: '外箱完好，标签机通电测试正常',
    });

    expect(receivedRes.requisition.status).toBe('received');
    expect(receivedRes.requisition.receiver).toBe('李仓管');
    expect(receivedRes.requisition.receivedDate).toBe('2026-12-18');
    expect(receivedRes.requisition.fileId).toBe(receiptFileId);
    expect(receivedRes.requisition.items.every((it) => it.receivedQty === it.qty)).toBe(true);
    expect(receivedRes.restockedItems).toHaveLength(1);
    expect(receivedRes.createdItems).toHaveLength(1);

    // Verify existing admin_items row was restocked & updated with chosen vendor + price
    const allItems = listAdminItems(s);
    const paperAfter = allItems.find((x) => x.id === existingPaper.id)!;
    expect(paperAfter.totalQty).toBe(12);
    expect(paperAfter.availableQty).toBe(12);
    expect(paperAfter.lowStock).toBe(false);
    expect(paperAfter.supplier).toBe('顺达办公批发行');
    expect(paperAfter.unitPrice).toBe('¥112.00/箱');
    const paperLogs = listAdminLogs(s, { itemId: existingPaper.id });
    expect(paperLogs.some((l) => l.action === 'restock' && l.qty === 10 && l.person === '李仓管')).toBe(true);

    // Verify brand-new admin_items row was auto-created and linked back
    const printerItem = allItems.find((x) => x.name === '精臣热敏标签打印机')!;
    expect(printerItem).toBeDefined();
    expect(printerItem.category).toBe('办公设备');
    expect(printerItem.mode).toBe('reusable');
    expect(printerItem.totalQty).toBe(2);
    expect(printerItem.availableQty).toBe(2);
    expect(printerItem.supplier).toBe('顺达办公批发行');
    expect(printerItem.unitPrice).toBe('¥199.00/台');
    expect(receivedRes.requisition.items[1].adminItemId).toBe(printerItem.id);

    // Duplicate receive is blocked
    expect(() => receiveRequisition(s, req.id, { receiver: '重复验收' })).toThrow(/不能重复入库/);

    // Reminders clear after receipt
    expect(collectProcurementReminders(s, '2026-12-18')).toHaveLength(0);

    // Summary after receipt
    const sumReceived = procurementSummary(s, '2026-12-18');
    expect(sumReceived.orderedCount).toBe(0);
    expect(sumReceived.receivedCount).toBe(1);
    expect(sumReceived.monthTotalCents).toBe(145000);

    // CSV export starts with UTF-8 BOM and includes key data
    const csv = exportRequisitionsCsv(s);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('请购单号');
    expect(csv).toContain(req.code);
    expect(csv).toContain('顺达办公批发行');
    expect(csv).toContain('1450.00');
    expect(csv).toContain('A4复印纸 80g');
    expect(csv).toContain('精臣热敏标签打印机');

    // File unlinking preserves fileName on both requisition and quote
    unlinkProcurementFiles(s, [quoteFileId, receiptFileId]);
    const afterUnlink = getRequisition(s, req.id)!;
    expect(afterUnlink.fileId).toBeNull();
    expect(afterUnlink.fileName).toBe('到货签收单.pdf');
    const quoteAfterUnlink = afterUnlink.quotes.find((q) => q.id === q2.id)!;
    expect(quoteAfterUnlink.fileId).toBeNull();
    expect(quoteAfterUnlink.fileName).toBe('报价单-顺达.pdf');

    s.close();
  });

  it('handles deleting the selected quote by reverting totalCents to line item estimates', async () => {
    const { s } = await makeStoreWithFiles();
    const req = saveRequisition(s, {
      title: '茶水间咖啡豆采购',
      items: [{ name: '意式咖啡豆', unit: '袋', qty: 4, estUnitCents: 8500 }],
    });
    const q = saveRequisitionQuote(s, { reqId: req.id, vendor: '烘焙工坊', totalCents: 31000, leadDays: 2 });
    selectRequisitionQuote(s, req.id, q.id);
    expect(getRequisition(s, req.id)?.totalCents).toBe(31000);

    deleteRequisitionQuote(s, q.id);
    const after = getRequisition(s, req.id)!;
    expect(after.chosenQuoteId).toBeNull();
    expect(after.totalCents).toBe(4 * 8500);

    s.close();
  });

  it('supports incremental partial receipt, short-close, multi-currency summary, and form draft prefill', async () => {
    const { s } = await makeStoreWithFiles();
    const existing = saveAdminItem(s, {
      code: 'MAT-BOX',
      name: '外贸纸箱',
      category: '办公耗材',
      mode: 'consumable',
      unit: '个',
      totalQty: 10,
      availableQty: 10,
    });

    const req = saveRequisition(s, {
      title: '包材与扫码枪分批采购',
      requester: '王行政',
      department: '行政部',
      neededDate: '2026-12-25',
      currency: 'USD',
      items: [
        { adminItemId: existing.id, name: '外贸纸箱', spec: '50x40', unit: '个', qty: 100, estUnitCents: 500 },
        { name: '无线扫码枪', spec: '2.4G', category: '办公设备', unit: '把', qty: 4, estUnitCents: 3000 },
      ],
    });
    const q = saveRequisitionQuote(s, { reqId: req.id, vendor: 'GlobalPack Inc', totalCents: 62000, leadDays: 5 });
    selectRequisitionQuote(s, req.id, q.id);
    setRequisitionStatus(s, req.id, 'ordered', { orderedDate: '2026-12-10', expectedDelivery: '2026-12-20' });

    // Form draft prefill
    const draft = buildProcurementFormDraft(s, req.id);
    expect(draft.title).toBe('采购请购单');
    expect(draft.values[draft.fields.indexOf('申请人')]).toBe('王行政');
    expect(draft.values[draft.fields.indexOf('供应商')]).toBe('GlobalPack Inc');
    expect(draft.rows).toHaveLength(2);
    expect(draft.rows[0][0]).toBe('外贸纸箱');
    expect(draft.rows[0][2]).toBe('100');
    expect(draft.rows[0][3]).toBe('5.00');
    expect(draft.rows[0][4]).toBe('500.00');

    setRequisitionFormKey(s, req.id, 'req-form-001');
    expect(getRequisition(s, req.id)?.formKey).toBe('req-form-001');

    // Add a CNY requisition to test multi-currency summary
    const reqCny = saveRequisition(s, {
      title: '国内文具采购',
      currency: 'CNY',
      items: [{ name: '文件夹', qty: 20, estUnitCents: 1000 }],
    });
    setRequisitionStatus(s, reqCny.id, 'ordered', { orderedDate: '2026-12-12' });

    const sumMulti = procurementSummary(s, '2026-12-15');
    expect(sumMulti.byCurrency).toEqual({ USD: 62000, CNY: 20000 });
    expect(sumMulti.totalByCurrency).toEqual({ USD: 62000, CNY: 20000 });

    // Batch 1 partial receipt: 40 boxes + 2 scanners
    const itBox = req.items[0];
    const itScan = req.items[1];
    expect(() =>
      receiveRequisition(s, req.id, { receiver: '李仓管', itemQtys: { [itBox.id]: 0, [itScan.id]: 0 } }),
    ).toThrow(/不能全为 0/);
    expect(() =>
      receiveRequisition(s, req.id, { receiver: '李仓管', itemQtys: { [itBox.id]: 120, [itScan.id]: 1 } }),
    ).toThrow(/超过待收余额/);

    const batch1 = receiveRequisition(s, req.id, {
      receiver: '李仓管',
      receivedDate: '2026-12-16',
      itemQtys: { [itBox.id]: 40, [itScan.id]: 2 },
      note: '第一批到货',
    });
    expect(batch1.requisition.status).toBe('ordered');
    expect(batch1.requisition.items[0].receivedQty).toBe(40);
    expect(batch1.requisition.items[1].receivedQty).toBe(2);
    expect(batch1.restockedItems).toHaveLength(1);
    expect(batch1.createdItems).toHaveLength(1);
    const scannerItemId = batch1.createdItems[0].id;
    expect(listAdminItems(s).find((x) => x.id === existing.id)?.totalQty).toBe(50);
    expect(listAdminItems(s).find((x) => x.id === scannerItemId)?.totalQty).toBe(2);

    // Batch 2 partial receipt with short-close: 50 more boxes (90/100) + remaining 2 scanners (4/4)
    const batch2 = receiveRequisition(s, req.id, {
      receiver: '李仓管',
      receivedDate: '2026-12-18',
      itemQtys: { [itBox.id]: 50, [itScan.id]: 2 },
      closeShort: true,
      note: '剩余10个纸箱取消补发',
    });
    expect(batch2.requisition.status).toBe('received');
    expect(batch2.requisition.items[0].receivedQty).toBe(90);
    expect(batch2.requisition.items[1].receivedQty).toBe(4);
    // Scanner was linked on batch 1, so batch 2 restocks it instead of creating a duplicate
    expect(batch2.restockedItems).toHaveLength(2);
    expect(batch2.createdItems).toHaveLength(0);
    expect(listAdminItems(s).find((x) => x.id === existing.id)?.totalQty).toBe(100);
    expect(listAdminItems(s).find((x) => x.id === scannerItemId)?.totalQty).toBe(4);

    s.close();
  });
});
