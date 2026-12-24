import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { BrowserWindow, dialog, shell } from 'electron';
import { stamp } from '../../core/backup';
import { archiveForm } from '../../core/form-archive';
import { DOC_EXT, extractDocText } from '../../core/content';
import * as counterparties from '../../core/counterparties';
import * as expenses from '../../core/expenses';
import * as intakeQueue from '../../core/intake-queue';
import * as invoices from '../../core/invoices';
import * as procurement from '../../core/procurement';
import * as reminders from '../../core/reminders';
import { allowAutomatedTarget, saveCsvDialog, type ControllerContext } from './context';

function emptyExpenseSummary(month?: string): expenses.ExpenseSummary {
  return {
    month: month ?? reminders.ymd().slice(0, 7),
    monthTotalCents: 0,
    monthPaidCents: 0,
    monthNetPayCents: 0,
    yearPaidCents: 0,
    pendingApprovalCount: 0,
    approvedUnpaidCount: 0,
    openAdvanceCount: 0,
    openAdvanceBalanceCents: 0,
    byCurrency: {},
    monthTotalByCurrency: {},
    monthPaidByCurrency: {},
    monthNetPayByCurrency: {},
    yearPaidByCurrency: {},
    openAdvanceBalanceByCurrency: {},
    byCategory: [],
    byDepartment: [],
  };
}

/**
 * Domain controller covering Cash Advances & Expenses, Admin Procurement,
 * Invoice Archive, Batch Document Intake Queue, and Counterparty CRM/SRM + SOA.
 */
export class FinanceIntakeController {
  constructor(private readonly ctx: ControllerContext) {}

  // ------------------------------------------------------------------ invoice archive
  invoiceList() {
    const store = this.ctx.getStore();
    const root = invoices.invoiceRoot(store, this.ctx.paths.userData);
    if (this.ctx.isPrivacyMode()) {
      return { entries: [] as ReturnType<typeof invoices.invoiceList>, root, claims: {} };
    }
    return {
      entries: invoices.invoiceList(store),
      root,
      claims: invoices.listInvoiceClaimMap(store),
    };
  }

  invoiceDelete(id: string) {
    invoices.deleteInvoice(this.ctx.getStore(), id);
    this.ctx.events.emit('ledger.mutated', { domain: 'invoices', action: 'delete', refreshTray: true });
  }

  async invoiceSaveCsv(): Promise<{ file: string; rows: number } | null> {
    const store = this.ctx.getStore();
    const csv = invoices.exportInvoicesCsv(store);
    const rows = invoices.invoiceList(store).length;
    return saveCsvDialog('导出发票档案 CSV', `Vektor-发票档案-${reminders.ymd().replace(/-/g, '')}.csv`, csv, rows);
  }

  async invoiceImport(file: string, company: string, direction: invoices.InvoiceDirection, ocr = '') {
    const ext = path.extname(file).slice(1).toLowerCase();
    if (!invoices.invoiceExts.includes(ext) || (await fsp.stat(file)).size > 40 * 1024 * 1024) {
      throw Error('请使用 40 MB 以内的发票文件');
    }
    let text = String(ocr || '');
    if (ext === 'ofd') {
      try {
        text = invoices.ofdInvoiceText(await fsp.readFile(file));
      } catch {
        /* Preserve unreadable originals in the review folder. */
      }
    } else if (ext === 'xml') {
      text = (await fsp.readFile(file, 'utf8')).slice(0, 200000);
    } else if (DOC_EXT.includes(ext)) {
      try {
        text = await extractDocText(file, ext);
      } catch {
        /* Archive the source for review. */
      }
    }
    if (!company.trim()) {
      const matches = this.ctx.formCompanies().filter((c) => c.name && text.includes(c.name));
      if (matches.length === 1) company = matches[0].name;
    }
    return invoices.archiveInvoice(this.ctx.getStore(), this.ctx.paths.userData, file, path.basename(file), text, { company, direction });
  }

  invoiceCorrect(id: string, fields: invoices.InvoiceFields, revision: number) {
    return invoices.correctInvoice(this.ctx.getStore(), id, fields, revision);
  }

  invoiceLocate(id: string) {
    const f = invoices.readInvoice(this.ctx.getStore(), id).file;
    if (!fs.existsSync(f)) throw Error('归档副本已移动');
    shell.showItemInFolder(f);
  }

