import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { listAdminLogs, recordSealUsage, saveAdminItem } from '../src/core/admin';
import { saveCounterparty } from '../src/core/counterparties';
import { listExpenses } from '../src/core/expenses';
import { scanRoot } from '../src/core/indexer';
import {
  analyzeDocumentText,
  clearIntakeQueue,
  commitIntakeBatch,
  commitIntakeItem,
  commitIntakeMergedExpense,
  enqueueIntakeDocument,
  listIntakeQueue,
  updateIntakeItem,
} from '../src/core/intake-queue';
import { invoiceList } from '../src/core/invoices';
import { Store } from '../src/core/store';
import { readOrder, saveOrder } from '../src/core/trade';
import { makeTree, tmpDir, WASM } from './helpers';

describe('Stage 3: Batch Document Intake & Multi-Ledger Matching Queue', () => {
  it('classifies and extracts fields locally across invoices, bank receipts, travel expenses, and contracts', () => {
    const inv = analyzeDocumentText(
      'tax_invoice_9981.xml',
      '<Invoice><SellerName>Shenzhen Supplier</SellerName><BuyerName>Vektor Co</BuyerName><InvoiceNumber>263300001122</InvoiceNumber><IssueDate>2026-12-10</IssueDate><TotalTaxIncludedAmount>4580.50</TotalTaxIncludedAmount></Invoice>',
      { defaultCompany: 'Vektor Co' },
    );
    expect(inv.docKind).toBe('invoice');
    expect(inv.docNo).toBe('263300001122');
    expect(inv.docDate).toBe('2026-12-10');
    expect(inv.amountCents).toBe(458050);

    const bank = analyzeDocumentText(
      '银行电子回单_TT.pdf',
      '转账凭证 回单号：BANK20261211  收款方：Nordic AB  实付金额：USD 3,000.00  交易日：2026-12-11',
    );
    expect(bank.docKind).toBe('bank_receipt');
    expect(bank.party).toBe('Nordic AB');
    expect(bank.currency).toBe('USD');
    expect(bank.amountCents).toBe(300000);

    const exp = analyzeDocumentText(
      '高铁电子客票_上海虹桥.pdf',
      '铁路电子客票 旅客报销凭证 票号：E12345678  日期：2026-12-08  合计金额：¥553.00',
    );
    expect(exp.docKind).toBe('expense_receipt');
    expect(exp.amountCents).toBe(55300);

    const contract = analyzeDocumentText(
      'Framework_Agreement_Acme.txt',
      '双方合作框架协议  甲方：Vektor Co  乙方：Acme Corp  合同总额：12000.00  日期：2026-12-05',
    );
    expect(contract.docKind).toBe('contract_order');
  });

  it('matches aliases via CRM master, flags duplicates, and commits cleanly across all 4 target ledgers', async () => {
    const dir = tmpDir('vektor-intake-');
    const userData = path.join(dir, 'userdata');
    fs.mkdirSync(userData, { recursive: true });
    const filesDir = path.join(dir, 'files');

    const contractContent = '合作框架协议\n对方单位：Beta Partners\n签约总额：9000.00\n日期：2026-12-09';
    makeTree(filesDir, {
      'sales_invoice.txt': '商业发票\n客户名称：Acme Corp\n订单号：SO-2026-77\n开票日期：2026-12-10\n币种：USD\n价税合计：12,000.00\n发票号码：INV-SO-77',
      'standalone_inv.xml': '<Invoice><SellerName>Gamma Supply</SellerName><BuyerName>Vektor Co</BuyerName><InvoiceNumber>8899001122</InvoiceNumber><IssueDate>2026-12-11</IssueDate><TotalTaxIncludedAmount>3200.00</TotalTaxIncludedAmount></Invoice>',
      'trip_hotel.txt': '出差住宿水单发票\n开票日期：2026-12-12\n价税合计：¥680.00\n发票号码：HTL-2026-99',
      'Framework_Beta.txt': contractContent,
      'unmatched_note.txt': '随手记录的普通文本，没有单号也没有金额',
    });

    const store = await Store.open(path.join(dir, 'suku.db'), WASM);
    const root = store.addRoot(filesDir, 'readonly', '单据测试库');
    await scanRoot(store, store.getRoot(root.id)!);
    const indexedContract = store.query({ limit: 50 }).find((f) => f.name === 'Framework_Beta.txt')!;

    // Alias setup: order uses "ACME", document uses "Acme Corp"
    saveCounterparty(store, {
      name: 'Acme Industrial Ltd',
      kind: 'customer',
      aliases: ['ACME', 'Acme Corp'],
    });
    const orderId = saveOrder(store, {
      kind: '销售',
      company: 'Vektor Co',
      party: 'ACME',
      number: 'SO-2026-77',
      currency: 'USD',
      amount: '12000.00',
      date: '2026-12-01',
      due: '2026-12-30',
      owner: 'Alice',
      products: 'Precision Valve',
      delivery: '待发货',
      note: '',
    });

    // Pending seal log missing receipt copy
    const seal = saveAdminItem(store, {
      code: 'GZ-77',
      name: 'Vektor 合同章',
      category: '证件印章',
      mode: 'reusable',
      totalQty: 1,
      availableQty: 1,
    });
    const sealLogRes = recordSealUsage(store, {
      itemId: seal.id,
      person: 'Bob',
      counterparty: 'Beta Partners',
      purpose: 'Framework_Beta',
      mode: 'cabinet',
    });

    // Enqueue 4 commit paths + 1 low-confidence unmatched item
    const qTrade = enqueueIntakeDocument(store, {
      sourcePath: path.join(filesDir, 'sales_invoice.txt'),
      text: fs.readFileSync(path.join(filesDir, 'sales_invoice.txt'), 'utf8'),
      defaultCompany: 'Vektor Co',
    });
    expect(qTrade.targetLedger).toBe('trade_order');
    expect(qTrade.targetId).toBe(orderId);
    expect(qTrade.confidence).toBeGreaterThanOrEqual(85);

    const qInvoice = enqueueIntakeDocument(store, {
      sourcePath: path.join(filesDir, 'standalone_inv.xml'),
      text: fs.readFileSync(path.join(filesDir, 'standalone_inv.xml'), 'utf8'),
      defaultCompany: 'Vektor Co',
    });
    expect(qInvoice.targetLedger).toBe('invoice_archive');
    expect(qInvoice.confidence).toBeGreaterThanOrEqual(60);

    const qExpense = enqueueIntakeDocument(store, {
      sourcePath: path.join(filesDir, 'trip_hotel.txt'),
      text: fs.readFileSync(path.join(filesDir, 'trip_hotel.txt'), 'utf8'),
      defaultCompany: 'Vektor Co',
    });
    expect(qExpense.docKind).toBe('expense_receipt');
    expect(qExpense.targetLedger).toBe('expense_claim');
    expect(qExpense.confidence).toBeGreaterThanOrEqual(60);

    const qSeal = enqueueIntakeDocument(store, {
      sourcePath: indexedContract.path,
      fileId: indexedContract.id,
      fileName: indexedContract.name,
      text: contractContent,
      defaultCompany: 'Vektor Co',
    });
    expect(qSeal.targetLedger).toBe('seal_log');
    expect(qSeal.targetId).toBe(String(sealLogRes.log.id));
    expect(qSeal.confidence).toBeGreaterThanOrEqual(60);

    const qUnknown = enqueueIntakeDocument(store, {
      sourcePath: path.join(filesDir, 'unmatched_note.txt'),
      text: fs.readFileSync(path.join(filesDir, 'unmatched_note.txt'), 'utf8'),
    });
    expect(qUnknown.targetLedger).toBe('none');
    expect(qUnknown.confidence).toBe(0);

    // Batch commit high confidence (>=60%): commits all 4 matched items, skips qUnknown
    const batch = await commitIntakeBatch(store, userData, { minConfidence: 60 });
    expect(batch.committed).toBe(4);
    expect(batch.skipped).toBe(1);
    expect(batch.failed).toBe(0);

    // Verify all 4 target ledgers updated
    expect(readOrder(store, orderId).files).toHaveLength(1);
    expect(invoiceList(store).some((inv) => inv.number === '8899001122')).toBe(true);
    const expenses = listExpenses(store, { status: 'draft' });
    expect(expenses).toHaveLength(1);
    expect(expenses[0].totalCents).toBe(68000);
    const sealRow = listAdminLogs(store, { sealOnly: true }).find((l) => l.id === sealLogRes.log.id)!;
    expect(sealRow.fileId).toBe(indexedContract.id);
    expect(sealRow.fileName).toBe('Framework_Beta.txt');

    // Enqueue duplicate of standalone_inv.xml -> duplicateWarning blocks normal commit, allowed with forceDuplicate
    const dupItem = enqueueIntakeDocument(store, {
      sourcePath: path.join(filesDir, 'standalone_inv.xml'),
      text: fs.readFileSync(path.join(filesDir, 'standalone_inv.xml'), 'utf8'),
      defaultCompany: 'Vektor Co',
    });
    expect(dupItem.duplicateWarning).toContain('发票档案');
    await expect(commitIntakeItem(store, userData, dupItem.id)).rejects.toThrow(/重复单据风险/);

    const forced = await commitIntakeItem(store, userData, dupItem.id, { forceDuplicate: true });
    expect(forced.status).toBe('committed');

    // Skip qUnknown and clear committed + skipped items cleanly
    updateIntakeItem(store, qUnknown.id, { status: 'skipped' });
    const cleared = clearIntakeQueue(store, ['committed', 'skipped']);
    expect(cleared).toBe(6);
    expect(listIntakeQueue(store)).toHaveLength(0);
  });

  it('merges multiple same-currency receipts into one draft expense claim and rejects mixed currencies', async () => {
    const dir = tmpDir('vektor-intake-merge-');
    const filesDir = path.join(dir, 'files');
    makeTree(filesDir, {
      'train.txt': '铁路电子客票 高铁 票号：T001  日期：2026-12-10  合计金额：¥553.00',
      'hotel.txt': '住宿发票  发票号码：H002  日期：2026-12-11  价税合计：¥680.00',
      'taxi_usd.txt': 'Airport taxi receipt  Date: 2026-12-12  Total: USD 45.00',
    });
    const store = await Store.open(path.join(dir, 'suku.db'), WASM);

    const r1 = enqueueIntakeDocument(store, {
      sourcePath: path.join(filesDir, 'train.txt'),
      text: fs.readFileSync(path.join(filesDir, 'train.txt'), 'utf8'),
    });
    const r2 = enqueueIntakeDocument(store, {
      sourcePath: path.join(filesDir, 'hotel.txt'),
      text: fs.readFileSync(path.join(filesDir, 'hotel.txt'), 'utf8'),
    });
    const rUsd = enqueueIntakeDocument(store, {
      sourcePath: path.join(filesDir, 'taxi_usd.txt'),
      text: fs.readFileSync(path.join(filesDir, 'taxi_usd.txt'), 'utf8'),
    });

    // Reject mixed currency merge
    expect(() => commitIntakeMergedExpense(store, [r1.id, rUsd.id])).toThrow(/币种一致/);

    // Merge 2 CNY receipts into 1 draft expense
    const merged = commitIntakeMergedExpense(store, [r1.id, r2.id], { applicant: 'Alice' });
    expect(merged.itemCount).toBe(2);
    expect(merged.totalCents).toBe(123300);
    expect(merged.currency).toBe('CNY');

    const drafts = listExpenses(store, { status: 'draft' });
    expect(drafts).toHaveLength(1);
    expect(drafts[0].code).toBe(merged.expenseCode);
    expect(drafts[0].items).toHaveLength(2);
    expect(listIntakeQueue(store, { status: 'committed' })).toHaveLength(2);
  });
});
