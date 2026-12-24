import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { app, BrowserWindow, dialog } from 'electron';
import { listBackups, stamp } from '../../core/backup';
import {
  buildDeliveryPackZip,
  deleteDeliveryPack,
  listDeliveryPacks,
  previewDeliveryPack,
  recordDeliveryPack,
} from '../../core/delivery-pack';
import * as mindmap from '../../core/mindmap';
import { buildMindmapOrganizePlans } from '../../core/mindmap-organize';
import { collectOpsCalendarEvents, formatOpsCalendarIcs } from '../../core/ops-calendar';
import * as opsRules from '../../core/ops-rules';
import * as privacyAudit from '../../core/privacy-audit';
import { allowAutomatedTarget, type ControllerContext } from './context';

/**
 * Domain controller for File Mind Maps, Ops Triggers Rules Engine,
 * Unified Operations Calendar, Zero-Cloud Verifiable Delivery Packs,
 * and Privacy Audit / Machine Migration Checklists.
 */
export class MindmapOpsController {
  private mindmapPlans = new Map<string, mindmap.MindmapOrganizePreview>();

  constructor(private readonly ctx: ControllerContext) {}

  // ------------------------------------------------------------------ privacy audit & migration checklist
  privacyAudit(opts: { excludePersonal?: boolean } = {}) {
    return privacyAudit.runPrivacyAudit(this.ctx.getStore(), {
      excludePersonal: opts.excludePersonal,
      vaultUnlocked: this.ctx.vault.status().unlocked,
    });
  }

  migrationChecklist(opts: { excludePersonal?: boolean } = {}) {
    const vs = this.ctx.vault.status();
    return privacyAudit.buildMigrationChecklist(this.ctx.getStore(), {
      appVersion: app.getVersion(),
      dataDir: this.ctx.paths.userData,
      backupsDir: this.ctx.paths.backups,
      vaultExists: vs.exists,
      vaultUnlocked: vs.unlocked,
      vaultPath: vs.file,
      excludePersonal: opts.excludePersonal,
    });
  }