  async invoiceChooseRoot() {
    const store = this.ctx.getStore();
    const w = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const r = await dialog.showOpenDialog(w, { title: '选择新发票的归档目录', properties: ['openDirectory', 'createDirectory'] });
    if (!r.canceled && r.filePaths[0]) {
      store.setKv('invoice:root', r.filePaths[0]);
      store.save();
    }
    return invoices.invoiceRoot(store, this.ctx.paths.userData);
  }

  // ------------------------------------------------------------------ batch document intake queue
  private async extractIntakeText(filePath: string, ext: string, fileId?: number | null): Promise<string> {
    if (fileId) {
      const cached = this.ctx.getContent()?.get(fileId)?.text;
      if (cached && cached.trim()) return cached.slice(0, 200000);
    }
    try {
      if (ext === 'ofd') return invoices.ofdInvoiceText(await fsp.readFile(filePath));
      if (ext === 'xml') return (await fsp.readFile(filePath, 'utf8')).slice(0, 200000);
      if (DOC_EXT.includes(ext) || ['txt', 'csv', 'tsv', 'md'].includes(ext)) {
        return (await extractDocText(filePath, ext)).slice(0, 200000);
      }
    } catch {
      /* Preserve unreadable original for manual triage */
    }
    return '';
  }

  intakeList(filter: { status?: intakeQueue.IntakeStatus | 'all'; q?: string } = {}) {
    if (this.ctx.isPrivacyMode()) return [];
    return intakeQueue.listIntakeQueue(this.ctx.getStore(), filter);
  }

