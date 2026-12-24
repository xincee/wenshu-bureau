import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow, dialog } from 'electron';
import * as admin from '../../core/admin';
import { scanRoot } from '../../core/indexer';
import * as reminders from '../../core/reminders';
import { runSealPreflight } from '../../core/seal-preflight';
import { generateAuditCode, nextStampedPath, parsePngDataUrl, sha256Hex, stampPdfBytes, type CrossPageStampOption, type StampPlacement } from '../../core/stamp';
import type { Store } from '../../core/store';
import { externalInboxDir, sameFsPath, type ControllerContext } from './context';

/**
 * Domain controller for Administrative Registry, Supplies/Loans,
 * In-app PDF Seal Stamping, Pre-stamp Preflight, Verification,
 * Work Phones/Social Matrix, Sample Tracking & Handover.
 */
export class AdminSealController {
  constructor(private readonly ctx: ControllerContext) {}

  adminSummary() {
    return admin.adminSummary(this.ctx.getStore());
  }

  adminListItems(filter: Parameters<typeof admin.listAdminItems>[1] = {}) {
    return admin.listAdminItems(this.ctx.getStore(), filter);
  }

  adminSaveItem(input: admin.AdminItemInput) {
    return admin.saveAdminItem(this.ctx.getStore(), input);
  }

  adminDeleteItem(id: number) {
    admin.deleteAdminItem(this.ctx.getStore(), id);
  }

  adminListLogs(opts: Parameters<typeof admin.listAdminLogs>[1] = {}) {
    return admin.listAdminLogs(this.ctx.getStore(), opts);
  }

  adminCheckoutItem(input: admin.CheckoutInput) {
    const res = admin.checkoutAdminItem(this.ctx.getStore(), input);
    this.ctx.events.emit('ops.triggers_requested', { triggerTypes: ['sample_sent', 'low_stock'], source: 'adminCheckoutItem' });
    return res;
  }

  adminReturnLoan(logId: number, qty?: number, note = '', opts: { fileId?: number | null } = {}) {
    return admin.returnAdminLoan(this.ctx.getStore(), logId, qty, note, opts);
  }

  adminRestockItem(itemId: number, qty: number, person = '', note = '', opts: { fileId?: number | null; supplier?: string; unitPrice?: string } = {}) {
    return admin.restockAdminItem(this.ctx.getStore(), itemId, qty, person, note, opts);
  }

  adminAdjustItem(input: admin.AdjustAdminItemInput) {
    const res = admin.adjustAdminItem(this.ctx.getStore(), input);
    this.ctx.events.emit('ops.triggers_requested', { triggerTypes: ['low_stock'], source: 'adminAdjustItem' });
    return res;
  }

  adminRecordSeal(input: admin.RecordSealInput) {
    const res = admin.recordSealUsage(this.ctx.getStore(), input);
    this.ctx.events.emit('ops.triggers_requested', { triggerTypes: ['seal_used'], source: 'adminRecordSeal' });
    return res;
  }

  adminBatchCheckout(input: admin.BatchCheckoutInput) {
    return admin.batchCheckoutAdminItems(this.ctx.getStore(), input);
  }

  adminBatchReturn(input: admin.BatchReturnInput) {
    return admin.batchReturnAdminLoans(this.ctx.getStore(), input);
  }

  adminExportSealLedger(opts: { itemId?: number } = {}) {
    return admin.exportSealLedgerMarkdown(this.ctx.getStore(), opts);
  }

  adminExportSealLedgerCsv(opts: { itemId?: number } = {}) {
    return admin.exportSealLedgerCsv(this.ctx.getStore(), opts);
  }

  adminExportItemsCsv() {
    return admin.exportAdminItemsCsv(this.ctx.getStore());
  }