  async exportMigrationChecklist(opts: { excludePersonal?: boolean; targetPath?: string } = {}) {
    const store = this.ctx.getStore();
    const vs = this.ctx.vault.status();
    const checklist = privacyAudit.buildMigrationChecklist(store, {
      appVersion: app.getVersion(),
      dataDir: this.ctx.paths.userData,
      backupsDir: this.ctx.paths.backups,
      vaultExists: vs.exists,
      vaultUnlocked: vs.unlocked,
      vaultPath: vs.file,
      excludePersonal: opts.excludePersonal,
    });
    const audit = privacyAudit.runPrivacyAudit(store, {
      excludePersonal: opts.excludePersonal,
      vaultUnlocked: vs.unlocked,
    });
    let backupSha256: string | undefined;
    const latest = listBackups(this.ctx.paths.backups)[0];
    if (latest && fs.existsSync(latest.path)) {
      backupSha256 = createHash('sha256').update(fs.readFileSync(latest.path)).digest('hex');
    }
    const markdown = privacyAudit.formatMigrationChecklistMarkdown(checklist, audit, backupSha256);
    let file = allowAutomatedTarget() ? opts.targetPath : undefined;
    if (!file) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const r = await dialog.showSaveDialog(win, {
        title: '导出换电脑与敏感体检清单',
        defaultPath: `Vektor换机与体检清单-${stamp()}.md`,
        filters: [{ name: 'Markdown 文档', extensions: ['md'] }],
      });
      if (r.canceled || !r.filePath) return null;
      file = r.filePath;
    }
    await fsp.writeFile(file, markdown, 'utf8');
    return { file, markdown };
  }

  // ------------------------------------------------------------------ unified ops calendar
  opsCalendar(opts: { month?: string; excludePersonal?: boolean } = {}) {
    return collectOpsCalendarEvents(this.ctx.getStore(), {
      month: opts.month,
      excludePersonal: Boolean(opts.excludePersonal || this.ctx.isPrivacyMode()),
    });
  }

  async opsCalendarExportIcs(opts: { month?: string; excludePersonal?: boolean; targetPath?: string } = {}) {
    const events = this.opsCalendar(opts);
    const ics = formatOpsCalendarIcs(events);
    let file = allowAutomatedTarget() ? opts.targetPath : undefined;
    if (!file) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const r = await dialog.showSaveDialog(win, {
        title: '导出运营日历 (.ics)',
        defaultPath: `Vektor运营日历-${opts.month || stamp().slice(0, 7)}.ics`,
        filters: [{ name: 'iCalendar 日历', extensions: ['ics'] }],
      });
      if (r.canceled || !r.filePath) return null;
      file = r.filePath;
    }
    await fsp.writeFile(file, ics, 'utf8');
    return { file, count: events.length };
  }

  // ------------------------------------------------------------------ zero-cloud verifiable delivery packs
  deliveryPackPreview(opts: { fileIds: number[] }) {
    return previewDeliveryPack(this.ctx.getStore(), this.ctx.getContent(), {
      fileIds: opts.fileIds,
      vaultPath: this.ctx.vault.status().file,
    });
  }

  async deliveryPackExport(opts: {
    title: string;
    recipient?: string;
    reference?: string;
    note?: string;
    fileIds: number[];
    allowSensitive?: boolean;
    targetPath?: string;
  }) {
    const store = this.ctx.getStore();
    const built = buildDeliveryPackZip(store, this.ctx.getContent(), {
      title: opts.title,
      recipient: opts.recipient,
      reference: opts.reference,
      note: opts.note,
      fileIds: opts.fileIds,
      allowSensitive: opts.allowSensitive,
      vaultPath: this.ctx.vault.status().file,
    });
    const cleanName = (opts.title || 'Vektor交付包').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim().slice(0, 50) || 'Vektor交付包';
    let file = allowAutomatedTarget() ? opts.targetPath : undefined;
    if (!file) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const r = await dialog.showSaveDialog(win, {
        title: '导出 Vektor 安全交付包 (.zip)',
        defaultPath: `Vektor-交付包-${cleanName}-${stamp()}.zip`,
        filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }],
      });
      if (r.canceled || !r.filePath) return null;
      file = r.filePath;
    }
    await fsp.writeFile(file, built.zipBuffer);
    const record = recordDeliveryPack(store, {
      title: opts.title,
      recipient: opts.recipient,
      reference: opts.reference,
      note: opts.note,
      totalBytes: built.totalBytes,
      zipSha256: built.zipSha256,
      outputPath: file,
      items: built.items,
    });
    store.save();
    return { file, record };
  }

  deliveryPackList() {
    return listDeliveryPacks(this.ctx.getStore());
  }

  deliveryPackDelete(id: number) {
    const store = this.ctx.getStore();
    deleteDeliveryPack(store, id);
    store.save();
  }

  // ------------------------------------------------------------------ ops event rules
  triggerOpsRules(triggerTypes?: opsRules.OpsTriggerType[]) {
    try {
      const r = opsRules.runOpsRules(this.ctx.getStore(), { triggerTypes });
      if (r.fired > 0) this.ctx.events.emit('ledger.mutated', { domain: 'ops', action: 'trigger', refreshTray: true });
    } catch {
      /* never break primary business mutation */
    }
  }

  opsRuleTemplates() {
    return opsRules.OPS_RULE_TEMPLATES;
  }

  opsRuleList() {
    return opsRules.listOpsRules(this.ctx.getStore());
  }

  opsRuleSave(input: opsRules.NewOpsRule) {
    return opsRules.saveOpsRule(this.ctx.getStore(), input);
  }

  opsRuleSetEnabled(id: number, enabled: boolean) {
    opsRules.setOpsRuleEnabled(this.ctx.getStore(), id, enabled);
  }

  opsRuleDelete(id: number) {
    opsRules.deleteOpsRule(this.ctx.getStore(), id);
  }

  opsRuleDryRun(opts?: { ruleId?: number; triggerTypes?: opsRules.OpsTriggerType[] }) {
    return opsRules.dryRunOpsRules(this.ctx.getStore(), opts);
  }

  opsRuleRun(opts?: { ruleId?: number; triggerTypes?: opsRules.OpsTriggerType[] }) {
    const store = this.ctx.getStore();
    const res = opsRules.runOpsRules(store, opts);
    if (res.fired > 0) this.ctx.events.emit('ledger.mutated', { domain: 'ops', action: 'run', refreshTray: true });
    store.save();
    return res;
  }

  opsRuleRuns(limit = 100) {
    return opsRules.listOpsRuleRuns(this.ctx.getStore(), limit);
  }

  opsRuleUndo(runId: number) {
    const store = this.ctx.getStore();
    const res = opsRules.undoOpsRuleRun(store, runId);
    if (res.undone) this.ctx.events.emit('ledger.mutated', { domain: 'ops', action: 'undo', refreshTray: true });
    store.save();
    return res;
  }

  // ------------------------------------------------------------------ file mind maps
  mindmapList() {
    return mindmap.listMindmaps(this.ctx.getStore());
  }

  mindmapGet(id: number) {
    return mindmap.getMindmap(this.ctx.getStore(), id);
  }

  mindmapCreate(name: string, description = '', fileIds: number[] = []) {
    const store = this.ctx.getStore();
    const r = mindmap.createMindmap(store, name, description, fileIds);
    store.save();
    return r;
  }

  mindmapSave(id: number, patch: { name?: string; description?: string; data?: mindmap.MindmapData }) {
    const store = this.ctx.getStore();
    const r = mindmap.saveMindmap(store, id, patch);
    store.save();
    return r;
  }

  mindmapDelete(id: number) {
    const store = this.ctx.getStore();
    mindmap.deleteMindmap(store, id);
    store.save();
  }

  mindmapAddFiles(id: number, fileIds: number[], parentNodeId?: string) {
    const store = this.ctx.getStore();
    const r = mindmap.addFilesToMindmap(store, id, fileIds, parentNodeId);
    store.save();
    return r;
  }

  mindmapDetectRelations(fileIds: number[], opts: { excludePersonal?: boolean } = {}) {
    return mindmap.detectMindmapRelations(this.ctx.getStore(), fileIds, opts);
  }

  mindmapGenerate(opts: mindmap.MindmapGenerateOptions) {
    const store = this.ctx.getStore();
    const effOpts = { ...opts, excludePersonal: Boolean(opts.excludePersonal || this.ctx.isPrivacyMode()) };
    const r = mindmap.generateMindmap(store, effOpts);
    store.save();
    return r;
  }

  mindmapSearch(q: string, limit = 16) {
    return mindmap.searchMindmapNodes(this.ctx.getStore(), q, limit);
  }

  async mindmapExportMd(id: number, opts: { excludePersonal?: boolean; targetPath?: string } = {}) {
    const store = this.ctx.getStore();
    const rec = mindmap.getMindmap(store, id);
    if (!rec) throw new Error('思维导图不存在');
    const fileIds = rec.data.nodes.map((n) => n.fileId).filter((x): x is number => typeof x === 'number' && x > 0);
    const relations = mindmap.detectMindmapRelations(store, fileIds, { excludePersonal: opts.excludePersonal });
    const markdown = mindmap.formatMindmapMarkdown(rec, relations);
    let file = allowAutomatedTarget() ? opts.targetPath : undefined;
    if (!file) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const safe = rec.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'mindmap';
      const result = await dialog.showSaveDialog(win, {
        title: '导出思维导图大纲',
        defaultPath: `${safe}-思维导图.md`,
        filters: [{ name: 'Markdown 文档', extensions: ['md'] }],
      });
      if (result.canceled || !result.filePath) return null;
      file = result.filePath;
    }
    await fsp.writeFile(file, markdown, 'utf8');
    return { file, markdown };
  }

  async mindmapExportSvg(id: number, svgContent: string, targetPath?: string) {
    if (typeof svgContent !== 'string' || !svgContent.trim().startsWith('<svg') || svgContent.length > 10_000_000) {
      throw new Error('SVG 内容无效');
    }
    const rec = mindmap.getMindmap(this.ctx.getStore(), id);
    if (!rec) throw new Error('思维导图不存在');
    let file = allowAutomatedTarget() ? targetPath : undefined;
    if (!file) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const safe = rec.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'mindmap';
      const result = await dialog.showSaveDialog(win, {
        title: '导出思维导图 SVG',
        defaultPath: `${safe}-思维导图.svg`,
        filters: [{ name: 'SVG 矢量图', extensions: ['svg'] }],
      });
      if (result.canceled || !result.filePath) return null;
      file = result.filePath;
    }
    await fsp.writeFile(file, svgContent, 'utf8');
    return { file };
  }

  mindmapsForFile(fileId: number) {
    return mindmap.mindmapsForFile(this.ctx.getStore(), Number(fileId));
  }

  async mindmapPlanOrganize(id: number) {
    const preview = await buildMindmapOrganizePlans(this.ctx.getStore(), id);
    this.mindmapPlans.set(preview.planId, preview);
    if (this.mindmapPlans.size > 20) {
      const oldest = this.mindmapPlans.keys().next().value;
      if (oldest) this.mindmapPlans.delete(oldest);
    }
    return preview;
  }

  async mindmapExecuteOrganize(id: number, planId?: string, excludedFileIds: number[] = []) {
    const store = this.ctx.getStore();
    let preview: mindmap.MindmapOrganizePreview;
    if (planId) {
      const cached = this.mindmapPlans.get(planId);
      if (!cached || cached.mindmapId !== id) throw new Error('归档预览已过期，请重新预览');
      this.mindmapPlans.delete(planId);
      preview = cached;
    } else {
      preview = await buildMindmapOrganizePlans(store, id);
    }
    const excl = new Set(excludedFileIds.map((x) => Math.trunc(Number(x))).filter((x) => x > 0));
    const batchIds: string[] = [];
    let moved = 0;
    let skipped = 0;
    for (const rp of preview.rootPlans) {
      if (rp.rootMode !== 'managed') {
        skipped += rp.plan.skipped.length;
        continue;
      }
      const moves = rp.plan.moves.filter((m) => !excl.has(m.fileId));
      const excludedSkips = rp.plan.moves
        .filter((m) => excl.has(m.fileId))
        .map((m) => ({ fileId: m.fileId, path: m.from, reason: '已在预览中取消勾选' }));
      if (!moves.length) {
        skipped += rp.plan.skipped.length + excludedSkips.length;
        continue;
      }
      const log = await this.ctx.executePlanObject({
        ...rp.plan,
        moves,
        skipped: [...rp.plan.skipped, ...excludedSkips],
      });
      batchIds.push(log.batchId);
      moved += log.entries.length;
      skipped += log.skipped.length;
    }
    const record = mindmap.getMindmap(store, id);
    return { batchIds, moved, skipped, record };
  }
}