  async intakePickAndEnqueue() {
    if (this.ctx.isPrivacyMode()) throw new Error('隐私模式下不开放财务单据入账队列');
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const r = await dialog.showOpenDialog(win, {
      title: '批量选择单据导入智能匹配队列',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '支持单据与附件', extensions: [...intakeQueue.SUPPORTED_INTAKE_EXTS] }],
    });
    if (r.canceled || !r.filePaths.length) {
      return { added: [] as intakeQueue.IntakeQueueItem[], errors: [] as { path: string; error: string }[] };
    }
    return this.intakeEnqueuePaths(r.filePaths);
  }

  async intakeEnqueuePaths(paths: string[]) {
    if (this.ctx.isPrivacyMode()) throw new Error('隐私模式下不开放财务单据入账队列');
    const store = this.ctx.getStore();
    const companies = this.ctx.formCompanies();
    const defaultCompany = companies.length === 1 ? companies[0].name : '';
    const added: intakeQueue.IntakeQueueItem[] = [];
    const errors: { path: string; error: string }[] = [];
    for (const p of paths) {
      try {
        const ext = path.extname(p).slice(1).toLowerCase();
        const text = await this.extractIntakeText(p, ext, null);
        const item = intakeQueue.enqueueIntakeDocument(store, { sourcePath: p, text, defaultCompany });
        added.push(item);
      } catch (e: any) {
        errors.push({ path: p, error: String(e?.message ?? e) });
      }
    }
    store.save();
    return { added, errors };
  }

  async intakeEnqueueFiles(fileIds: number[]) {
    if (this.ctx.isPrivacyMode()) throw new Error('隐私模式下不开放财务单据入账队列');
    const store = this.ctx.getStore();
    const companies = this.ctx.formCompanies();
    const defaultCompany = companies.length === 1 ? companies[0].name : '';
    const added: intakeQueue.IntakeQueueItem[] = [];
    const errors: { path: string; error: string }[] = [];
    for (const fid of fileIds) {
      const f = store.getFile(fid);
      if (!f) {
        errors.push({ path: `#${fid}`, error: '文件不在索引中' });
        continue;
      }
      try {
        const ext = f.ext.toLowerCase();
        const text = await this.extractIntakeText(f.path, ext, f.id);
        const item = intakeQueue.enqueueIntakeDocument(store, {
          sourcePath: f.path,
          fileId: f.id,
          fileName: f.name,
          text,
          defaultCompany,
        });
        added.push(item);
      } catch (e: any) {
        errors.push({ path: f.path, error: String(e?.message ?? e) });
      }
    }
    store.save();
    return { added, errors };
  }

  intakeUpdate(id: number, patch: intakeQueue.IntakeQueuePatch, rematch = false) {
    if (this.ctx.isPrivacyMode()) throw new Error('隐私模式下不开放财务单据入账队列');
    const store = this.ctx.getStore();
    const item = intakeQueue.updateIntakeItem(store, id, patch, { rematch });
    store.save();
    return item;
  }

  intakeRematch(id?: number) {
    if (this.ctx.isPrivacyMode()) throw new Error('隐私模式下不开放财务单据入账队列');
    const store = this.ctx.getStore();
    const res = intakeQueue.rematchIntakeQueue(store, id);
    store.save();
    return res;
  }

  intakeDelete(id: number) {
    const store = this.ctx.getStore();
    intakeQueue.deleteIntakeItem(store, id);
    store.save();
  }

  intakeClear(statuses?: intakeQueue.IntakeStatus[]) {
    const store = this.ctx.getStore();
    const count = intakeQueue.clearIntakeQueue(store, statuses);
    store.save();
    return count;
  }

  async intakeCommit(id: number, opts: { forceDuplicate?: boolean; applicant?: string } = {}) {
    if (this.ctx.isPrivacyMode()) throw new Error('隐私模式下不开放财务单据入账队列');
    const store = this.ctx.getStore();
    const item = await intakeQueue.commitIntakeItem(store, this.ctx.paths.userData, id, {
      forceDuplicate: opts.forceDuplicate,
      applicant: opts.applicant,
      readText: (file, ext) => this.extractIntakeText(file, ext, null),
    });
    this.ctx.events.emit('ops.triggers_requested', { source: 'intakeCommit' });
    this.ctx.events.emit('ledger.mutated', { domain: 'intake', action: 'commit', refreshTray: true });
    store.save();
    return item;
  }

  async intakeCommitBatch(opts: { ids?: number[]; minConfidence?: number; forceDuplicate?: boolean; applicant?: string } = {}) {
    if (this.ctx.isPrivacyMode()) throw new Error('隐私模式下不开放财务单据入账队列');
    const store = this.ctx.getStore();
    const res = await intakeQueue.commitIntakeBatch(store, this.ctx.paths.userData, {
      ...opts,
      readText: (file, ext) => this.extractIntakeText(file, ext, null),
    });
    if (res.committed > 0) {
      this.ctx.events.emit('ops.triggers_requested', { source: 'intakeCommitBatch' });
    }
    this.ctx.events.emit('ledger.mutated', { domain: 'intake', action: 'commitBatch', refreshTray: true });
    store.save();
    return res;
  }

  intakeCommitMergedExpense(ids: number[], opts: { title?: string; applicant?: string; forceDuplicate?: boolean } = {}) {
    if (this.ctx.isPrivacyMode()) throw new Error('隐私模式下不开放财务单据入账队列');
    const store = this.ctx.getStore();
    const res = intakeQueue.commitIntakeMergedExpense(store, ids, opts);
    this.ctx.events.emit('ledger.mutated', { domain: 'intake', action: 'commitMergedExpense', refreshTray: true });
    store.save();
    return res;
  }

  // ------------------------------------------------------------------ counterparty CRM/SRM & SOA
  counterpartyList(filter: counterparties.CounterpartyFilter = {}) {
    const items = counterparties.listCounterparties(this.ctx.getStore(), filter);
    if (!this.ctx.isPrivacyMode()) return items;
    return items.map((it) => ({
      ...it,
      master: it.master
        ? {
            ...it.master,
            bankAccount: it.master.bankAccount ? `****${it.master.bankAccount.slice(-4)}` : '',
            contacts: it.master.contacts.map((c) => ({
              ...c,
              phone: c.phone ? `****${c.phone.slice(-4)}` : undefined,
            })),
          }
        : null,
      ledgers: [],
      tradeOrders: 0,
      salesOrderCount: 0,
      purchaseOrderCount: 0,
      invoices: 0,
    }));
  }

  counterpartySave(input: counterparties.CounterpartyInput) {
    return counterparties.saveCounterparty(this.ctx.getStore(), input);
  }

  counterpartyDelete(id: number) {
    counterparties.deleteCounterparty(this.ctx.getStore(), id);
  }

  counterpartyMergeAlias(masterId: number, aliasName: string) {
    return counterparties.mergeCounterpartyAlias(this.ctx.getStore(), masterId, aliasName);
  }

  counterpartyBillingText(id: number, locale?: 'zh' | 'en') {
    const store = this.ctx.getStore();
    const cp = counterparties.getCounterparty(store, id);
    if (!cp) throw new Error('往来单位主档不存在');
    const eff = this.ctx.isPrivacyMode()
      ? {
          ...cp,
          bankAccount: cp.bankAccount ? `****${cp.bankAccount.slice(-4)}` : '',
          contacts: cp.contacts.map((c) => ({ ...c, phone: c.phone ? `****${c.phone.slice(-4)}` : undefined })),
        }
      : cp;
    return counterparties.formatBillingInfoText(eff, locale ?? (store.getConfig().locale === 'en' ? 'en' : 'zh'));
  }

  counterpartySoaPreview(opts: { partyName: string; masterId?: number; fromDate?: string; toDate?: string }) {
    return counterparties.buildCounterpartySoa(this.ctx.getStore(), {
      ...opts,
      privacyMode: this.ctx.isPrivacyMode(),
    });
  }

  async counterpartyExportSoa(opts: {
    partyName: string;
    masterId?: number;
    fromDate?: string;
    toDate?: string;
    format: 'docx' | 'md';
    locale?: 'zh' | 'en';
    targetPath?: string;
  }) {
    const store = this.ctx.getStore();
    const loc = opts.locale ?? (store.getConfig().locale === 'en' ? 'en' : 'zh');
    const soa = counterparties.buildCounterpartySoa(store, {
      partyName: opts.partyName,
      masterId: opts.masterId,
      fromDate: opts.fromDate,
      toDate: opts.toDate,
      privacyMode: this.ctx.isPrivacyMode(),
    });
    const cleanParty = (soa.partyName || 'Counterparty').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim().slice(0, 48) || 'Counterparty';
    const ext = opts.format === 'md' ? 'md' : 'docx';
    let file = allowAutomatedTarget() ? opts.targetPath : undefined;
    if (!file) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const r = await dialog.showSaveDialog(win, {
        title: loc === 'en' ? `Export Statement of Account (.${ext})` : `导出往来对账单 (.${ext})`,
        defaultPath: `Vektor-对账单-${cleanParty}-${stamp().slice(0, 8)}.${ext}`,
        filters: [
          opts.format === 'md'
            ? { name: 'Markdown', extensions: ['md'] }
            : { name: 'Word 文档', extensions: ['docx'] },
        ],
      });
      if (r.canceled || !r.filePath) return null;
      file = r.filePath;
    }
    if (opts.format === 'md') {
      const md = counterparties.buildCounterpartySoaMarkdown(soa, loc);
      await fsp.writeFile(file, md, 'utf8');
    } else {
      const companyName = this.ctx.formCompanies()[0]?.name || '';
      const buf = await counterparties.buildCounterpartySoaDocx(soa, companyName, loc);
      await fsp.writeFile(file, buf);
    }
    return { file, format: ext, orderCount: soa.orders.length };
  }

  // ------------------------------------------------------------------ expense claims & advances
  advList(filter: expenses.AdvanceFilter = {}) {
    return expenses.listAdvances(this.ctx.getStore(), filter);
  }

  advSave(input: expenses.AdvanceInput) {
    const res = expenses.saveAdvance(this.ctx.getStore(), input);
    this.ctx.events.emit('ledger.mutated', { domain: 'expenses', action: 'advSave', refreshTray: true });
    return res;
  }

  advDelete(id: number) {
    expenses.deleteAdvance(this.ctx.getStore(), id);
    this.ctx.events.emit('ledger.mutated', { domain: 'expenses', action: 'advDelete', refreshTray: true });
  }

  advSettle(id: number, amountCents: number, note?: string) {
    const res = expenses.settleAdvanceDirect(this.ctx.getStore(), id, amountCents, note);
    this.ctx.events.emit('ledger.mutated', { domain: 'expenses', action: 'advSettle', refreshTray: true });
    return res;
  }

  expList(filter: expenses.ExpenseFilter = {}) {
    return expenses.listExpenses(this.ctx.getStore(), filter);
  }

  expGet(id: number) {
    return expenses.getExpense(this.ctx.getStore(), id);
  }

  expSave(input: expenses.ExpenseInput) {
    const res = expenses.saveExpense(this.ctx.getStore(), input);
    this.ctx.events.emit('ledger.mutated', { domain: 'expenses', action: 'expSave', refreshTray: true });
    return res;
  }

  expSetStatus(id: number, status: expenses.ExpenseStatus, opts?: expenses.ExpenseStatusOpts) {
    const res = expenses.setExpenseStatus(this.ctx.getStore(), id, status, opts);
    this.ctx.events.emit('ledger.mutated', { domain: 'expenses', action: 'expSetStatus', refreshTray: true });
    return res;
  }

  expDelete(id: number) {
    expenses.deleteExpense(this.ctx.getStore(), id);
    this.ctx.events.emit('ledger.mutated', { domain: 'expenses', action: 'expDelete', refreshTray: true });
  }

  expSummary(month?: string): expenses.ExpenseSummary {
    if (this.ctx.isPrivacyMode()) return emptyExpenseSummary(month);
    return expenses.expenseSummary(this.ctx.getStore(), month);
  }

  async expSaveCsv(filter: expenses.ExpenseFilter = {}): Promise<{ file: string; rows: number } | null> {
    const store = this.ctx.getStore();
    const csv = expenses.exportExpensesCsv(store, filter);
    const rows = expenses.listExpenses(store, filter).length;
    return saveCsvDialog('导出费用报销台账 CSV', `Vektor-费用报销台账-${reminders.ymd().replace(/-/g, '')}.csv`, csv, rows);
  }

  async expCreateForm(id: number) {
    const store = this.ctx.getStore();
    const company = this.ctx.formCompanies()[0] ?? { name: '', logo: '' };
    const draft = expenses.buildExpenseFormDraft(store, id, company);
    const { entry } = await archiveForm(store, this.ctx.paths.userData, draft, '草稿');
    expenses.setExpenseFormKey(store, id, entry.key);
    return entry;
  }

  // ------------------------------------------------------------------ admin procurement & quote comparison
  reqList(filter: procurement.RequisitionFilter = {}) {
    return procurement.listRequisitions(this.ctx.getStore(), filter);
  }

  reqGet(id: number) {
    return procurement.getRequisition(this.ctx.getStore(), id);
  }

  reqSave(input: procurement.RequisitionInput) {
    const res = procurement.saveRequisition(this.ctx.getStore(), input);
    this.ctx.events.emit('ledger.mutated', { domain: 'procurement', action: 'reqSave', refreshTray: true });
    return res;
  }

  reqDelete(id: number) {
    procurement.deleteRequisition(this.ctx.getStore(), id);
    this.ctx.events.emit('ledger.mutated', { domain: 'procurement', action: 'reqDelete', refreshTray: true });
  }

  reqSaveQuote(input: procurement.RequisitionQuoteInput) {
    return procurement.saveRequisitionQuote(this.ctx.getStore(), input);
  }

  reqDeleteQuote(id: number) {
    procurement.deleteRequisitionQuote(this.ctx.getStore(), id);
  }

  reqSelectQuote(reqId: number, quoteId: number) {
    return procurement.selectRequisitionQuote(this.ctx.getStore(), reqId, quoteId);
  }

  reqSetStatus(reqId: number, status: procurement.RequisitionStatus, opts?: procurement.RequisitionStatusOpts) {
    const res = procurement.setRequisitionStatus(this.ctx.getStore(), reqId, status, opts);
    this.ctx.events.emit('ledger.mutated', { domain: 'procurement', action: 'reqSetStatus', refreshTray: true });
    return res;
  }

  reqReceive(reqId: number, opts: procurement.ReceiveRequisitionOpts) {
    const res = procurement.receiveRequisition(this.ctx.getStore(), reqId, opts);
    this.ctx.events.emit('ledger.mutated', { domain: 'procurement', action: 'reqReceive', refreshTray: true });
    return res;
  }

  reqSummary() {
    return procurement.procurementSummary(this.ctx.getStore());
  }

  async reqSaveCsv(filter: procurement.RequisitionFilter = {}): Promise<{ file: string; rows: number } | null> {
    const store = this.ctx.getStore();
    const csv = procurement.exportRequisitionsCsv(store, filter);
    const rows = procurement.listRequisitions(store, filter).length;
    return saveCsvDialog('导出行政请购台账 CSV', `Vektor-行政请购台账-${reminders.ymd().replace(/-/g, '')}.csv`, csv, rows);
  }

  async reqCreateForm(id: number) {
    const store = this.ctx.getStore();
    const company = this.ctx.formCompanies()[0] ?? { name: '', logo: '' };
    const draft = procurement.buildProcurementFormDraft(store, id, company);
    const { entry } = await archiveForm(store, this.ctx.paths.userData, draft, '草稿');
    procurement.setRequisitionFormKey(store, id, entry.key);
    return entry;
  }
}