  async adminSaveCsv(
    kind: 'seals' | 'items' | 'phones',
    opts: { itemId?: number; q?: string; status?: string; platform?: string; holder?: string } = {},
  ): Promise<{ file: string; rows: number } | null> {
    const store = this.ctx.getStore();
    const csv =
      kind === 'seals'
        ? admin.exportSealLedgerCsv(store, opts)
        : kind === 'phones'
          ? admin.exportAdminPhonesCsv(store, opts)
          : admin.exportAdminItemsCsv(store);
    const rows =
      kind === 'seals'
        ? admin.sealLedgerLogs(store, opts).length
        : kind === 'phones'
          ? admin.listAdminPhones(store, opts).reduce((n, p) => n + Math.max(1, p.accounts.length), 0)
          : admin.listAdminItems(store).length;
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const dateTag = reminders.ymd().replace(/-/g, '');
    const title =
      kind === 'seals' ? '导出用印审计台账 CSV' : kind === 'phones' ? '导出工作手机号与社媒矩阵 CSV' : '导出行政物料台账 CSV';
    const defaultPath =
      kind === 'seals'
        ? `Vektor-用印台账-${dateTag}.csv`
        : kind === 'phones'
          ? `Vektor-手机号与社媒矩阵-${dateTag}.csv`
          : `Vektor-行政物料台账-${dateTag}.csv`;
    const r = await dialog.showSaveDialog(win, {
      title,
      defaultPath,
      filters: [{ name: 'Excel CSV 表格', extensions: ['csv'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.mkdirSync(path.dirname(r.filePath), { recursive: true });
    fs.writeFileSync(r.filePath, csv, 'utf8');
    return { file: r.filePath, rows };
  }

  async adminPickImageFile(): Promise<{ name: string; dataUrl: string } | null> {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const r = await dialog.showOpenDialog(win, {
      title: '选择印章图片（支持 PNG 透明底或白底红章照片）',
      properties: ['openFile'],
      filters: [{ name: '印章图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    const fp = r.canceled ? null : r.filePaths[0];
    if (!fp) return null;
    const st = fs.statSync(fp);
    if (st.size > 10 * 1024 * 1024) throw new Error('图片超过 10MB，请压缩后再导入');
    const ext = path.extname(fp).toLowerCase().replace(/^\./, '');
    const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    const b64 = fs.readFileSync(fp).toString('base64');
    return { name: path.basename(fp), dataUrl: `data:${mime};base64,${b64}` };
  }

  async adminPickStampFile() {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const r = await dialog.showOpenDialog(win, {
      title: '选择要盖章的合同 / 报价单（支持 PDF 或图片）',
      properties: ['openFile'],
      filters: [{ name: '支持的文件 (PDF / 图片)', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'webp'] }],
    });
    const fp = r.canceled ? null : r.filePaths[0];
    if (!fp) return null;
    const res = await this.ctx.inboxFromPath(fp);
    return res.file;
  }

  async adminApplySeal(input: {
    sealItemId: number;
    sourceFileId: number;
    person: string;
    department?: string;
    counterparty?: string;
    purpose: string;
    approver?: string;
    sealPin?: string;
    sealPins?: Record<number, string>;
    note?: string;
    placements?: (StampPlacement & { sealItemId?: number })[];
    crossPage?: CrossPageStampOption;
    stampedImageBase64?: string;
    watermarkPngBase64?: string;
    watermarkText?: string;
    targetMode?: 'same-folder' | 'inbox';
  }) {
    const store = this.ctx.getStore();
    const person = String(input.person ?? '').trim();
    if (!person) throw new Error('请填写用印申请人');
    const purpose = String(input.purpose ?? '').trim();
    if (!purpose) throw new Error('请填写用印事由');

    const source = store.getFile(Number(input.sourceFileId));
    if (!source) throw new Error('找不到要盖章的文件');
    const sourceRoot = store.getRoot(source.rootId);
    if (!sourceRoot?.online || !fs.existsSync(source.path)) {
      throw new Error('原文件当前离线或已被移走，无法盖章');
    }
    const allAdminItems = admin.listAdminItems(store);
    const sealItem = allAdminItems.find((x) => x.id === Number(input.sealItemId));
    if (!sealItem) throw new Error('找不到选择的印章');
    if (sealItem.status === 'retired') throw new Error('该印章已标记停用/报废，无法用印');
    if (!sealItem.sealImage) throw new Error('该印章尚未上传电子印章透明底图，请先在印章卡片点击「编辑」上传或抠图');
    admin.verifyAdminSealPin(store, sealItem.id, input.sealPin ?? input.sealPins?.[sealItem.id]);

    const extraSealsBytes: Record<string, Uint8Array> = {};
    const extraSealsMeta: { id: number; name: string }[] = [];
    const seenExtra = new Set<number>();
    const rawPlacements = input.placements ?? [];
    for (const pl of rawPlacements) {
      const sid = Number(pl.sealItemId ?? sealItem.id);
      if (sid && sid !== sealItem.id && !seenExtra.has(sid)) {
        const extra = allAdminItems.find((x) => x.id === sid);
        if (!extra) throw new Error(`找不到选用的印章 #${sid}`);
        if (extra.status === 'retired') throw new Error(`印章「${extra.name}」已停用/报废`);
        if (!extra.sealImage) throw new Error(`印章「${extra.name}」尚未上传透明底图`);
        admin.verifyAdminSealPin(store, extra.id, input.sealPins?.[extra.id] ?? input.sealPin);
        extraSealsBytes[String(extra.id)] = parsePngDataUrl(extra.sealImage);
        extraSealsMeta.push({ id: extra.id, name: extra.name });
        seenExtra.add(sid);
      }
    }

    const srcExt = source.ext.toLowerCase();
    let outBytes: Buffer | Uint8Array;
    let outExt: string;
    let stampedPages: number[] = [1];
    let crossPageApplied = false;

    if (srcExt === 'pdf') {
      const pdfBytes = fs.readFileSync(source.path);
      const sealPng = parsePngDataUrl(sealItem.sealImage);
      const wmPng = input.watermarkPngBase64 ? parsePngDataUrl(input.watermarkPngBase64) : undefined;
      const normalizedPlacements: StampPlacement[] = rawPlacements.map((pl) => ({
        ...pl,
        sealKey: pl.sealItemId && pl.sealItemId !== sealItem.id ? String(pl.sealItemId) : undefined,
      }));
      const stamped = await stampPdfBytes(pdfBytes, sealPng, normalizedPlacements, input.crossPage, {
        extraSeals: extraSealsBytes,
        watermarkPng: wmPng,
      });
      outBytes = stamped.bytes;
      outExt = '.pdf';
      stampedPages = stamped.stampedPages;
      crossPageApplied = stamped.crossPageApplied;
    } else if (['png', 'jpg', 'jpeg', 'webp'].includes(srcExt)) {
      const rawUrl = String(input.stampedImageBase64 ?? '').trim();
      const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=\s]+)$/.exec(rawUrl);
      if (!m) throw new Error('请先在文档画布上点击放置印章后再保存');
      outBytes = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
      outExt = m[1] === 'jpeg' ? '.jpg' : '.png';
    } else {
      throw new Error(`暂不支持给 .${source.ext} 文件直接视觉盖章（支持 PDF / PNG / JPG / WebP）`);
    }

    const outputSha256 = sha256Hex(outBytes);
    const auditCode = generateAuditCode(outputSha256);

    const extDir = externalInboxDir(this.ctx.paths.userData);
    let targetRoot = sourceRoot;
    let outDir = path.dirname(source.path);
    if (sourceRoot.mode !== 'managed' || input.targetMode === 'inbox') {
      fs.mkdirSync(extDir, { recursive: true });
      targetRoot = store.listRoots().find((r) => sameFsPath(r.path, extDir)) ?? store.addRoot(extDir, 'readonly', '桌面与右键收进', 'off');
      outDir = extDir;
    }
    const outPath = nextStampedPath(outDir, source.name, outExt, (p) => fs.existsSync(p));
    const tmp = `${outPath}.suku.tmp`;

    const addedRow = await this.ctx.watchBusyRoot<NonNullable<ReturnType<Store['getFile']>>>(targetRoot.id, async () => {
      try {
        fs.writeFileSync(tmp, outBytes);
        fs.renameSync(tmp, outPath);
        const res = await scanRoot(store, targetRoot, { paths: [outPath] });
        let row = store.getFileByPath(outPath) ?? (res.newIds[0] ? store.getFile(res.newIds[0]) : undefined);
        if (!row) throw new Error(`已写入文件但未能索引：${outPath}`);
        if (source.category) store.setCategory([row.id], source.category);
        store.attachDerivedVersion(source.id, row.id, '已盖章', purpose);
        this.ctx.afterScan(res.newIds, res.updatedIds);
        row = store.getFile(row.id)!;
        return row;
      } finally {
        if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
      }
    });

    const logged = admin.recordSealUsage(store, {
      itemId: sealItem.id,
      mode: 'digital',
      person,
      department: input.department,
      counterparty: input.counterparty,
      purpose,
      approver: input.approver,
      copies: 1,
      crossPage: crossPageApplied,
      pages: stampedPages,
      sourceFileId: source.id,
      sourceFileName: source.name,
      outputSha256,
      auditCode,
      watermarkText: input.watermarkText,
      extraSeals: extraSealsMeta,
      fileId: addedRow.id,
      sealPin: input.sealPin ?? input.sealPins?.[sealItem.id],
      note: input.note,
    });
    store.save();
    this.ctx.events.emit('index.changed', { added: 1 });
    this.ctx.events.emit('ledger.mutated', { domain: 'admin', action: 'applySeal', refreshTray: true });
    return { file: addedRow, log: logged.log, item: logged.item, outPath };
  }

  adminSealPreflight(opts: { fileId: number; orderId?: string; counterparty?: string; contractKind?: '销售合同' | '采购合同' | '' }) {
    return runSealPreflight(this.ctx.getStore(), this.ctx.getContent(), opts);
  }

  adminVerifySealFile(input: { fileId?: number; filePath?: string }) {
    const store = this.ctx.getStore();
    let targetPath = input.filePath ? String(input.filePath) : '';
    if (!targetPath && input.fileId) {
      const f = store.getFile(Number(input.fileId));
      if (!f) throw new Error('找不到指定文件');
      targetPath = f.path;
    }
    if (!targetPath || !fs.existsSync(targetPath)) throw new Error('文件不存在或所在磁盘已离线');
    const bytes = new Uint8Array(fs.readFileSync(targetPath));
    const sha256 = sha256Hex(bytes);
    const matches = admin.verifySealFileHash(store, sha256);
    return { fileName: path.basename(targetPath), filePath: targetPath, sha256, matches };
  }

  async adminPickAndVerifySealFile() {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const r = await dialog.showOpenDialog(win, {
      title: '选择待验真 PDF 或图片文件',
      properties: ['openFile'],
      filters: [{ name: '盖章成品 (PDF / 图片)', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'webp'] }],
    });
    const fp = r.canceled ? null : r.filePaths[0];
    if (!fp) return null;
    return this.adminVerifySealFile({ filePath: fp });
  }

  adminListPhones(filter: Parameters<typeof admin.listAdminPhones>[1] = {}) {
    return admin.listAdminPhones(this.ctx.getStore(), filter);
  }

  adminSavePhone(input: admin.AdminPhoneInput) {
    return admin.saveAdminPhone(this.ctx.getStore(), input);
  }

  adminDeletePhone(id: number) {
    admin.deleteAdminPhone(this.ctx.getStore(), id);
  }

  adminSaveSocialAccount(input: admin.AdminSocialAccountInput) {
    return admin.saveAdminSocialAccount(this.ctx.getStore(), input);
  }

  adminDeleteSocialAccount(id: number) {
    admin.deleteAdminSocialAccount(this.ctx.getStore(), id);
  }

  adminSocialSuggestions(platform?: string) {
    return admin.listSocialAccountSuggestions(this.ctx.getStore(), platform);
  }

  adminUpdateSample(
    logId: number,
    patch: { sampleStatus?: admin.SampleStatus; followUpDate?: string; trackingNo?: string; counterparty?: string; note?: string },
  ) {
    const res = admin.updateAdminLogSample(this.ctx.getStore(), logId, patch);
    this.ctx.events.emit('ops.triggers_requested', { triggerTypes: ['sample_sent'], source: 'adminUpdateSample' });
    return res;
  }

  adminCounterparties(q?: string) {
    return admin.listCounterpartyDossiers(this.ctx.getStore(), q);
  }

  adminListPeople() {
    return admin.listAdminPeople(this.ctx.getStore());
  }

  adminPersonHandover(person: string) {
    return admin.buildPersonHandover(this.ctx.getStore(), person);
  }
}
