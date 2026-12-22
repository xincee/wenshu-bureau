import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkoutAdminItem, saveAdminItem } from '../src/core/admin';
import {
  buildCounterpartySoa,
  buildCounterpartySoaDocx,
  buildCounterpartySoaMarkdown,
  deleteCounterparty,
  formatBillingInfoText,
  listCounterparties,
  mergeCounterpartyAlias,
  saveCounterparty,
} from '../src/core/counterparties';
import { Store } from '../src/core/store';
import { postTransfer, saveOrder } from '../src/core/trade';
import { tmpDir, WASM } from './helpers';

describe('Stage 3: Counterparty Master Hub (CRM/SRM) & SOA Reconciliation', () => {
  it('supports master CRUD and rejects case-insensitive duplicate canonical names', async () => {
    const dir = tmpDir('vektor-cp-crud-');
    const store = await Store.open(path.join(dir, 'suku.db'), WASM);

    const created = saveCounterparty(store, {
      name: 'Acme Industrial Ltd',
      kind: 'customer',
      aliases: ['ACME', 'Acme Corp'],
      taxId: '91330200MA28XXXX01',
      invoiceTitle: 'Acme Industrial Co., Ltd.',
      bankName: 'Bank of China',
      bankAccount: '35001234567890',
      address: 'No. 88 Harbor Road',
      paymentTerms: '30% deposit, balance before shipment',
      currency: 'USD',
      riskTag: 'vip',
      contacts: [{ name: 'Jane Doe', role: 'Buyer', phone: '13800138000', email: 'jane@acme.test' }],
    });

    expect(created.id).toBeGreaterThan(0);
    expect(created.aliases).toEqual(['ACME', 'Acme Corp']);
    expect(() => saveCounterparty(store, { name: 'acme industrial ltd' })).toThrow();

    const list = listCounterparties(store, { q: '91330200' });
    expect(list).toHaveLength(1);
    expect(list[0].master?.id).toBe(created.id);
    expect(list[0].riskTag).toBe('vip');

    const zhText = formatBillingInfoText(created, 'zh');
    const enText = formatBillingInfoText(created, 'en');
    expect(zhText).toContain('开票抬头：Acme Industrial Co., Ltd.');
    expect(enText).toContain('Tax ID / Reg No: 91330200MA28XXXX01');

    deleteCounterparty(store, created.id);
    expect(listCounterparties(store)).toHaveLength(0);
  });

  it('folds aliases across trade orders, samples, and duplicate masters into unified CRM & SOA view', async () => {
    const dir = tmpDir('vektor-cp-merge-');
    const store = await Store.open(path.join(dir, 'suku.db'), WASM);

    const master = saveCounterparty(store, {
      name: 'Nordic Precision AB',
      kind: 'customer',
      aliases: ['Nordic AB'],
      bankAccount: '6222021234567890',
      contacts: [{ name: 'Erik', phone: '13911112222' }],
      currency: 'USD',
    });
    const dupMaster = saveCounterparty(store, {
      name: 'NP Trading',
      kind: 'supplier',
      taxId: 'SE556677889901',
      contacts: [{ name: 'Sara', phone: '13733334444' }],
    });

    const merged = mergeCounterpartyAlias(store, master.id, 'NP Trading');
    expect(merged.kind).toBe('both');
    expect(merged.aliases).toContain('NP Trading');
    expect(merged.taxId).toBe('SE556677889901');
    expect(merged.contacts).toHaveLength(2);
    expect(dupMaster.id).not.toBe(merged.id);

    // Order under alias "Nordic AB" + purchase order under "NP Trading" + sample under "Nordic Precision AB"
    const soId = saveOrder(store, {
      kind: '销售',
      company: 'Vektor Co',
      party: 'Nordic AB',
      number: 'SO-2026-100',
      currency: 'USD',
      amount: '10000.00',
      date: '2026-10-01',
      due: '2026-10-15',
      owner: 'Alice',
      products: 'Valve Block',
      delivery: '已出货',
      note: '',
    });
    postTransfer(store, soId, {
      token: 'tr-1',
      date: '2026-10-10',
      amount: '3000.00',
      reference: 'TT-20261010-01',
      note: '30% deposit',
      fileId: '',
    });
    saveOrder(store, {
      kind: '采购',
      company: 'Vektor Co',
      party: 'NP Trading',
      number: 'PO-2026-200',
      currency: 'USD',
      amount: '2000.00',
      date: '2026-11-25',
      due: '2026-12-30',
      owner: 'Bob',
      products: 'Seal Ring',
      delivery: '已入库',
      note: '',
    });

    const gift = saveAdminItem(store, {
      code: 'SMP-02',
      name: '样品阀体',
      category: '样品与礼盒',
      mode: 'consumable',
      totalQty: 20,
      availableQty: 20,
    });
    checkoutAdminItem(store, {
      itemId: gift.id,
      qty: 1,
      person: 'Alice',
      counterparty: 'Nordic Precision AB',
      sampleStatus: 'delivered',
      trackingNo: 'DHL5566',
      purpose: '打样测试',
    });

    const hub = listCounterparties(store);
    expect(hub).toHaveLength(1);
    expect(hub[0].name).toBe('Nordic Precision AB');
    expect(hub[0].tradeOrders).toBe(2);
    expect(hub[0].sampleLogs).toHaveLength(1);
    expect(hub[0].convertedToOrder).toBe(true);
    expect(hub[0].ledgers).toHaveLength(1);
    expect(hub[0].ledgers[0].receivableCents).toBe(700000);
    expect(hub[0].ledgers[0].payableCents).toBe(200000);

    // Build SOA with aging as of 2026-12-01 (SO-2026-100 due 2026-10-15 is 47d overdue -> 31-60d bucket)
    const soa = buildCounterpartySoa(store, {
      partyName: 'Nordic AB',
      today: '2026-12-01',
      privacyMode: true,
    });
    expect(soa.orders).toHaveLength(2);
    expect(soa.transfers).toHaveLength(1);
    expect(soa.samples).toHaveLength(1);
    expect(soa.summaries[0].receivableCents).toBe(700000);
    expect(soa.summaries[0].payableCents).toBe(200000);
    expect(soa.summaries[0].aging.d31_60Cents).toBe(700000);
    expect(soa.summaries[0].aging.currentCents).toBe(200000);
    expect(soa.master?.bankAccount).toBe('****7890');
    expect(soa.master?.contacts[0].phone).toBe('****2222');

    const md = buildCounterpartySoaMarkdown(soa, 'zh');
    expect(md).toContain('Nordic Precision AB');
    expect(md).toContain('SO-2026-100');
    expect(md).toContain('7,000.00');

    const docxBuf = await buildCounterpartySoaDocx(soa, 'Vektor Co', 'en');
    expect(docxBuf.length).toBeGreaterThan(1000);
    expect(docxBuf.subarray(0, 4).toString('binary')).toBe('PK\x03\x04');
  });
});
