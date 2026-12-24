import {previewOrderCard,postOrderCard,persistOrderChoice,recheckOrderCard,type OrderPost} from '../core/order-decision-board';
import {saveComparison} from '../core/comparison-service';
import {decisionAgenda,linkedIssues,verifyLinkedOrder} from '../core/decision-agenda';
import type {CompareRequest} from '../core/board-comparison';
import type { AttendanceLoadOptions } from '../core/attendance-store';
import type { Month, SavedMonth } from '../core/attendance';
import type { ShareChoice } from '../core/project-share';
import { readSnapshot as readReviewSnapshot } from '../core/lattice';
import {scheduleDecision,type DecisionScope,type DecisionWrite} from '../core/schedule-decision';
import { fileChanges } from '../core/file-changes';
import { sourceImpacts, fileQuoteStatus } from '../core/lattice-impact';
import {knowledgeWarnings, previewLattice, runLattice, reviewLens, revokeLattice, resetLatticeGrants} from '../core/lattice-service';
import type {Selection as GridSelection, Run as GridRun} from '../core/lattice';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow, clipboard, dialog, shell } from 'electron';
import { ContentIndex, fileTextInfo, contentJobKind, eligibleExts, extractDocText, normalizeText, parseSpreadsheetPreview, DOC_EXT, OCR_IMAGE_EXT, PDF_EXT } from '../core/content';
import * as reminders from '../core/reminders';
import type { DecisionAction } from '../core/decision';
import * as admin from '../core/admin';
import * as counterparties from '../core/counterparties';
import * as intakeQueue from '../core/intake-queue';
import * as hr from '../core/hr';
import * as commitments from '../core/commitments';
import * as expenses from '../core/expenses';
import * as procurement from '../core/procurement';
import * as mindmap from '../core/mindmap';
import * as invoices from '../core/invoices';
import * as trades from '../core/trade';
import type {FileKind, OrderInput, TradeKind} from '../core/trade-types';
import type { TradeDocOptions } from '../core/trade-docs';
import type { SkillInput } from '../core/office-skills';
import { officeAgenda, type OpsSummary } from '../core/office-agenda';
import type { signPayment } from '../core/form-archive';
import type { Company, FormDraft } from '../core/company-form';
import * as rules from '../core/rules';
import * as opsRules from '../core/ops-rules';
import * as publish from '../core/publish';
import { Vault, type EntryInput, type GenOptions } from '../core/vault';
import type { ContentMode, MetaSnapshot } from '../core/store';
import { CATEGORIES, classify, classifyFromText, DEFAULT_CATEGORY_RULES } from '../core/categories';
import { FIELD_TYPE_LABEL, extractFieldSuggestions, extractFieldSuggestionsFromText, type NewFieldDef } from '../core/fields';
import { scanRoot, invalidateChangedFile } from '../core/indexer';
import { extOf, KIND_LABEL, kindOf } from '../core/kinds';
import { BUILTIN_TOKENS, dateTokens, renderFolderTemplate, renderTemplate, SEQ_PLACEHOLDER } from '../core/naming';
import { DEFAULT_NAMING_RULES, HISTORY_DIR, type NamingRule, type Plan } from '../core/organize';
import { isInside } from '../core/protect';
import { fullHash, imageSize, partialHash } from '../core/scanner';
import { buildPlan, markPlanSkips, recoverInterruptedBatches, runPlan, undoBatch } from '../core/service';
import { defaultConfig, type AppConfig, type FileRow, type QueryFilter, type Store } from '../core/store';
import type { ThemeId } from '../core/theme';
import { autoBackup, backupDbBytes, checkDbIntegrity, listBackups, makeBackup, readBackup, stamp } from '../core/backup';
import { buildDailySummary, type DailySummary } from '../core/daily';
import { applyOnboarding, getQuickFolders, ONBOARDING_TEMPLATES, previewOnboarding, type OnboardingResult, type OnboardingSummary } from '../core/onboarding';
import { buildWeeklyReportMarkdown, buildWorkLog, type WorkLogOptions } from '../core/worklog';
import { RootWatcher } from './watcher';
import type { ShellMenuStatus } from './shellMenu';
import { aiReady, AiError, askMessages, buildContext, chat, classifyAiEndpoint, extractedPoints, extractMessages, isBlockedSensitiveFile, isLoopback, KeyStore, listModels, normalizeAiConfig, summaryMessages, validateAiConfig, type AiConfig, type AiFile, type ChatMessage, type Crypt, type JsonResponseFormat } from '../core/ai';
import * as projects from '../core/projects';
import * as boardai from '../core/boardai';
import { notePlainText } from '../core/notes';
import {
  applyFileAnalyses, buildFileContext, runFileAnalysisBatch,
  type ApplyFileAnalysisItem, type FileAnalysisBatchResult, type FileAnalysisInput, type FileAnalysisPreviewItem,
} from '../core/fileai';
import * as kb from '../core/knowledge';
import { ask } from '../core/kbsearch';
import type { ChatFn } from '../core/kbai';
import type { HandbookOptions } from '../core/kbexport';
import { ClueJobs } from './clue-jobs';
import { extractEntries } from '../core/clue-table';
import { findClueSource, type ClueChatFn, type ClueText } from '../core/clueai';
import { clueFingerprint, type ClueSettings } from '../core/clue-types';
import { DomainEventBus } from '../core/events/domainEvents';
import { AdminSealController } from './controllers/adminSealController';
import { allowAutomatedTarget, externalInboxDir, sameFsPath, type ControllerContext } from './controllers/context';
import { FinanceIntakeController } from './controllers/financeIntakeController';
import { HrCommitmentsController } from './controllers/hrCommitmentsController';
import { MindmapOpsController } from './controllers/mindmapOpsController';
import { TradeOfficeController } from './controllers/tradeOfficeController';
import { KnowledgeController } from './controllers/knowledgeController';
import { ProjectsController } from './controllers/projectsController';
import { VaultController } from './controllers/vaultController';

export interface Paths {
  userData: string;
  db: string;
  /** v0.2: document text index (rebuildable, not part of backups). */
  content: string;
  thumbs: string;
  oplogs: string;
  backups: string;
  wasm: string;
}

type Emit = (evt: Record<string, unknown>) => void;

/** Hooks into Electron-only things the API triggers (set by main.ts). */
export interface LoginItemStatus { supported: boolean; enabled: boolean; error?: string }

export interface ApiHooks {
  /** Make sure the low-priority OCR window is running. */
  ensureOcr?: () => void;
  /** Show a Windows notification. */
  notify?: (title: string, body: string) => void;
  /** v0.4: OS-level encryption for the AI API key (Electron safeStorage). */
  crypt?: Crypt;
  /** The interface theme changed (window background, native title bar). */
  themeChanged?: (theme: ThemeId) => void;
  /** v0.5: config changed (hot-reload global shortcut & tray). */
  configChanged?: (cfg: AppConfig) => void;
  /** v0.5: quick search bar lifecycle & navigation hooks. */
  quickSearchShow?: () => void;
  quickSearchHide?: () => void;
  quickSearchToggle?: () => void;
  quickSearchStatus?: () => { enabled: boolean; shortcut: string; registered: boolean; error: string | null };
  quickSearchOpenKb?: (entryId: number) => void;
  quickSearchOpenFileInApp?: (fileId: number, fileName?: string) => void;
  /** v0.5: Windows Explorer context menu hooks. */
  shellMenuStatus?: () => ShellMenuStatus;
  setShellMenuEnabled?: (enabled: boolean) => ShellMenuStatus;
  /** Auto-launch at login hooks. */
  loginItemStatus?: () => LoginItemStatus;
  setLoginItemEnabled?: (enabled: boolean) => LoginItemStatus;
  /** v0.5: refresh tray badge & tooltip. */
  trayRefresh?: () => void;
}

/** v0.4: what 「AI 起草」 reads — chosen files, a whole folder, or a category. */
export type DraftScope = { kind: 'files'; ids: number[] } | { kind: 'root'; rootId: number } | { kind: 'category'; category: string };

/** What 问 AI is asked to do. */
export interface AiRequest {
  kind: 'ask' | 'summary' | 'extract' | 'classify';
  fileIds?: number[];
  projectId?: number;
  question?: string;
}

const AI_MAX_FILES = 30;

const TEXT_PREVIEW_BYTES = 256 * 1024;
export class Api {
  private watchers = new Map<number, RootWatcher>();
  private plans = new Map<string, Plan>();
  readonly events = new DomainEventBus();
  private readonly hrCtrl: HrCommitmentsController;
  private readonly financeCtrl: FinanceIntakeController;
  private readonly tradeCtrl: TradeOfficeController;
  private readonly adminCtrl: AdminSealController;
  private readonly mindmapOpsCtrl: MindmapOpsController;
  private readonly vaultCtrl: VaultController;
  private readonly knowledgeCtrl: KnowledgeController;
  private readonly projectsCtrl: ProjectsController;
  private scanning = new Set<number>();
  private busyRoots = new Set<number>();
  private privacyMode = false;
  /** Files handed to the OCR window and not reported back yet. */
  private contentRunning = new Map<number, number>();
  private clueOcr = new Map<number, { fingerprint: string; waiters: number; done: boolean; source?: ClueText }>();
  private clueOcrInFlight = new Map<number, NonNullable<ReturnType<typeof this.clueOcr.get>>>();
  private clueJobs = new ClueJobs({
    store: () => this.store,
    index: () => this.content,
    cached: (file) => this.cachedClueText(file),
    read: (file, signal) => this.readClueText(file, signal),
    chat: (id, signal) => this.clueChat(id, signal),
    budget: () => this.aiConfig().budgetChars,
    decisionQuestion: (id) => this.clueConfig(id).settings.decisionQuestion,
    fullText: (id) => { const c = this.clueConfig(id); return c.local || c.settings.fullTextHost === c.host; },
  });
  private docLoopRunning = false;
  private contentPaused = false;
  private lastContent: { id: number; name: string; at: number } | null = null;
  private contentErrors = new Map<number, string>();
  vault = new Vault();
  private aiRuns = new Map<string, AbortController>();
  private clueFormatFallback = new Map<string, number>();
  hooks: ApiHooks = {};

  constructor(
    public store: Store,
    public paths: Paths,
    private emit: Emit,
    private reopen: (bytes: Uint8Array) => Promise<Store>,
    public content: ContentIndex | null = null,
  ) {
    if (content) this.attachContent(content);
    this.events.on('ops.triggers_requested', (p) => this.mindmapOpsCtrl.triggerOpsRules(p.triggerTypes));
    this.events.on('ledger.mutated', (p) => {
      if (p.refreshTray) this.hooks.trayRefresh?.();
    });
    this.events.on('index.changed', (p) => this.emit({ type: 'index-changed', ...p }));
    const ctx: ControllerContext = {
      getStore: () => this.store,
      paths: this.paths,
      getContent: () => this.content,
      vault: this.vault,
      events: this.events,
      hooks: this.hooks,
      isPrivacyMode: () => this.privacyMode,
      emit: (evt) => this.emit(evt),
      formCompanies: () => this.tradeCtrl.formCompanies(),
      aiConfig: () => this.aiConfig(),
      aiKeys: () => this.aiKeys(),
      aiChat: () => this.aiChat(),
      clueConfig: (id) => this.clueConfig(id),
      inboxFromPath: (p) => this.inboxFromPath(p),
      executePlanObject: (plan) => this.executePlanObject(plan),
      watchBusyRoot: (rootId, fn) => this.watchBusyRoot(rootId, fn),
      afterScan: (n, u) => this.afterScan(n, u),
      tradeList: () => this.tradeCtrl.tradeList(),
      cancelClueJobs: (id) => this.clueJobs.cancel(id),
    };
    this.hrCtrl = new HrCommitmentsController(ctx);
    this.financeCtrl = new FinanceIntakeController(ctx);
    this.tradeCtrl = new TradeOfficeController(ctx);
    this.adminCtrl = new AdminSealController(ctx);
    this.mindmapOpsCtrl = new MindmapOpsController(ctx);
    this.vaultCtrl = new VaultController(ctx);
    this.knowledgeCtrl = new KnowledgeController(ctx);
    this.projectsCtrl = new ProjectsController(ctx);
  }

  isPrivacyMode(): boolean {
    return this.privacyMode;
  }

  private async watchBusyRoot<T>(rootId: number, fn: () => Promise<T>): Promise<T> {
    const w = this.watchers.get(rootId);
    this.busyRoots.add(rootId);
    if (w) w.paused = true;
    try {
      return await fn();
    } finally {
      w?.discard();
      if (w) w.paused = false;
      this.busyRoots.delete(rootId);
    }
  }

  /** Connect the document-text index; drop "done" marks for files whose text is missing (e.g. after restoring a backup on another PC). */
  attachContent(c: ContentIndex) {
    this.content = c;
    this.store.content = c;
    const have = new Set(c.ids());
    const ok = this.store.all<{ id: number }>("SELECT id FROM files WHERE text_status = 'ok'").map((r) => Number(r.id));
    const missing = ok.filter((id) => !have.has(id));
    if (missing.length) this.store.transaction(() => {
      for (const id of missing) this.store.db.run('UPDATE files SET text_status = NULL WHERE id = ?', [id]);
    });
    const ids = new Set(this.store.all<{ id: number }>('SELECT id FROM files').map((r) => Number(r.id)));
    const orphans = [...new Set([...have, ...c.clueIds()])].filter((id) => !ids.has(id));
    if (orphans.length) c.remove(orphans);
  }

  // ------------------------------------------------------------------ lifecycle helpers
  async startAll() {
    try {
      const recovered = recoverInterruptedBatches(this.store, this.paths.oplogs);
      if (recovered.length) {
        this.emit({ type: 'info', message: `检测到 ${recovered.length} 笔上次意外中断的整理记录，已恢复至「整理记录」（支持整批撤销）` });
      }
    } catch { /* ignore startup WAL recovery issues */ }
    for (const r of this.store.listRoots()) await this.watchRoot(r.id);
    for (const r of this.store.listRoots()) void this.rescan(r.id);
  }

  private async watchRoot(id: number) {
    const r = this.store.getRoot(id);
    if (!r || this.watchers.has(id) || !fs.existsSync(r.path)) return;
    const w = new RootWatcher(r.path, (paths) => void this.applyChanges(id, paths));
    w.start();
    this.watchers.set(id, w);
  }

  private async unwatchRoot(id: number) {
    await this.watchers.get(id)?.stop();
    this.watchers.delete(id);
  }

  async stopAll() {
    this.clueJobs.cancelAll(true);
    this.clueOcr.clear();
    for (const id of [...this.watchers.keys()]) await this.unwatchRoot(id);
  }

  private async applyChanges(rootId: number, paths: string[]) {
    const r = this.store.getRoot(rootId);
    if (!r || this.busyRoots.has(rootId)) return;
    const res = await scanRoot(this.store, r, { paths });
    if (res.added || res.removed || res.moved || res.updated) this.emit({ ...res, type: 'index-changed' });
    this.afterScan(res.newIds, res.updatedIds);
  }

  /** New / changed files: run rules, then queue content extraction. */
  private afterScan(newIds: number[], updatedIds: number[]) {
    try {
      const a = rules.runTrigger(this.store, 'indexed', newIds);
      const b = rules.runTrigger(this.store, 'changed', updatedIds);
      if (a.files || b.files) this.emit({ type: 'rules-ran', files: a.files + b.files, rules: a.rules + b.rules, queued: a.queued + b.queued });
    } catch (e: any) {
      this.emit({ type: 'error', message: `自动规则出错：${e?.message ?? e}` });
    }
    if (newIds.length || updatedIds.length) this.kickContent();
    if (newIds.length) this.queueClueFolderFiles(newIds);
    // v0.4: a knowledge source whose file came back at the same path is connected again.
    if (newIds.length && kb.relinkMissingSources(this.store)) this.emit({ type: 'kb-changed' });
  }

  /** Check every 30 s whether removable / network folders came back or went away. */
  async checkOnline() {
    for (const r of this.store.listRoots()) {
      const online = fs.existsSync(r.path);
      if (online !== r.online) {
        this.store.updateRoot(r.id, { online });
        if (online) {
          await this.watchRoot(r.id);
          void this.rescan(r.id);
        } else await this.unwatchRoot(r.id);
        this.emit({ type: 'roots-changed' });
      }
    }
  }

  maybeAutoBackup(force = false): string | null {
    this.store.save();
    const cfg = this.store.getConfig();
    const file = autoBackup(this.paths.backups, () => this.store.export(), app.getVersion(), {
      lastAt: force ? 0 : cfg.lastAutoBackupAt,
      maxCopies: cfg.autoBackupKeep ?? 7,
      force,
    });
    if (file) this.store.setConfig({ lastAutoBackupAt: Date.now() });
    return file;
  }

  private opsSummary(): OpsSummary {
    const out: OpsSummary = {
      hrAlerts: 0,
      hrUnsigned: 0,
      hrExpiring: 0,
      hrSocialPending: 0,
      commitOverdue: 0,
      commitDue30: 0,
      expPending: 0,
      expApprovedUnpaid: 0,
      advOpen: 0,
      procInFlight: 0,
      procOrdered: 0,
      agendaTotal: 0,
      agendaOverdue: 0,
      agendaShipments: 0,
      agendaApprovals: 0,
      agendaInvoices: 0,
      intakePending: 0,
      intakeDuplicates: 0,
      opsRulesActive: 0,
      overdueArParties: 0,
    };
    try {
      const h = hr.hrSummary(this.store);
      out.hrUnsigned = h.unsignedContractCount;
      out.hrExpiring = h.expiringContractCount;
      out.hrSocialPending = h.socialPendingCount;
      out.hrAlerts = h.unsignedContractCount + h.expiringContractCount + h.socialPendingCount;
    } catch { /* ignore */ }
    try {
      const cm = commitments.commitmentsSummary(this.store);
      out.commitOverdue = cm.overdueCount;
      out.commitDue30 = cm.due30Count;
    } catch { /* ignore */ }
    try {
      const ex = expenses.expenseSummary(this.store);
      out.expPending = ex.pendingApprovalCount;
      out.expApprovedUnpaid = ex.approvedUnpaidCount;
      out.advOpen = ex.openAdvanceCount;
    } catch { /* ignore */ }
    try {
      const pr = procurement.procurementSummary(this.store);
      out.procInFlight = pr.quotingCount + pr.approvedCount + pr.orderedCount;
      out.procOrdered = pr.orderedCount;
    } catch { /* ignore */ }
    try {
      const ag = officeAgenda(trades.tradeList(this.store), invoices.invoiceList(this.store));
      out.agendaTotal = ag.length;
      for (const t of ag) {
        if (t.group === '回款逾期') out.agendaOverdue++;
        else if (t.group === '发货跟进') out.agendaShipments++;
        else if (t.group === '付款签批') out.agendaApprovals++;
        else if (t.group === '发票核对') out.agendaInvoices++;
      }
    } catch { /* ignore */ }
    try {
      if (this.store.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ops_rules'")) {
        out.opsRulesActive = Number(
          this.store.get<{ n: number }>('SELECT COUNT(*) AS n FROM ops_rules WHERE enabled = 1')?.n ?? 0,
        );
      }
    } catch { /* ignore */ }
    if (!this.privacyMode) {
      try {
        if (this.store.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'intake_queue'")) {
          const row = this.store.get<{ pending: number; dups: number }>(
            `SELECT
               COUNT(*) AS pending,
               SUM(CASE WHEN trim(COALESCE(duplicate_warning, '')) <> '' THEN 1 ELSE 0 END) AS dups
             FROM intake_queue WHERE status IN ('pending', 'error')`,
          );
          out.intakePending = Number(row?.pending ?? 0);
          out.intakeDuplicates = Number(row?.dups ?? 0);
        }
      } catch { /* ignore */ }
      try {
        const aliasMap = new Map<string, string>();
        if (this.store.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'counterparties'")) {
          for (const r of this.store.all<{ id: number; name: string; aliases_json: string }>(
            'SELECT id, name, aliases_json FROM counterparties',
          )) {
            const key = `master:${r.id}`;
            aliasMap.set(String(r.name ?? '').trim().toLowerCase(), key);
            try {
              for (const a of JSON.parse(String(r.aliases_json ?? '[]')) as string[]) {
                const ak = String(a ?? '').trim().toLowerCase();
                if (ak && !aliasMap.has(ak)) aliasMap.set(ak, key);
              }
            } catch { /* ignore */ }
          }
        }
        const todayStr = reminders.ymd();
        const overdueKeys = new Set<string>();
        for (const o of trades.tradeList(this.store)) {
          if (o.kind === '销售' && o.balance > 0 && o.due && reminders.isYmd(o.due) && o.due < todayStr) {
            const lk = o.party.trim().toLowerCase();
            if (lk) overdueKeys.add(aliasMap.get(lk) ?? `adhoc:${lk}`);
          }
        }
        out.overdueArParties = overdueKeys.size;
      } catch { /* ignore */ }
    }
    return out;
  }

  // ------------------------------------------------------------------ state
  getState() {
    const config = this.store.getConfig();
    return {
      version: app.getVersion(),
      platform: process.platform,
      dataDir: this.paths.userData,
      roots: this.store.listRoots().map((r) => ({ ...r, scanning: this.scanning.has(r.id) })),
      config,
      categories: config.categories,
      fields: this.store.listFields(),
      tags: this.store.listTags(),
      smartFolders: this.store.listSmartFolders(),
      counts: this.store.counts(),
      kindLabels: KIND_LABEL,
      fieldTypeLabels: FIELD_TYPE_LABEL,
      builtinTokens: BUILTIN_TOKENS,
      historyDir: HISTORY_DIR,
      reminderBadge: reminders.listReminders(this.store).filter(reminders.isAttention).length,
      queueCount: rules.listQueue(this.store).length,
      vault: this.vault.status(),
      platforms: this.platforms(),
      migratedFrom: this.store.migratedFrom,
      projects: projects.listProjects(this.store, { archived: false }),
      archivedProjects: projects.listProjects(this.store, { archived: true }).length,
      mindmaps: mindmap.listMindmaps(this.store),
      kb: kb.kbCounts(this.store),
      kbTypes: kb.kbTypes(this.store),
      admin: admin.adminSummary(this.store),
      ops: this.opsSummary(),
      ai: { enabled: this.aiConfig().enabled, ready: aiReady(this.aiConfig()) },
    };
  }

  private platforms(): string[] {
    const f = this.store.listFields().find((x) => x.name === '平台' && (x.type === 'select' || x.type === 'multiselect'));
    return [...new Set([...(f?.options ?? []), ...publish.DEFAULT_PLATFORMS])];
  }

  query(filter: QueryFilter) {
    return this.store.query(filter);
  }

  getFile(id: number) {
    const f = this.store.getFile(id);
    if (!f) return null;
    const root = this.store.getRoot(f.rootId);
    const dupes = f.hashPartial
      ? this.store.all<{ id: number; path: string }>('SELECT id, path FROM files WHERE hash_partial = ? AND id <> ?', [f.hashPartial, f.id]).map((r) => ({ id: Number(r.id), path: String(r.path) }))
      : [];
    return {
      file: f,
      root,
      exists: root?.online ? fs.existsSync(f.path) : false,
      suggestions: this.store.getSuggestions(id),
      group: this.store.getVersionGroupOf(id),
      dupes,
      projects: projects.projectsForFile(this.store, id),
      mindmaps: mindmap.mindmapsForFile(this.store, id),
    };
  }

  // ------------------------------------------------------------------ folders
  async pickFolder(): Promise<string | null> {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const r = await dialog.showOpenDialog(win, { title: '选择要关联的文件夹', properties: ['openDirectory'] });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  }

  async addRoot(p: string, mode: 'managed' | 'readonly', contentMode: ContentMode = 'off') {
    if (!p || !fs.existsSync(p) || !fs.statSync(p).isDirectory()) throw new Error('文件夹不存在或无法访问');
    const r = this.store.addRoot(p, mode, undefined, contentMode);
    await this.watchRoot(r.id);
    void this.rescan(r.id);
    return r;
  }

  setRootMode(id: number, mode: 'managed' | 'readonly') {
    this.store.updateRoot(id, { mode });
  }

  async removeRoot(id: number) {
    await this.unwatchRoot(id);
    this.store.removeRoot(id);
  }

  async relocateRoot(id: number) {
    const p = await this.pickFolder();
    if (!p) return false;
    await this.unwatchRoot(id);
    this.store.relocateRoot(id, p);
    await this.watchRoot(id);
    await this.rescan(id);
    return true;
  }

  async rescan(id?: number) {
    const ids = id ? [id] : this.store.listRoots().map((r) => r.id);
    const extDir = externalInboxDir(this.paths.userData);
    const results = [];
    for (const rid of ids) {
      if (this.scanning.has(rid)) continue;
      const r = this.store.getRoot(rid);
      if (!r) continue;
      this.scanning.add(rid);
      this.emit({ type: 'scan-start', rootId: rid });
      try {
        const res = sameFsPath(r.path, extDir)
          ? rescanExternalRoot(this.store, r)
          : await scanRoot(this.store, r, { onProgress: (n, phase) => this.emit({ type: 'scan-progress', rootId: rid, n, phase }) });
        results.push(res);
        if (res.online && !sameFsPath(r.path, extDir)) await this.watchRoot(rid);
        this.emit({ type: 'scan-done', ...res });
        this.afterScan(res.newIds, res.updatedIds);
      } catch (e: any) {
        this.emit({ type: 'error', message: `扫描失败：${e?.message ?? e}` });
      } finally {
        this.scanning.delete(rid);
      }
    }
    this.store.save();
    this.hooks.trayRefresh?.();
    return results;
  }

  // ------------------------------------------------------------------ metadata edits
  setCategory(ids: number[], category: string | null) {
    this.store.setCategory(ids, category);
    this.hooks.trayRefresh?.();
  }
  acceptSuggestedCategory(ids: number[]) {
    const n = this.store.acceptSuggestedCategory(ids);
    this.hooks.trayRefresh?.();
    return n;
  }
  acceptSuggestions(ids: number[], fieldId?: number) {
    const n = this.store.acceptSuggestions(ids, fieldId);
    this.hooks.trayRefresh?.();
    return n;
  }
  dismissSuggestion(fileId: number, fieldId: number) {
    this.store.dismissSuggestion(fileId, fieldId);
  }
  addTags(ids: number[], names: string[]) {
    this.store.addTags(ids, names);
  }
  removeTags(ids: number[], names: string[]) {
    this.store.removeTags(ids, names);
  }
  setFieldValue(ids: number[], fieldId: number, value: unknown) {
    const n = this.store.setFieldValue(ids, fieldId, value);
    this.hooks.trayRefresh?.();
    return n;
  }
  setNote(id: number, note: string) {
    this.store.setNote(id, note);
  }
  setFavorite(ids: number[], fav: boolean) {
    this.store.setFavorite(ids, fav);
  }

  // ------------------------------------------------------------------ fields / config
  upsertField(def: NewFieldDef) {
    return this.store.upsertField(def);
  }
  fieldUsage(id: number) {
    return this.store.fieldUsage(id);
  }
  deleteField(id: number) {
    this.store.deleteField(id);
  }
  saveConfig(patch: Partial<AppConfig>) {
    const before = this.store.getConfig().theme;
    const previous = this.aiConfig();
    const c = this.store.setConfig(patch);
    if (patch.ai && (previous.baseUrl !== c.ai?.baseUrl || previous.model !== c.ai?.model || !c.ai?.enabled))
      resetLatticeGrants(this.store);
    if (c.theme && c.theme !== before) this.hooks.themeChanged?.(c.theme);
    this.hooks.configChanged?.(c);
    return c;
  }
  defaultRules() {
    return { categoryRules: DEFAULT_CATEGORY_RULES, namingRules: DEFAULT_NAMING_RULES, categories: [...CATEGORIES], config: defaultConfig() };
  }
  /** Example output of a naming rule for the settings page. */
  renderExample(rule: NamingRule, category: string, sample: Record<string, string>) {
    const vals = { ...dateTokens(new Date(2026, 10, 28).getTime()), 类别: category, 原名: 'DJI_0042', 扩展名: 'mp4', 版本: '', ...sample };
    const folder = renderFolderTemplate(rule.folder, vals);
    const name = renderTemplate(rule.name, vals);
    return {
      ok: folder.ok && name.ok,
      path: [folder.text, `${name.text.split(SEQ_PLACEHOLDER).join('01')}.mp4`].filter(Boolean).join('/'),
      missing: [...new Set([...folder.missing, ...name.missing])],
    };
  }

  // ------------------------------------------------------------------ smart folders
  saveSmartFolder(name: string, filter: QueryFilter, id?: number) {
    return this.store.saveSmartFolder(name, filter, id);
  }
  deleteSmartFolder(id: number) {
    this.store.deleteSmartFolder(id);
  }

  // ------------------------------------------------------------------ versions & duplicates
  versionProposals() {
    const props = this.store.versionProposals();
    const ids = props.flatMap((p) => p.fileIds);
    const files = new Map(this.store.query({ ids, allVersions: true }).map((f) => [f.id, f]));
    return props.map((p) => ({ ...p, files: p.fileIds.map((id) => files.get(id)!).filter(Boolean) }));
  }
  confirmProposal(fileIds: number[], name?: string) {
    return this.store.createVersionGroup(fileIds, name);
  }
  dismissProposal(key: string) {
    this.store.dismissProposal(key);
  }
  createVersionGroup(fileIds: number[]) {
    const rows = this.store.query({ ids: fileIds, allVersions: true }).sort((a, b) => a.mtime - b.mtime);
    return this.store.createVersionGroup(rows.map((r) => r.id));
  }
  setCurrentVersion(groupId: number, fileId: number) {
    this.store.setCurrentVersion(groupId, fileId);
  }
  setVersionMeta(fileId: number, patch: { mark?: string; note?: string }) {
    this.store.setVersionMeta(fileId, patch);
  }
  removeFromGroup(fileId: number) {
    this.store.removeFromGroup(fileId);
  }
  duplicates() {
    return this.store.duplicates();
  }
  async confirmDuplicates(ids: number[]) {
    for (const id of ids) {
      const f = this.store.getFile(id);
      if (!f || !fs.existsSync(f.path)) continue;
      this.store.setFullHash(id, await fullHash(f.path));
    }
    return this.store.duplicates();
  }

  // ------------------------------------------------------------------ organize
  async previewOrganize(rootId: number, fromQueue = false, onlyIds?: number[]) {
    const plan = await buildPlan(this.store, rootId, { fromQueue, onlyIds });
    markPlanSkips(this.store, plan);
    this.plans.set(plan.id, plan);
    const root = this.store.getRoot(rootId)!;
    return { plan, cloud: root.cloud };
  }

  async executeOrganize(planId: string) {
    const plan = this.plans.get(planId);
    if (!plan) throw new Error('预览已过期，请重新预览');
    this.plans.delete(planId);
    return this.executePlanObject(plan);
  }

  private async executePlanObject(plan: Plan) {
    this.busyRoots.add(plan.rootId);
    const w = this.watchers.get(plan.rootId);
    if (w) w.paused = true;
    try {
      const log = await runPlan(this.store, plan, {
        logDir: this.paths.oplogs,
        onProgress: (done, total) => this.emit({ type: 'organize-progress', done, total }),
      });
      return log;
    } finally {
      w?.discard();
      if (w) w.paused = false;
      this.busyRoots.delete(plan.rootId);
      await this.rescan(plan.rootId);
    }
  }

  listBatches() {
    try {
      recoverInterruptedBatches(this.store, this.paths.oplogs);
    } catch { /* ignore missing oplogs dir */ }
    const roots = new Map(this.store.listRoots().map((r) => [r.id, r]));
    return this.store.listBatches().map((b) => ({ ...b, rootPath: roots.get(b.rootId)?.path ?? '(已移除的文件夹)' }));
  }
  getBatch(id: string) {
    return this.store.getBatch(id);
  }
  async undoOrganize(batchId: string) {
    const log = this.store.getBatch(batchId);
    if (!log) throw new Error('找不到记录');
    this.busyRoots.add(log.rootId);
    const w = this.watchers.get(log.rootId);
    if (w) w.paused = true;
    try {
      return await undoBatch(this.store, batchId, { logDir: this.paths.oplogs });
    } finally {
      w?.discard();
      if (w) w.paused = false;
      this.busyRoots.delete(log.rootId);
      await this.rescan(log.rootId);
    }
  }

  // ------------------------------------------------------------------ thumbnails
  thumbJobs(limit = 8) {
    return this.store
      .all<{ id: number; kind: string; ext: string; mtime: number; size: number }>(
        `SELECT f.id, f.kind, f.ext, f.mtime, f.size FROM files f JOIN roots r ON r.id = f.root_id
         WHERE f.thumb = 'none' AND (f.kind IN ('image', 'video') OR lower(f.ext) = 'pdf') AND r.online = 1
         ORDER BY f.added_at DESC, f.id DESC LIMIT ?`,
        [limit],
      )
      .map((r) => ({ id: Number(r.id), kind: String(r.kind), ext: String(r.ext), mtime: Number(r.mtime), size: Number(r.size) }));
  }
  saveThumb(id: number, data: { thumb?: string; strip?: string; frames?: number; width?: number; height?: number; duration?: number; status?: string }) {
    fs.mkdirSync(this.paths.thumbs, { recursive: true });
    const write = (dataUrl: string, file: string) => {
      const b64 = dataUrl.replace(/^data:image\/\w+;base64,/, '');
      fs.writeFileSync(path.join(this.paths.thumbs, file), Buffer.from(b64, 'base64'));
    };
    if (data.thumb) write(data.thumb, `${id}.jpg`);
    if (data.strip) write(data.strip, `${id}_strip.jpg`);
    this.store.setMedia(id, {
      thumb: data.status ?? (data.thumb ? 'ok' : 'error'),
      thumbFrames: data.strip ? data.frames ?? 0 : 0,
      width: data.width ? Math.round(data.width) : undefined,
      height: data.height ? Math.round(data.height) : undefined,
      duration: data.duration && Number.isFinite(data.duration) ? data.duration : undefined,
    });
    return true;
  }

  // ------------------------------------------------------------------ shell
  async openFile(id: number) {
    const f = this.store.getFile(id);
    if (!f) throw new Error('文件不存在');
    if (!fs.existsSync(f.path)) throw new Error(`找不到原文件：${f.path}`);
    this.store.markOpened(id);
    const err = await shell.openPath(f.path);
    if (err) throw new Error(err);
  }
  showInFolder(id: number) {
    const f = this.store.getFile(id);
    if (!f) throw new Error('文件不存在');
    if (!fs.existsSync(f.path)) throw new Error(`找不到原文件（所在磁盘可能未连接）：${f.path}`);
    this.store.markOpened(id);
    shell.showItemInFolder(f.path);
  }
  openDataDir(sub?: string) {
    void shell.openPath(sub ? path.join(this.paths.userData, sub) : this.paths.userData);
  }
  async openPath(filePath: string) {
    const raw = String(filePath ?? '').trim();
    if (!raw || !fs.existsSync(raw)) throw new Error('文件不存在或已被移动');
    const err = await shell.openPath(raw);
    if (err) throw new Error(err);
  }
  showPathInFolder(filePath: string) {
    const raw = String(filePath ?? '').trim();
    if (!raw || !fs.existsSync(raw)) throw new Error('文件不存在或已被移动');
    shell.showItemInFolder(raw);
  }
  revealPath(filePath: string) {
    this.showPathInFolder(filePath);
  }
  async openUrl(url: string) {
    const u = String(url ?? '').trim();
    if (!/^https?:\/\//i.test(u)) throw new Error('仅支持打开 http:// 或 https:// 网址');
    await shell.openExternal(u);
  }

  // ------------------------------------------------------------------ backup
  listAutoBackups() {
    return listBackups(this.paths.backups);
  }
  backupNow() {
    return this.maybeAutoBackup(true);
  }
  async exportBackup(target?: string) {
    let file = allowAutomatedTarget() ? target : undefined;
    if (!file) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const r = await dialog.showSaveDialog(win, { title: '导出 Vektor 备份', defaultPath: `Vektor备份-${stamp()}.sukubak`, filters: [{ name: 'Vektor 备份', extensions: ['sukubak'] }] });
      if (r.canceled || !r.filePath) return null;
      file = r.filePath;
    }
    this.store.save();
    fs.writeFileSync(file, makeBackup(this.store.export(), app.getVersion()));
    return file;
  }
  async restoreBackupFile(filePath: string) {
    const raw = String(filePath ?? '').trim();
    if (!raw) throw new Error('备份文件路径不能为空');
    const abs = path.resolve(raw);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error('找不到指定的备份文件');
    const inBackups = isInside(this.paths.backups, abs);
    if (!inBackups && !abs.toLowerCase().endsWith('.sukubak')) {
      throw new Error('请选择有效的 Vektor 备份文件（.sukubak）');
    }
    return this.importBackup(abs);
  }
  dbIntegrityCheck() {
    return checkDbIntegrity(this.store);
  }
  privacyAudit(opts: { excludePersonal?: boolean } = {}) { return this.mindmapOpsCtrl.privacyAudit(opts); }
  migrationChecklist(opts: { excludePersonal?: boolean } = {}) { return this.mindmapOpsCtrl.migrationChecklist(opts); }
  exportMigrationChecklist(opts: { excludePersonal?: boolean; targetPath?: string } = {}) { return this.mindmapOpsCtrl.exportMigrationChecklist(opts); }
  async importBackup(source?: string) {
    let file = source;
    if (!file) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const r = await dialog.showOpenDialog(win, { title: '从备份恢复', properties: ['openFile'], filters: [{ name: 'Vektor 备份', extensions: ['sukubak'] }] });
      if (r.canceled || !r.filePaths[0]) return null;
      file = r.filePaths[0];
    }
    const data = readBackup(fs.readFileSync(file));
    // Safety copy of the current data before replacing it.
    this.maybeAutoBackup(true);
    await this.stopAll();
    this.store = await this.reopen(backupDbBytes(data));
    resetLatticeGrants(this.store);
    if (this.content) {
      // File ids in the restored data may differ: the text index is rebuilt from scratch.
      this.content.clear();
      this.contentErrors.clear();
      this.store.run('UPDATE files SET text_status = NULL');
      this.attachContent(this.content);
    }
    this.vault.lock();
    await this.startAll();
    this.kickContent();
    const cfg = this.store.getConfig();
    this.hooks.themeChanged?.(cfg.theme ?? 'standard');
    this.hooks.configChanged?.(cfg);
    this.hooks.trayRefresh?.();
    return { file, createdAt: data.createdAt };
  }

  // ================================================================== v0.2
  // ------------------------------------------------------------------ dashboard
  dashboard() {
    const counts = this.store.counts();
    const dash = reminders.dashboardReminders(reminders.listReminders(this.store));
    const weekAgo = Date.now() - 14 * 86400000;
    const recent = this.store.query({ sort: 'added_desc', limit: 200 }).filter((f) => (f.kind === 'video' || f.kind === 'image') && f.addedAt >= weekAgo).slice(0, 12);
    const backups = listBackups(this.paths.backups);
    const lastBackup = Math.max(backups[0]?.at ?? 0, this.store.getConfig().lastAutoBackupAt ?? 0) || null;
    const today = reminders.ymd();
    const pub = publish.listPublish(this.store);
    return {
      counts,
      reminders: dash.list,
      reminderTotal: dash.total,
      reminderBadge: dash.badge,
      reminderSnoozed: dash.snoozed,
      recent,
      drives: this.driveSpace(),
      lastBackup,
      publish: {
        待剪: pub.filter((p) => p.status === '待剪').length,
        待发: pub.filter((p) => p.status === '待发').length,
        thisWeek: pub.filter((p) => p.status !== '已发' && p.date && p.date >= today && p.date <= reminders.addDays(today, 7)),
        stale: publish.platformLastPublished(this.store).filter((p) => reminders.daysBetween(p.last, today) > 14),
      },
      queue: rules.listQueue(this.store).length,
      content: this.contentStatus(),
      rules: rules.listRules(this.store).filter((r) => r.enabled).length,
      projects: projects.listProjects(this.store, { archived: false }).slice(0, 6),
      kb: kb.kbCounts(this.store),
      admin: admin.adminSummary(this.store),
      ops: this.opsSummary(),
    };
  }

  /** Free space per drive holding a linked folder (one row per device). */
  driveSpace() {
    const out: { drive: string; labels: string[]; free: number; total: number; online: boolean }[] = [];
    const seen = new Map<string, (typeof out)[number]>();
    for (const r of this.store.listRoots()) {
      const drive = process.platform === 'win32' ? (/^[a-z]:/i.test(r.path) ? r.path.slice(0, 2).toUpperCase() + '\\' : r.path.split('\\').slice(0, 4).join('\\')) : r.path;
      let key = drive;
      let free = 0;
      let total = 0;
      let online = false;
      try {
        const st = fs.statfsSync(r.path);
        free = st.bavail * st.bsize;
        total = st.blocks * st.bsize;
        online = true;
        if (process.platform !== 'win32') key = `${fs.statSync(r.path).dev}`;
      } catch {
        /* offline drive */
      }
      const ex = seen.get(key);
      if (ex) {
        ex.labels.push(r.label);
        continue;
      }
      const row = { drive: process.platform === 'win32' ? drive : r.path, labels: [r.label], free, total, online };
      seen.set(key, row);
      out.push(row);
    }
    return out;
  }

  // ------------------------------------------------------------------ tags
  updateTag(id: number, patch: { name?: string; parentId?: number | null; aliases?: string[] }) {
    this.store.updateTag(id, patch);
  }
  createTag(name: string, parentId: number | null = null) {
    return this.store.createTag(name, parentId);
  }
  mergeTags(fromId: number, intoId: number) {
    this.store.mergeTags(fromId, intoId);
  }
  deleteTag(id: number) {
    this.store.deleteTag(id);
  }

  // ------------------------------------------------------------------ triage
  snapshotMeta(ids: number[]) {
    return this.store.snapshotMeta(ids);
  }
  restoreMeta(snaps: MetaSnapshot[]) {
    this.store.restoreMeta(snaps);
  }

  // ------------------------------------------------------------------ reminders
  reminders() {
    return reminders.listReminders(this.store);
  }
  remindersForFile(fileId: number) {
    return reminders.remindersForFile(this.store, fileId);
  }
  opsCalendar(opts: { month?: string; excludePersonal?: boolean } = {}) { return this.mindmapOpsCtrl.opsCalendar(opts); }
  opsCalendarExportIcs(opts: { month?: string; excludePersonal?: boolean; targetPath?: string } = {}) { return this.mindmapOpsCtrl.opsCalendarExportIcs(opts); }
  deliveryPackPreview(opts: { fileIds: number[] }) { return this.mindmapOpsCtrl.deliveryPackPreview(opts); }
  deliveryPackExport(opts: Parameters<MindmapOpsController['deliveryPackExport']>[0]) { return this.mindmapOpsCtrl.deliveryPackExport(opts); }
  deliveryPackList() { return this.mindmapOpsCtrl.deliveryPackList(); }
  deliveryPackDelete(id: number) { return this.mindmapOpsCtrl.deliveryPackDelete(id); }
  reminderDone(key: string) {
    reminders.markDone(this.store, key);
    this.hooks.trayRefresh?.();
  }
  reminderReopen(key: string) {
    reminders.reopen(this.store, key);
    this.hooks.trayRefresh?.();
  }
  reminderSnooze(key: string, days: number) {
    reminders.snooze(this.store, key, days);
    this.hooks.trayRefresh?.();
  }
  addReminder(r: reminders.NewReminder) {
    const id = reminders.addReminder(this.store, { ...r, source: r.source ?? '手动' });
    this.hooks.trayRefresh?.();
    return id;
  }
  deleteReminder(id: number) {
    reminders.deleteReminder(this.store, id);
    this.hooks.trayRefresh?.();
  }
  /** On start and daily: date rules, then notifications for reminders that crossed a threshold. */
  dailyCheck(notify = true) {
    try {
      const s = rules.runSchedules(this.store);
      if (s.files) this.emit({ type: 'rules-ran', files: s.files, rules: s.rules, queued: s.queued });
    } catch (e: any) {
      this.emit({ type: 'error', message: `定时规则出错：${e?.message ?? e}` });
    }
    this.events.emit('ops.triggers_requested', { source: 'dailyCheck' });
    const items = reminders.listReminders(this.store);
    const fresh = reminders.pendingNotifications(items, reminders.loadStates(this.store));
    const attention = items.filter(reminders.isAttention);
    // One summary per day (on start or when the date rolls over), plus any reminder that newly crossed a threshold.
    const today = reminders.ymd();
    const daily = attention.length > 0 && this.store.getKv('reminders_notified_day') !== today;
    const show = daily ? attention : fresh;
    const cfg = this.store.getConfig();
    if (show.length && notify && cfg.notifyReminders !== false) {
      const first = show[0];
      const isEn = cfg.locale === 'en';
      const title = isEn ? 'Vektor · Reminders' : 'Vektor · 到期提醒';
      const body = isEn
        ? (show.length === 1
          ? `${first.title}\n${reminders.reminderText(first, true)}`
          : `${first.title}, ${reminders.reminderText(first, true)}\n${show.length} reminders due — open Vektor to review`)
        : (show.length === 1
          ? `${first.title}\n${reminders.reminderText(first)}`
          : `${first.title}，${reminders.reminderText(first)}\n共 ${show.length} 项到期提醒，打开 Vektor 查看`);
      this.hooks.notify?.(title, body);
    }
    if (daily) this.store.setKv('reminders_notified_day', today);
    if (fresh.length) reminders.markNotified(this.store, fresh);
    if (show.length) this.emit({ type: 'reminders', count: attention.length });
    this.store.save();
    return show.length;
  }

  // ------------------------------------------------------------------ rules
  listRules() {
    return rules.listRules(this.store);
  }
  saveRule(r: rules.NewRule) {
    return rules.saveRule(this.store, r);
  }
  deleteRule(id: number) {
    rules.deleteRule(this.store, id);
  }
  setRuleEnabled(id: number, enabled: boolean) {
    rules.setRuleEnabled(this.store, id, enabled);
  }
  dryRunRule(r: rules.NewRule) {
    const errs = rules.validateRule(r, rules.evalContext(this.store));
    if (errs.length) throw new Error(errs.join('；'));
    return rules.dryRun(this.store, { ...r, id: r.id ?? 0 } as rules.Rule, { limit: 300 });
  }
  applyRule(id: number) {
    const res = rules.applyToExisting(this.store, id);
    this.store.save();
    return res;
  }
  ruleLog() {
    return rules.listRuleLog(this.store);
  }
  undoRuleLog(id: number) {
    return rules.undoRuleLog(this.store, id);
  }
  ruleTemplates() {
    return rules.ruleTemplates(this.store.listFields());
  }
  organizeQueue() {
    return rules.listQueue(this.store);
  }
  clearOrganizeQueue(ids?: number[]) {
    rules.clearQueue(this.store, ids);
  }

  // ------------------------------------------------------------------ ops event rules
  opsRuleTemplates() { return this.mindmapOpsCtrl.opsRuleTemplates(); }
  opsRuleList() { return this.mindmapOpsCtrl.opsRuleList(); }
  opsRuleSave(input: opsRules.NewOpsRule) { return this.mindmapOpsCtrl.opsRuleSave(input); }
  opsRuleSetEnabled(id: number, enabled: boolean) { return this.mindmapOpsCtrl.opsRuleSetEnabled(id, enabled); }
  opsRuleDelete(id: number) { return this.mindmapOpsCtrl.opsRuleDelete(id); }
  opsRuleDryRun(opts?: { ruleId?: number; triggerTypes?: opsRules.OpsTriggerType[] }) { return this.mindmapOpsCtrl.opsRuleDryRun(opts); }
  opsRuleRun(opts?: { ruleId?: number; triggerTypes?: opsRules.OpsTriggerType[] }) { return this.mindmapOpsCtrl.opsRuleRun(opts); }
  opsRuleRuns(limit = 100) { return this.mindmapOpsCtrl.opsRuleRuns(limit); }
  opsRuleUndo(runId: number) { return this.mindmapOpsCtrl.opsRuleUndo(runId); }

  // ------------------------------------------------------------------ social publishing
  listPublish(f: Parameters<typeof publish.listPublish>[1] = {}) {
    return publish.listPublish(this.store, f);
  }
  savePublish(r: publish.NewPublishRecord) {
    return publish.savePublish(this.store, r);
  }
  savePublishBatch(
    base: publish.NewPublishRecord,
    targets: { accountId?: number | null; platform?: string; account?: string; brand?: string }[],
  ) {
    return publish.savePublishBatch(this.store, base, targets);
  }
  setPublishStatus(id: number, status: publish.PublishStatus) {
    publish.setPublishStatus(this.store, id, status, reminders.ymd());
  }
  setPublishDate(id: number, date: string) {
    return publish.setPublishDate(this.store, id, date);
  }
  deletePublish(id: number) {
    publish.deletePublish(this.store, id);
  }
  calendarMonth(month: string) {
    return publish.calendarMonth(this.store, month);
  }
  staleSocialAccounts(staleDays = 14) {
    return publish.accountLastPublished(this.store, staleDays, reminders.ymd());
  }

  // ------------------------------------------------------------------ content index / OCR
  setRootContentMode(id: number, mode: ContentMode) {
    this.store.updateRoot(id, { contentMode: mode });
    if (mode === 'off') {
      // Turning it off forgets the extracted text of this folder (the files are untouched).
      const ids = this.store.all<{ id: number }>('SELECT id FROM files WHERE root_id = ?', [id]).map((r) => Number(r.id));
      this.content?.remove(ids);
      this.store.run('UPDATE files SET text_status = NULL WHERE root_id = ?', [id]);
    }
    this.kickContent();
  }

  private pendingSql(kinds: ('doc' | 'pdf' | 'image')[]) {
    const exts = new Set<string>();
    if (kinds.includes('doc')) DOC_EXT.forEach((e) => exts.add(e));
    if (kinds.includes('pdf')) PDF_EXT.forEach((e) => exts.add(e));
    if (kinds.includes('image')) OCR_IMAGE_EXT.forEach((e) => exts.add(e));
    const list = [...exts].map((e) => `'${e}'`).join(',');
    return `FROM files f JOIN roots r ON r.id = f.root_id WHERE r.online = 1 AND r.content_mode IN ('text', 'ocr') AND f.text_status IS NULL
      AND (lower(f.ext) IN (${list})) AND (r.content_mode = 'ocr' OR lower(f.ext) NOT IN (${OCR_IMAGE_EXT.map((e) => `'${e}'`).join(',')}))`;
  }

  /** Progress per folder for the status bar and settings. */
  contentStatus() {
    const roots = this.store.listRoots().filter((r) => r.contentMode !== 'off');
    const per = roots.map((r) => {
      const exts = eligibleExts(r.contentMode).map((e) => `'${e}'`).join(',');
      const row = this.store.get<Record<string, number>>(
        `SELECT COUNT(*) AS total, SUM(CASE WHEN text_status IS NOT NULL THEN 1 ELSE 0 END) AS done, SUM(CASE WHEN text_status = 'ok' THEN 1 ELSE 0 END) AS ok,
         SUM(CASE WHEN text_status = 'error' THEN 1 ELSE 0 END) AS errors FROM files WHERE root_id = ? AND lower(ext) IN (${exts})`,
        [r.id],
      )!;
      return { rootId: r.id, label: r.label, mode: r.contentMode, total: Number(row.total), done: Number(row.done ?? 0), ok: Number(row.ok ?? 0), errors: Number(row.errors ?? 0) };
    });
    const total = per.reduce((a, b) => a + b.total, 0);
    const done = per.reduce((a, b) => a + b.done, 0);
    const errors = per.reduce((a, b) => a + b.errors, 0);
    let lastError: string | null = null;
    if (errors > 0 && this.contentErrors.size > 0) {
      for (const msg of this.contentErrors.values()) lastError = msg;
    }
    return {
      roots: per,
      total,
      done,
      errors,
      lastError,
      paused: this.contentPaused,
      current: this.lastContent && Date.now() - this.lastContent.at < 120000 ? this.lastContent.name : null,
      indexed: this.content?.count() ?? 0,
    };
  }

  pauseContent(paused: boolean) {
    this.contentPaused = paused;
    if (!paused) this.kickContent();
    this.emit({ type: 'content-progress', ...this.contentStatus() });
  }

  /** Start background extraction: Office/text here, PDFs and images in the OCR window. */
  kickContent() {
    if (!this.content || this.contentPaused) return;
    void this.docLoop();
    const n = Number(this.store.get<{ n: number }>(`SELECT COUNT(*) AS n ${this.pendingSql(['pdf', 'image'])}`)!.n);
    if (n > 0) this.hooks.ensureOcr?.();
  }

  private async docLoop() {
    if (this.docLoopRunning) return;
    this.docLoopRunning = true;
    try {
      for (;;) {
        if (this.contentPaused || !this.content) break;
        const rows = this.store.all<{ id: number; path: string; ext: string; name: string }>(`SELECT f.id, f.path, f.ext, f.name ${this.pendingSql(['doc'])} LIMIT 20`);
        if (!rows.length) break;
        for (const r of rows) {
          let status = 'ok';
          try {
            const text = await extractDocText(String(r.path), String(r.ext));
            if (text) {
              this.content.set(Number(r.id), text, 'text');
              this.contentErrors.delete(Number(r.id));
              this.store.run('UPDATE files SET text_status = ?, text_at = ? WHERE id = ?', ['ok', Date.now(), r.id]);
              this.onContentIndexed(Number(r.id), text, 'text');
            } else {
              status = 'empty';
              this.contentErrors.delete(Number(r.id));
              this.store.run('UPDATE files SET text_status = ?, text_at = ? WHERE id = ?', [status, Date.now(), r.id]);
            }
          } catch (e: any) {
            status = e?.message === 'too-large' ? 'skipped' : 'error';
            if (status === 'error') this.contentErrors.set(Number(r.id), String(e?.message ?? e).slice(0, 160));
            else this.contentErrors.delete(Number(r.id));
            this.store.run('UPDATE files SET text_status = ?, text_at = ? WHERE id = ?', [status, Date.now(), r.id]);
          }
          this.lastContent = { id: Number(r.id), name: String(r.name), at: Date.now() };
          this.emit({ type:'file-text-updated', fileId:Number(r.id) });
          // Stay out of the way of the UI.
          await new Promise((res) => setTimeout(res, 15));
        }
        this.emit({ type: 'content-progress', ...this.contentStatus() });
      }
    } finally {
      this.docLoopRunning = false;
    }
  }

  private onContentIndexed(id: number, text: string, method: string) {
    try {
      const f = this.store.getFile(id);
      if (!f || !text.trim()) return;
      let touched = false;
      const existingSug = new Set(this.store.getSuggestions(id).map((s) => s.fieldId));
      const textSugs = extractFieldSuggestionsFromText(text, this.store.listFields(), method === 'ocr' ? 'OCR 识别' : '文档文字')
        .filter((s) => !existingSug.has(s.fieldId));
      if (textSugs.length) {
        this.store.setSuggestions(id, textSugs);
        touched = true;
      }
      if (!f.category && !f.suggestedCategory) {
        const cls = classifyFromText(text, f.ext, this.store.getConfig().categoryRules);
        if (cls.category) {
          this.store.run('UPDATE files SET suggested_category = ? WHERE id = ?', [cls.category, id]);
          touched = true;
        }
      }
      const sum = rules.runTrigger(this.store, 'contentIndexed', [id]);
      if (sum.files > 0) {
        touched = true;
        this.emit({ type: 'rules-ran', files: sum.files, rules: sum.rules, queued: sum.queued });
      }
      if (touched) {
        this.store.save();
        this.emit({ type: 'index-changed', updated: 1 });
      }
    } catch (e: any) {
      this.emit({ type: 'error', message: `正文联动规则出错：${e?.message ?? e}` });
    }
  }

  /** Jobs for the OCR window: PDFs (text layer, OCR for scans when allowed) and images (OCR folders only). */
  contentJobs(limit = 1) {
    if (this.contentPaused || !this.content) return [];
    const now = Date.now();
    for (const [id, at] of this.contentRunning) if (now - at > 10 * 60000) this.contentRunning.delete(id);
    const busy = [...this.contentRunning.keys()];
    const special = [...this.clueOcr].filter(([id, job]) => !job.done && !this.contentRunning.has(id)).slice(0, limit)
      .flatMap(([id, job]) => {
        const f = this.store.getFile(id);
        if (!f || clueFingerprint(f) !== job.fingerprint) { job.done = true; return []; }
        this.clueOcrInFlight.set(id, job);
        return [{ id, ext: f.ext, name: f.name, size: f.size, mode: 'ocr' }];
      });
    const normal = this.store.all<{ id: number; ext: string; name: string; size: number; mode: string }>(
      `SELECT f.id, f.ext, f.name, f.size, r.content_mode AS mode ${this.pendingSql(['pdf', 'image'])} ${busy.length ? `AND f.id NOT IN (${busy.join(',')})` : ''} ORDER BY f.added_at DESC LIMIT ?`,
      [Math.max(0, limit - special.length)],
    );
    const specialIds = new Set(special.map((r) => r.id));
    return [...special, ...normal.filter((r) => !specialIds.has(r.id))].map((r) => {
      this.contentRunning.set(Number(r.id), now);
      return { id: Number(r.id), ext: String(r.ext).toLowerCase(), name: String(r.name), size: Number(r.size), kind: contentJobKind(String(r.ext), r.mode as ContentMode), ocr: r.mode === 'ocr' };
    });
  }

  /** Result from the OCR window. */
  saveContentResult(id: number, res: { text?: string; method?: string; status: string; pages?: string[]; totalPages?: number; error?: string }) {
    this.contentRunning.delete(id);
    const priority = this.clueOcrInFlight.get(id);
    this.clueOcrInFlight.delete(id);
    if (priority) {
      priority.done = true;
      const file = this.store.getFile(id);
      if (this.clueOcr.get(id) !== priority || !file || clueFingerprint(file) !== priority.fingerprint) return false;
    }
    if (!this.store.get('SELECT 1 FROM files WHERE id = ?', [id])) return false;
    let text = res.status === 'ok' ? (res.text ?? '') : '';
    const method = res.method ?? 'ocr';
    const starts: number[] = [];
    if (res.status === 'ok' && Array.isArray(res.pages)) {
      const parts = res.pages.slice(0, 200).map((p) => typeof p === 'string' ? normalizeText(p) : '');
      let line = 1;
      for (const part of parts) {
        starts.push(part ? line : 0);
        if (part) line += part.split('\n').length;
      }
      text = parts.filter(Boolean).join('\n');
    }
    if (priority) {
      if (text) priority.source = { text: normalizeText(text), pageStarts: starts, totalPages: res.totalPages };
      const f = this.store.getFile(id);
      const root = f && this.store.getRoot(f.rootId);
      if (!root || !contentJobKind(f!.ext, root.contentMode)) return true;
    }
    if (res.status === 'ok' && text.trim()) this.content?.set(id, text, method, starts, res.totalPages);
    const status = res.status === 'ok' && !text.trim() ? 'empty' : res.status;
    if (status === 'error') this.contentErrors.set(id, String(res.error ?? '提取或 OCR 失败').slice(0, 160));
    else this.contentErrors.delete(id);
    this.store.run('UPDATE files SET text_status = ?, text_at = ? WHERE id = ?', [status, Date.now(), id]);
    if (res.status === 'ok' && text.trim()) this.onContentIndexed(id, text, method);
    const f = this.store.get<{ name: string }>('SELECT name FROM files WHERE id = ?', [id]);
    this.emit({ type:'file-text-updated', fileId:id });
    this.lastContent = { id, name: String(f?.name ?? ''), at: Date.now() };
    this.emit({ type: 'content-progress', ...this.contentStatus() });
    return true;
  }

  getFileText(id: number) {
    const t = this.content?.get(id);
    const f = this.store.get<{ text_status: string | null }>('SELECT text_status FROM files WHERE id = ?', [id]);
    return { status: f?.text_status ?? null, text: t?.text ?? '', method: t?.method ?? '', error: this.contentErrors.get(id) ?? '' };
  }

  boardFileTextState(projectId:number, fileId:number) {
    const member = this.store.get(`SELECT 1 FROM project_items i JOIN projects p ON i.project_id=p.id
      WHERE p.id=? AND p.board_skin='standard' AND i.type='file' AND i.file_id=? LIMIT 1`,[projectId,fileId]);
    const f = member && this.store.getFile(fileId);
    if (!f) return null;
    const root = this.store.getRoot(f.rootId);
    const state = !root?.online ? 'offline' : fs.existsSync(f.path) ? 'ok' : 'missing';
    const revision = f.textStatus === 'ok' ? this.content?.textRevisions([fileId]).get(fileId) : undefined;
    return {state,info:{...fileTextInfo(f.ext,f.textStatus,root?.contentMode ?? 'off',revision!==undefined,state,this.contentPaused),revision}};
  }

  retryBoardText(projectId:number, fileId:number) {
    const project = projects.getProject(this.store,projectId);
    if (!project || project.status !== 'active' || project.boardSkin !== 'standard' ||
        project.decisionClosedAt !== undefined || !this.content || !Number.isSafeInteger(fileId)) return false;
    if (!this.boardFileTextState(projectId,fileId)?.info.canRetry || this.contentRunning.has(fileId)) return false;
    // Preserve any cached text until successful extraction replaces it.
    this.store.run('UPDATE files SET text_status = NULL WHERE id = ?', [fileId]);
    this.kickContent();
    return true;
  }

  /** Re-run extraction for one file (e.g. after OCR failed). */
  redoContent(id: number) {
    this.content?.remove([id]);
    this.contentErrors.delete(id);
    this.store.run('UPDATE files SET text_status = NULL WHERE id = ?', [id]);
    this.kickContent();
  }

  /** Re-queue all files whose text extraction / OCR failed (`text_status = 'error'`). */
  retryFailedContent(rootId?: number): number {
    const where = rootId ? "text_status = 'error' AND root_id = ?" : "text_status = 'error'";
    const params = rootId ? [rootId] : [];
    const ids = this.store.all<{ id: number }>(`SELECT id FROM files WHERE ${where}`, params).map((r) => Number(r.id));
    if (!ids.length) return 0;
    for (const id of ids) this.contentErrors.delete(id);
    this.store.run(`UPDATE files SET text_status = NULL WHERE ${where}`, params);
    this.contentPaused = false;
    this.kickContent();
    this.emit({ type: 'content-progress', ...this.contentStatus() });
    return ids.length;
  }

  /** First part of a text file for the quick preview (UTF-8 / GBK). */
  previewText(id: number) {
    const f = this.store.getFile(id);
    if (!f) throw new Error('文件不存在');
    if (!fs.existsSync(f.path)) throw new Error('原文件不可访问');
    const fd = fs.openSync(f.path, 'r');
    try {
      const buf = Buffer.alloc(Math.min(TEXT_PREVIEW_BYTES, fs.fstatSync(fd).size));
      fs.readSync(fd, buf, 0, buf.length, 0);
      return { text: decodeTextPreview(buf), truncated: f.size > TEXT_PREVIEW_BYTES };
    } finally {
      fs.closeSync(fd);
    }
  }
  /** On-demand text extraction for DOCX/PPTX QuickLook fallback. */
  async previewDocText(id: number): Promise<{ text: string; truncated: boolean }> {
    const f = this.store.getFile(id);
    if (!f) throw new Error('文件不存在');
    if (!fs.existsSync(f.path)) throw new Error('原文件不可访问');
    const text = await extractDocText(f.path, f.ext);
    return { text: text ?? '', truncated: false };
  }
  previewTable(id: number) {
    const f = this.store.getFile(id);
    if (!f) throw new Error('文件不存在');
    if (!fs.existsSync(f.path)) throw new Error('原文件不可访问');
    const st = fs.statSync(f.path);
    if (st.size > 25 * 1024 * 1024) throw new Error('表格超过 25MB，请用默认程序打开');
    return parseSpreadsheetPreview(new Uint8Array(fs.readFileSync(f.path)), f.ext);
  }

  // ------------------------------------------------------------------ password vault delegation
  vaultStatus() { return this.vaultCtrl.vaultStatus(); }
  vaultPickFile(mode: 'create' | 'open') { return this.vaultCtrl.vaultPickFile(mode); }
  vaultCreate(file: string, master: string) { return this.vaultCtrl.vaultCreate(file, master); }
  vaultOpen(file: string | null, master: string) { return this.vaultCtrl.vaultOpen(file, master); }
  vaultLock(auto = false) { return this.vaultCtrl.vaultLock(auto); }
  vaultIdleCheck() { return this.vaultCtrl.vaultIdleCheck(); }
  vaultTouch() { return this.vaultCtrl.vaultTouch(); }
  vaultList(q = '') { return this.vaultCtrl.vaultList(q); }
  vaultGet(uuid: string) { return this.vaultCtrl.vaultGet(uuid); }
  vaultReveal(uuid: string) { return this.vaultCtrl.vaultReveal(uuid); }
  vaultSave(entry: EntryInput) { return this.vaultCtrl.vaultSave(entry); }
  vaultDelete(uuid: string) { return this.vaultCtrl.vaultDelete(uuid); }
  vaultChangeMaster(oldPw: string, newPw: string) { return this.vaultCtrl.vaultChangeMaster(oldPw, newPw); }
  vaultCopy(uuid: string, field: 'Password' | 'UserName' | 'URL' = 'Password') { return this.vaultCtrl.vaultCopy(uuid, field); }
  clearClipboard() { return this.vaultCtrl.clearClipboard(); }
  clearClipboardOnQuit() { return this.vaultCtrl.clearClipboardOnQuit(); }
  vaultGenerate(opts: Partial<GenOptions> = {}) { return this.vaultCtrl.vaultGenerate(opts); }
  vaultStrength(pw: string) { return this.vaultCtrl.vaultStrength(pw); }
  vaultForFile(fileId: number) { return this.vaultCtrl.vaultForFile(fileId); }

  // ================================================================== v0.4
  // ------------------------------------------------------------------ AI model (optional, off by default)
  private aiConfig(): AiConfig {
    return normalizeAiConfig(this.store.getConfig().ai);
  }
  private aiKeys(): KeyStore {
    const none: Crypt = { available: () => false, encrypt: () => Buffer.alloc(0), decrypt: () => '' };
    return new KeyStore(path.join(this.paths.userData, 'ai-key.bin'), this.hooks.crypt ?? none);
  }
  /** The one gate to the network: throws unless the owner switched AI on and filled in endpoint and model. */
  private aiChat(projectId?: number, latticeSignal?: AbortSignal): ChatFn {
    const c = this.aiConfig();
    if (!aiReady(c)) throw new AiError('AI 未开启。请先在 设置 → AI 模型 里填写并打开', 'off');
    if (projectId !== undefined) this.requireCluePermission(projectId);
    const key = this.aiKeys().get();
    const timeoutMs = isLoopback(c.baseUrl) ? 240_000 : 120_000;
    return (messages) => chat({ baseUrl: c.baseUrl, model: c.model, key, messages, timeoutMs,
      signal: latticeSignal,
      fetchImpl: latticeSignal ? (url, init) => fetch(url, { ...init, redirect: 'error' }) : undefined,
    });
  }

  private requireCluePermission(projectId: number) {
    const project = projects.getProject(this.store, projectId);
    if (project?.decisionClosedAt !== undefined) throw new Error('该案件已结案，画布为只读');
    if (project?.boardSkin === 'clue' && !this.clueConfig(projectId).available) {
      throw new Error('请在线索墙的 AI 设置里开启当前项目的 AI 权限');
    }
  }

  private cachedClueText(file: FileRow): ClueText | undefined {
    const cached = this.content?.getClueText(file.id, clueFingerprint(file));
    const indexed = cached ?? (file.textStatus === 'ok' ? this.content?.get(file.id) : undefined);
    if (!indexed) return;
    if ((file.ext === 'pdf' && !indexed.totalPages) || (['xlsx','xlsm','csv','tsv'].includes(file.ext) && cached?.limited === undefined)) {
      if (fs.existsSync(file.path)) return;
      return {...indexed, limited: true};
    }
    return indexed;
  }

  private async readClueText(file: FileRow, signal: AbortSignal): Promise<ClueText> {
    signal.throwIfAborted();
    const store = this.store;
    const ext = file.ext.toLowerCase();
    const fingerprint = clueFingerprint(file);
    const cached = this.cachedClueText(file);
    const sheet = ['xlsx', 'xlsm', 'csv', 'tsv'].includes(ext);
    if (cached && (!sheet || cached.tables?.length) && (ext !== 'pdf' || cached.pageStarts?.length)) return cached;
    if (!fs.existsSync(file.path)) {
      if (cached) return cached;
      throw new Error('missing');
    }
    let source: ClueText;
    if (sheet) {
      if (file.size > 60 * 1024 * 1024) throw new Error('no-text');
      const book = parseSpreadsheetPreview(await fsp.readFile(file.path), ext, 500, 50, true);
      const column = (index: number) => index < 26 ? String.fromCharCode(65 + index) : `A${String.fromCharCode(65 + index - 26)}`;
      const rows = book.sheets.flatMap((s) => s.rows.flatMap((row, i) => {
        const cells = row.map((c) => normalizeText(c).replaceAll('\n', ' '));
        const first = cells.findIndex(Boolean);
        if (first < 0) return [];
        let last = cells.length - 1;
        while (!cells[last]) last--;
        const n = s.rowNumbers?.[i] ?? i + 1;
        const range = first === last ? `${column(first)}${n}` : `${column(first)}${n}:${column(last)}${n}`;
        return [{ text: cells.slice(first, last + 1).join(' | '), table: `${s.name}!${range}` }];
      }));
      source = { text: normalizeText(rows.map((row) => row.text).join('\n')), tables: rows.map((row) => row.table), limited: book.truncated };
    } else if (DOC_EXT.includes(ext)) {
      source = { text: await extractDocText(file.path, ext) };
    } else if (this.content && (PDF_EXT.includes(ext) || OCR_IMAGE_EXT.includes(ext))) {
      const queued = this.clueOcr.get(file.id);
      const job = queued?.fingerprint === fingerprint ? queued : { fingerprint, waiters: 0, done: false };
      this.clueOcr.set(file.id, job);
      job.waiters++;
      this.hooks.ensureOcr?.();
      const deadline = Date.now() + 120_000;
      try {
        const wait = await import('node:timers/promises');
        while (!job.done && Date.now() < deadline) await wait.setTimeout(350, undefined, { signal });
        if (!job.done && !cached) throw new Error('ocr-timeout');
        source = job.source ?? cached ?? { text: '' };
      } finally {
        if (--job.waiters === 0 && this.clueOcr.get(file.id) === job) this.clueOcr.delete(file.id);
      }
    } else {
      throw new Error('unsupported');
    }
    signal.throwIfAborted();
    if (!source.text.trim()) throw new Error('no-text');
    const current = store === this.store ? store.getFile(file.id) : undefined;
    if (!current || clueFingerprint(current) !== fingerprint) throw new Error('missing');
    this.content?.setClueText(file.id, fingerprint, source);
    return source;
  }

  private clueChat(id: number, signal: AbortSignal): ClueChatFn {
    const config = this.clueConfig(id);
    if (!config.available) throw new Error('线索墙 AI 未开启或当前项目不允许此服务');
    const c = this.aiConfig();
    const key = this.aiKeys().get();
    const endpoint = JSON.stringify([c.baseUrl, c.model]);
    return async (messages, schema) => {
      const options = { baseUrl: c.baseUrl, model: c.model, key, messages, signal, timeoutMs: config.local ? 240_000 : 120_000 };
      const formats: JsonResponseFormat[] = [{ type: 'json_schema', json_schema: schema }, { type: 'json_object' }];
      for (let index = this.clueFormatFallback.get(endpoint) ?? 0; index < formats.length; index++) {
        try {
          return await chat({ ...options, responseFormat: formats[index] });
        } catch (error) {
          if (!(error instanceof AiError && (error.code === 'bad' || error.code === 'server')
            && /response.?format|json.?schema|json.?object|json.?mode/i.test(error.message))) throw error;
          this.clueFormatFallback.set(endpoint, Math.max(index + 1, this.clueFormatFallback.get(endpoint) ?? 0));
        }
      }
      return chat(options);
    };
  }

  clueConfig(id: number) {
    const project = projects.getProject(this.store, id);
    if (!project) throw new Error('项目不存在');
    const c = this.aiConfig();
    const local = isLoopback(c.baseUrl);
    let host = '';
    try { host = new URL(c.baseUrl).origin; } catch { /* AI has not yet been configured */ }
    const ready = aiReady(c);
    const available = ready && project.boardSkin === 'clue' && project.status === 'active' && project.decisionClosedAt === undefined &&
      (local || project.clueSettings.cloudHost === host);
    return { ready, available, local, host, settings: project.clueSettings };
  }

  clueSaveSettings(id: number, patch: Partial<ClueSettings>) {
    const before = this.clueConfig(id);
    const safePatch = { ...patch };
    if (safePatch.cloudHost && safePatch.cloudHost !== before.host) throw new Error('AI 服务已更换，请重新核对地址');
    if (safePatch.fullTextHost && safePatch.fullTextHost !== before.host) throw new Error('请先核对本项目使用的云端服务地址');
    delete safePatch.folders;
    if (safePatch.inquiries) {
      const project = projects.getProject(this.store, id);
      if (project?.status !== 'active' || project.decisionClosedAt !== undefined) throw new Error('案件为只读');
      const previous = before.settings.inquiries ?? [];
      const added = safePatch.inquiries.filter((r) => !previous.some((p) => p.rowId===r.rowId && p.field===r.field && p.question===r.question));
      safePatch.inquiries = [...previous,...added].slice(-500);
    }
    projects.updateClueSettings(this.store, id, safePatch);
    this.store.save();
    const after = this.clueConfig(id);
    if (!after.available || before.settings.fullTextHost && !after.settings.fullTextHost) this.clueJobs.cancel(id);
    return after;
  }

  async clueCurrentRevision(id: number, key: string) {
    const [itemId, version] = String(key).split('/');
    const board = projects.getBoard(this.store,id);
    const item = board.items.find((i) => i.id === itemId && i.type === 'file');
    const old = version === 'prev' ? item?.meta?.previousExtract : item?.meta?.clueExtract;
    if (!item || !old || board.boardSkin !== 'clue') throw new Error('请选择一份已有摘录的文件');
    const group = this.store.getVersionGroupOf(old.fileId);
    const file = this.store.getFile(group?.currentFileId ?? old.fileId);
    if (!file) throw new Error('当前版文件未在资料库中找到');
    if (!fs.existsSync(file.path)) throw new Error('当前版原文件暂不可访问');
    const source = await this.readClueText(file,new AbortController().signal);
    const {entries,truncated} = extractEntries(source,file.name,itemId,file.id);
    const clues = old.clues.flatMap((c) => {
      const q = findClueSource(source,itemId,file.id,c.snippet);
      return q ? [{...c,...q}] : [];
    });
    return {name:file.name, extract:{fileId:file.id,fingerprint:clueFingerprint(file),entries,clues},
      limited:truncated || !!source.limited || source.text.length>=60000 || !!source.pageStarts?.includes(0) ||
        (source.totalPages ?? 0) > (source.pageStarts?.length ?? 0)};
  }

  clueRun(id: number, ids?: string[], fresh: string[] = []) {
    return this.clueJobs.start(id, ids, fresh);
  }
  clueJob(id: number) { return this.clueJobs.state(id); }
  clueCancel(id: number) { this.clueJobs.cancel(id); }
  clueAcknowledged(id: number, batchId: number) { this.clueJobs.acknowledge(id, batchId); }

  private queueClueFolderFiles(newIds: number[]) {
    const projectsWithFolders = projects.listProjects(this.store, { archived: false })
      .filter((p) => p.boardSkin === 'clue' && p.clueSettings.folders.length);
    if (!projectsWithFolders.length) return;
    const files = this.store.query({ ids: newIds, allVersions: true, content: false });
    for (const p of projectsWithFolders) {
      const ids = files.filter((f) => p.clueSettings.folders.some((folder) => isInside(folder, f.path))).map((f) => f.id);
      if (!ids.length) continue;
      if (p.clueSettings.autoNew && this.clueConfig(p.id).available) {
        const added = projects.addFilesToProject(this.store, p.id, ids);
        if (added.itemIds.length) this.clueJobs.start(p.id, added.itemIds, added.itemIds);
      } else {
        this.emit({ type: 'clue-new-files', projectId: p.id, ids });
      }
    }
  }
  aiStatus() {
    const config = this.aiConfig();
    const keys = this.aiKeys();
    return { config, ready: aiReady(config), problem: config.baseUrl || config.model ? validateAiConfig(config) : null, hasKey: keys.has(), encryption: keys.canEncrypt(), local: isLoopback(config.baseUrl) };
  }
  aiSaveConfig(patch: Partial<AiConfig>) {
    const before = this.aiConfig();
    const c = normalizeAiConfig({ ...before, ...patch });
    const problem = validateAiConfig(c);
    // Half-filled settings can be saved while it is off; switching it on needs a usable endpoint and model.
    if (c.enabled && problem) throw new Error(problem);
    this.store.setConfig({ ai: c });
    if (!c.enabled || before.baseUrl !== c.baseUrl || before.model !== c.model) {
      resetLatticeGrants(this.store);
      this.clueJobs.cancelAll();
    }
    return this.aiStatus();
  }
  aiSetKey(key: string) {
    this.aiKeys().set(key);
    resetLatticeGrants(this.store);
    return this.aiStatus();
  }
  aiClearKey() {
    this.aiKeys().clear();
    resetLatticeGrants(this.store);
    return this.aiStatus();
  }
  /** 「测试连接」: one short fixed sentence to the endpoint as typed (works before switching AI on). No file content is sent. */
  async aiTest(patch: Partial<AiConfig> = {}, typedKey = '') {
    const c = normalizeAiConfig({ ...this.aiConfig(), ...patch });
    const problem = validateAiConfig(c);
    if (problem) throw new Error(problem);
    const t0 = Date.now();
    const timeoutMs = isLoopback(c.baseUrl) ? 240_000 : 30_000;
    const reply = await chat({ baseUrl: c.baseUrl, model: c.model, key: typedKey.trim() || this.aiKeys().get(), messages: [{ role: 'user', content: '请只回复两个字：收到' }], maxTokens: 20, timeoutMs });
    return { ms: Date.now() - t0, reply: reply.trim().slice(0, 60), model: c.model };
  }
  async aiListModels(draft?: { baseUrl?: string }, typedKey = ''): Promise<string[]> {
    const baseUrl = String(draft?.baseUrl ?? this.aiConfig().baseUrl ?? '').trim();
    if (!baseUrl) throw new Error('请先填写接口地址');
    const c = normalizeAiConfig({ ...this.aiConfig(), baseUrl, model: 'probe' });
    const problem = validateAiConfig(c);
    if (problem) throw new Error(problem);
    return listModels(c.baseUrl, typedKey.trim() || this.aiKeys().get());
  }

  private fileAnalysisInputs(fileIds: number[]): { inputs: FileAnalysisInput[]; skipped: number } {
    const seen = new Set<number>();
    const ids: number[] = [];
    for (const raw of fileIds ?? []) {
      const id = Number(raw);
      if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
      if (ids.length >= 50) break;
    }
    const inputs: FileAnalysisInput[] = [];
    const vaultPath = this.store.getConfig().vaultPath;
    let skipped = Math.max(0, (fileIds?.length ?? 0) - ids.length);
    for (const id of ids) {
      const f = this.store.getFile(id);
      const root = f ? this.store.getRoot(f.rootId) : undefined;
      if (!f || !root || !root.online || !fs.existsSync(f.path)) {
        skipped += 1;
        continue;
      }
      if (isBlockedSensitiveFile(f.path, vaultPath)) {
        skipped += 1;
        continue;
      }
      const thumbPath = path.join(this.paths.thumbs, `${f.id}.jpg`);
      const textSnippet = f.textStatus === 'ok' ? (this.content?.get(f.id)?.text ?? '') : '';
      inputs.push({
        id: f.id,
        name: f.name,
        path: f.path,
        relPath: f.relPath,
        ext: f.ext,
        kind: f.kind,
        size: f.size,
        category: f.category,
        rootId: f.rootId,
        rootLabel: root.label,
        rootMode: root.mode,
        note: f.note,
        tags: f.tags,
        textSnippet,
        thumbPath: fs.existsSync(thumbPath) ? thumbPath : undefined,
        allowDiskRead: root.contentMode !== 'off',
      });
    }
    return { inputs, skipped };
  }

  aiFileAnalyzePreview(fileIds: number[]): { files: FileAnalysisPreviewItem[]; skipped: number; isLocal: boolean; endpointScope: 'loopback' | 'lan' | 'cloud'; baseUrl: string; model: string } {
    const { inputs, skipped } = this.fileAnalysisInputs(fileIds);
    const files: FileAnalysisPreviewItem[] = inputs.map((f) => {
      const ctx = buildFileContext(f, { includeImages: true, allowDiskRead: f.allowDiskRead });
      return {
        id: f.id,
        name: f.name,
        kind: f.kind,
        rootId: f.rootId,
        rootLabel: f.rootLabel,
        rootMode: f.rootMode,
        hasText: ctx.text.length > 0,
        hasImage: !!ctx.imageDataUrl,
      };
    });
    const c = this.aiConfig();
    const endpointScope = classifyAiEndpoint(c.baseUrl);
    return { files, skipped, isLocal: endpointScope === 'loopback', endpointScope, baseUrl: c.baseUrl, model: c.model };
  }

  async aiAnalyzeFiles(fileIds: number[], opts: { includeImages?: boolean } = {}): Promise<FileAnalysisBatchResult> {
    const send = this.aiChat();
    const { inputs } = this.fileAnalysisInputs(fileIds);
    if (!inputs.length) throw new Error('没有可分析的在线文件');
    const c = this.aiConfig();
    return runFileAnalysisBatch(inputs, this.store.getConfig().categories, send, {
      includeImages: opts.includeImages,
      local: isLoopback(c.baseUrl),
      onProgress: (done, total, currentName) => this.emit({ type: 'file-ai-progress', done, total, currentName }),
    });
  }

  aiApplyFileAnalyses(items: ApplyFileAnalysisItem[]): { applied: number; queued: number; rootIds: number[] } {
    const res = applyFileAnalyses(this.store, items ?? []);
    if (res.applied > 0 || res.queued > 0) {
      this.emit({ type: 'index-changed', added: 0 });
      this.hooks.trayRefresh?.();
    }
    return res;
  }

  // ------------------------------------------------------------------ knowledge base delegation
  kbList(filter: kb.KbFilter = {}) { return this.knowledgeCtrl.kbList(filter); }
  kbGet(id: number) { return this.knowledgeCtrl.kbGet(id); }
  kbSave(input: kb.KbEntryInput) { return this.knowledgeCtrl.kbSave(input); }
  kbDelete(id: number) { return this.knowledgeCtrl.kbDelete(id); }
  kbConfirm(id: number) { return this.knowledgeCtrl.kbConfirm(id); }
  kbUseLatest(sourceId: number) { return this.knowledgeCtrl.kbUseLatest(sourceId); }
  kbForFile(fileId: number) { return this.knowledgeCtrl.kbForFile(fileId); }
  kbAddType(name: string) { return this.knowledgeCtrl.kbAddType(name); }
  kbRemoveType(name: string) { return this.knowledgeCtrl.kbRemoveType(name); }
  kbDraftConfirm(id: number) { return this.knowledgeCtrl.kbDraftConfirm(id); }
  kbSourceDiff(entryId: number) { return this.knowledgeCtrl.kbSourceDiff(entryId); }
  kbAiReconcile(entryId: number) { return this.knowledgeCtrl.kbAiReconcile(entryId); }
  kbAsk(question: string, opts?: { excludePersonal?: boolean }) { return this.knowledgeCtrl.kbAsk(question, opts); }
  kbAiAnswer(question: string, opts?: { excludePersonal?: boolean }) { return this.knowledgeCtrl.kbAiAnswer(question, opts); }
  kbDraftScope(scope: DraftScope) { return this.knowledgeCtrl.kbDraftScope(scope); }
  kbAiDraft(scope: DraftScope) { return this.knowledgeCtrl.kbAiDraft(scope); }
  kbExportPreview(opts: HandbookOptions = {}) { return this.knowledgeCtrl.kbExportPreview(opts); }
  kbExport(format: 'docx' | 'md', opts: HandbookOptions = {}, target?: string) { return this.knowledgeCtrl.kbExport(format, opts, target); }

  // ================================================================== v0.5 (PRD v5 Batch 1)
  // ------------------------------------------------------------------ desktop entry & daily summary
  dailySummary(): DailySummary {
    return buildDailySummary(this.store, { backupsDir: this.paths.backups, userDataDir: this.paths.userData });
  }

  /** Index a single file into the inbox without moving, copying, or renaming the original file. */
  async inboxFromPath(filePath: string) {
    const raw = String(filePath ?? '').trim();
    if (!raw) throw new Error('文件路径不能为空');
    const abs = path.resolve(raw);
    if (!fs.existsSync(abs)) throw new Error(`找不到要收进 Vektor 的文件：${abs}`);
    const st = fs.statSync(abs);
    if (!st.isFile()) throw new Error('请选择文件（如需关联整个文件夹请点「添加文件夹」）');

    const existing =
      this.store.getFileByPath(abs) ??
      (process.platform === 'win32'
        ? (() => {
            const row = this.store.get<{ id: number }>('SELECT id FROM files WHERE lower(path) = lower(?)', [abs]);
            return row ? this.store.getFile(Number(row.id)) : undefined;
          })()
        : undefined);
    if (existing) {
      if (existing.status !== 'inbox') {
        this.store.sendToInbox(existing.id, existing.inboxReason || '右键收进 Vektor');
        this.store.save();
        this.emit({ type: 'index-changed', added: 0 });
      }
      this.hooks.trayRefresh?.();
      return { file: this.store.getFile(existing.id)!, added: false };
    }

    const extDir = externalInboxDir(this.paths.userData);
    const roots = this.store.listRoots();
    const inside = roots.find((r) => !sameFsPath(r.path, extDir) && isInside(r.path, abs));
    if (inside) {
      const res = await scanRoot(this.store, inside, { paths: [abs] });
      this.afterScan(res.newIds, res.updatedIds);
      const addedRow = this.store.getFileByPath(abs) ?? (res.newIds[0] ? this.store.getFile(res.newIds[0]) : undefined);
      if (addedRow && addedRow.status !== 'inbox') {
        this.store.sendToInbox(addedRow.id, '右键收进 Vektor');
      }
      this.store.save();
      this.emit({ ...res, type: 'index-changed' });
      this.hooks.trayRefresh?.();
      if (!addedRow) throw new Error(`无法收录文件：${abs}`);
      return { file: this.store.getFile(addedRow.id)!, added: res.added > 0 };
    }

    // Outside all registered roots: record under a dedicated readonly holder root without moving the file.
    fs.mkdirSync(extDir, { recursive: true });
    let extRoot = roots.find((r) => sameFsPath(r.path, extDir));
    if (!extRoot) {
      extRoot = this.store.addRoot(extDir, 'readonly', '桌面与右键收进', 'off');
    }
    const size = st.size;
    const mtime = Math.round(st.mtimeMs);
    let hash: string | null = null;
    try {
      hash = await partialHash(abs, size);
    } catch {
      /* unreadable now */
    }
    const name = path.basename(abs);
    const kind = kindOf(name);
    const cls = classify(abs, this.store.getConfig().categoryRules);
    let dims: { width: number; height: number } | null = null;
    if (kind === 'image') dims = await imageSize(abs);
    const now = Date.now();
    this.store.run(
      `INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, hash_partial, width, height, suggested_category, status, inbox_reason, original_name, added_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'inbox', '右键收进 Vektor', ?, ?)`,
      [extRoot.id, abs, name, name, extOf(name), kind, size, mtime, hash, dims?.width ?? null, dims?.height ?? null, cls.category, name, now],
    );
    const id = this.store.lastId();
    const sugg = extractFieldSuggestions(abs, this.store.listFields());
    if (sugg.length) this.store.setSuggestions(id, sugg);
    this.afterScan([id], []);
    if (this.store.getFile(id)?.status !== 'inbox') {
      this.store.sendToInbox(id, '右键收进 Vektor');
    }
    this.store.save();
    this.emit({ type: 'index-changed', added: 1 });
    this.hooks.trayRefresh?.();
    return { file: this.store.getFile(id)!, added: true };
  }

  setPrivacyMode(enabled: boolean): boolean {
    this.privacyMode = Boolean(enabled);
    this.events.emit('privacy.toggled', { enabled: this.privacyMode });
    return this.privacyMode;
  }

  quickSearch(q: string) {
    const keyword = String(q ?? '').trim();
    const excludePersonal = this.privacyMode;
    if (!keyword) {
      return {
        files: this.store.query({ sort: 'added_desc', limit: 6 }),
        kb: kb.listEntries(this.store, { status: 'active', excludePersonal }).slice(0, 4),
      };
    }
    return {
      files: this.store.query({ q: keyword, limit: 10 }),
      kb: kb.listEntries(this.store, { q: keyword, status: 'active', excludePersonal }).slice(0, 6),
    };
  }
  quickSearchShow() {
    this.hooks.quickSearchShow?.();
  }
  quickSearchHide() {
    this.hooks.quickSearchHide?.();
  }
  quickSearchToggle() {
    this.hooks.quickSearchToggle?.();
  }
  quickSearchStatus() {
    const cfg = this.store.getConfig();
    return this.hooks.quickSearchStatus?.() ?? {
      enabled: cfg.quickSearchEnabled !== false,
      shortcut: cfg.quickSearchShortcut || 'Alt+Space',
      registered: false,
      error: null,
    };
  }
  quickSearchOpenKb(entryId: number) {
    this.hooks.quickSearchOpenKb?.(entryId);
  }
  quickSearchOpenFileInApp(fileId: number, fileName?: string) {
    this.hooks.quickSearchOpenFileInApp?.(fileId, fileName);
  }
  shellMenuStatus(): ShellMenuStatus {
    return this.hooks.shellMenuStatus?.() ?? { supported: process.platform === 'win32', enabled: false, command: '' };
  }
  setShellMenuEnabled(enabled: boolean): ShellMenuStatus {
    return this.hooks.setShellMenuEnabled?.(enabled) ?? {
      supported: process.platform === 'win32',
      enabled: false,
      command: '',
      error: '未接入资源管理器右键菜单服务',
    };
  }
  loginItemStatus(): LoginItemStatus {
    return this.hooks.loginItemStatus?.() ?? {
      supported: process.platform === 'win32' || process.platform === 'darwin',
      enabled: false,
    };
  }
  setLoginItemEnabled(enabled: boolean): LoginItemStatus {
    return this.hooks.setLoginItemEnabled?.(enabled) ?? {
      supported: process.platform === 'win32' || process.platform === 'darwin',
      enabled: false,
      error: '未接入开机自启服务',
    };
  }

  // ------------------------------------------------------------------ worklog & onboarding
  worklog(opts: WorkLogOptions = {}) {
    return buildWorkLog(this.store, opts);
  }
  worklogReport(opts: WorkLogOptions = {}) {
    return buildWeeklyReportMarkdown(buildWorkLog(this.store, opts));
  }
  async exportWorklogReport(opts: WorkLogOptions = {}, target?: string) {
    const res = buildWorkLog(this.store, opts);
    const md = buildWeeklyReportMarkdown(res);
    let file = allowAutomatedTarget() ? target : undefined;
    if (!file) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const prefix = res.range === 'today' ? '今日做了什么' : res.range === 'month' ? '本月做了什么' : '本周做了什么';
      const r = await dialog.showSaveDialog(win, {
        title: '导出工作日志',
        defaultPath: `${prefix}-${stamp().slice(0, 8)}.md`,
        filters: [{ name: 'Markdown 文档', extensions: ['md'] }],
      });
      if (r.canceled || !r.filePath) return null;
      file = r.filePath;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, md, 'utf8');
    return { file, count: res.totalFiles };
  }
  async copyText(text: string) {
    const val = String(text ?? '');
    for (let i = 0; i < 4; i++) {
      await clipboard.writeText(val);
      if ((await clipboard.readText()) === val) break;
      await new Promise((r) => setTimeout(r, 30));
    }
    return true;
  }

  onboardingTemplates() {
    return ONBOARDING_TEMPLATES;
  }
  onboardingQuickFolders() {
    return getQuickFolders((k) => app.getPath(k), this.store.listRoots());
  }
  onboardingPreview(folders: string[], templateId: string): Promise<OnboardingSummary> {
    return previewOnboarding(folders, templateId, this.store.listRoots());
  }
  async onboardingApply(folders: string[], templateId: string, contentMode: ContentMode = 'off'): Promise<OnboardingResult> {
    const res = await applyOnboarding(this.store, folders, templateId, contentMode);
    for (const r of res.addedRoots) await this.watchRoot(r.id);
    this.emit({ type: 'roots-changed' });
    this.kickContent();
    this.hooks.trayRefresh?.();
    return res;
  }

  // ------------------------------------------------------------------ projects (board/canvas + notes)
  listProjects(archived = false) { return this.projectsCtrl.listProjects(archived); }
  allProjects() { return this.projectsCtrl.allProjects(); }
  getProject(id: number) { return this.projectsCtrl.getProject(id); }
  decisionAgenda(){
    return decisionAgenda(this.store,id=>this.getBoard(id),undefined,()=>this.tradeList());
  }
  recheckOrder(projectId:number,id:string,expected:string,confirm?:string){
    const store=this.store;
    return recheckOrderCard(store,projectId,id,expected,fileId=>{
      if(store!==this.store)throw Error('工作资料已切换，请重新打开');
      return this.getFileText(fileId).text;
    },()=>store===this.store,confirm);
  }
  async recordOrderChoice(projectId:number,id:string,expected:string,choice:import('../core/order-decision').OrderChoice){
    const store=this.store;
    if(choice?.kind==='采用'){
      const current=projects.getBoard(store,projectId).items.find(i=>i.id===id)?.meta?.orderDecision;
      if(!current)throw Error('卡片已移除，请重新打开');
      await verifyLinkedOrder(store,current,id=>this.getFileText(id).text);
      if(store!==this.store)throw Error('工作资料已切换，请重新打开');
    }
    return persistOrderChoice(store,projectId,id,expected,choice);
  }
  saveComparison(request:CompareRequest){
    return saveComparison(this.store,this.getBoard(request.projectId),request);
  }
  previewOrderCard(input:OrderPost){return previewOrderCard(this.store,input)}
  postOrderCard(input:OrderPost,token:string){return postOrderCard(this.store,input,token)}
  createProject(name: string, description = '', fileIds: number[] = []) { return this.projectsCtrl.createProject(name, description, fileIds); }
  updateProject(id: number, patch: projects.ProjectPatch) { return this.projectsCtrl.updateProject(id, patch); }
  archiveProject(id: number, archived: boolean) { return this.projectsCtrl.archiveProject(id, archived); }
  deleteProject(id: number) { return this.projectsCtrl.deleteProject(id); }
  getBoard(id: number) {
    const b = projects.getBoard(this.store, id);
    const roots = new Map(this.store.listRoots().map((r) => [r.id, r]));
    const state: Record<number, 'ok' | 'offline' | 'missing'> = {};
    const comparisonFiles:Record<number,string>={};
    const textInfo: Record<number, ReturnType<typeof fileTextInfo>> = {};
    const indexed = b.boardSkin === 'standard' ? this.content?.textRevisions(b.files.filter(f => f.textStatus === 'ok').map(f => f.id)) : undefined;
    for (const f of b.files) {
      const r = roots.get(f.rootId);
      // Still let users open a replaced file to inspect it. Decisions must
      // treat it as unavailable until indexing catches up.
      let stat:fs.Stats|undefined;
      if(r?.online)try{stat=fs.statSync(f.path)}catch{/* moved or removed */}
      state[f.id] = !r?.online ? 'offline' : stat ? 'ok' : 'missing';
      comparisonFiles[f.id]=stat&&(!stat.isFile()||stat.size!==f.size||Math.round(stat.mtimeMs)!==f.mtime)
        ?'changed':state[f.id];
      if (b.boardSkin === 'standard') textInfo[f.id] = fileTextInfo(f.ext,f.textStatus,r?.contentMode ?? 'off',
        !!indexed?.has(f.id),state[f.id],this.contentPaused);
      if (indexed?.has(f.id)) textInfo[f.id].revision = indexed.get(f.id);
    }
    const evidence: Record<number, projects.BoardEvidence> = {};
    if (b.boardSkin === 'clue') {
      for (const f of b.files) {
        if (f.textStatus !== 'ok') continue;
        const text = this.content?.get(f.id)?.text;
        const quote = text && projects.boardEvidence(text);
        if (quote) evidence[f.id] = quote;
      }
    }
    return { ...b, fileState: state, comparisonFiles, textInfo, evidence, orderIssues:linkedIssues(this.store,b.items),knowledgeWarnings: knowledgeWarnings(this.store, b.items) };
  }
  saveBoard(id: number, board: Parameters<typeof projects.saveBoard>[2]) { return this.projectsCtrl.saveBoard(id, board); }
  decisionGet(id: number) { return this.projectsCtrl.decisionGet(id); }
  decisionChange(id: number, action: DecisionAction) { return this.projectsCtrl.decisionChange(id, action); }
  decisionSimilar(id: number) { return this.projectsCtrl.decisionSimilar(id); }
  decisionReviewSummary(id: number) { return this.projectsCtrl.decisionReviewSummary(id); }
  decisionReviewExport(id: number, target?: string) { return this.projectsCtrl.decisionReviewExport(id, target); }
  decisionReviewImport(id: number, testPaths?: string[]) { return this.projectsCtrl.decisionReviewImport(id, testPaths); }
  decisionReopen(id: number) { return this.projectsCtrl.decisionReopen(id); }
  decisionExport(id: number, target?: string) { return this.projectsCtrl.decisionExport(id, target); }
  saveViewport(id: number, vp: Parameters<typeof projects.saveViewport>[2]) { return this.projectsCtrl.saveViewport(id, vp); }
  addToProject(projectId: number, fileIds: number[], at?: { x: number; y: number }) { return this.projectsCtrl.addToProject(projectId, fileIds, at); }
  // ---- file mind maps
  mindmapList() { return this.mindmapOpsCtrl.mindmapList(); }
  mindmapGet(id: number) { return this.mindmapOpsCtrl.mindmapGet(id); }
  mindmapCreate(name: string, description = '', fileIds: number[] = []) { return this.mindmapOpsCtrl.mindmapCreate(name, description, fileIds); }
  mindmapSave(id: number, patch: { name?: string; description?: string; data?: mindmap.MindmapData }) { return this.mindmapOpsCtrl.mindmapSave(id, patch); }
  mindmapDelete(id: number) { return this.mindmapOpsCtrl.mindmapDelete(id); }
  mindmapAddFiles(id: number, fileIds: number[], parentNodeId?: string) { return this.mindmapOpsCtrl.mindmapAddFiles(id, fileIds, parentNodeId); }
  mindmapDetectRelations(fileIds: number[], opts: { excludePersonal?: boolean } = {}) { return this.mindmapOpsCtrl.mindmapDetectRelations(fileIds, opts); }
  mindmapGenerate(opts: mindmap.MindmapGenerateOptions) { return this.mindmapOpsCtrl.mindmapGenerate(opts); }
  mindmapSearch(q: string, limit = 16) { return this.mindmapOpsCtrl.mindmapSearch(q, limit); }
  mindmapExportMd(id: number, opts: { excludePersonal?: boolean; targetPath?: string } = {}) { return this.mindmapOpsCtrl.mindmapExportMd(id, opts); }
  mindmapExportSvg(id: number, svgContent: string, targetPath?: string) { return this.mindmapOpsCtrl.mindmapExportSvg(id, svgContent, targetPath); }
  mindmapsForFile(fileId: number) { return this.mindmapOpsCtrl.mindmapsForFile(fileId); }
  mindmapPlanOrganize(id: number) { return this.mindmapOpsCtrl.mindmapPlanOrganize(id); }
  mindmapExecuteOrganize(id: number, planId?: string, excludedFileIds: number[] = []) { return this.mindmapOpsCtrl.mindmapExecuteOrganize(id, planId, excludedFileIds); }
  projectsForFile(fileId: number) { return this.projectsCtrl.projectsForFile(fileId); }
  getProjectNote(id: number) { return this.projectsCtrl.getProjectNote(id); }
  saveProjectNote(id: number, body: string) { return this.projectsCtrl.saveProjectNote(id, body); }
  noteFiles(id: number) { return this.projectsCtrl.noteFiles(id); }
  searchProjects(q: string) { return this.projectsCtrl.searchProjects(q); }
  fileIdsByPaths(paths: string[], clueProjectId?: number, expandFolders = false) {
    const ids: number[] = [];
    const missing: string[] = [];
    const folders: string[] = [];
    const project = clueProjectId === undefined ? undefined : projects.getProject(this.store, clueProjectId);
    const allowDir = expandFolders || project?.boardSkin === 'clue';
    const roots = allowDir ? this.store.listRoots() : [];
    const indexed = allowDir && roots.length ? this.store.query({ allVersions: true, content: false }) : [];
    for (const p of paths.slice(0, 500)) {
      const abs = path.resolve(p);
      if (roots.some((root) => isInside(root.path, abs)) && fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory()) {
        folders.push(abs);
        ids.push(...indexed.filter((f) => isInside(abs, f.path)).map((f) => f.id));
        continue;
      }
      const r = this.store.get<{ id: number }>('SELECT id FROM files WHERE path = ? OR lower(path) = lower(?)', [abs, abs]);
      if (r) ids.push(Number(r.id));
      else missing.push(p);
    }
    if (project && folders.length) {
      projects.updateClueSettings(this.store, project.id, { folders: [...project.clueSettings.folders, ...folders] });
      this.store.save();
    }
    return { ids: [...new Set(ids)], missing };
  }

  clueFolderPending(id: number): number[] {
    const p = projects.getProject(this.store, id);
    if (!p || p.boardSkin !== 'clue' || !p.clueSettings.folders.length) return [];
    const current = new Set(this.store.all<{ file_id: number }>('SELECT DISTINCT file_id FROM project_items WHERE project_id = ? AND type = ?', [id, 'file']).map((row) => Number(row.file_id)));
    return this.store.query({ allVersions: true, content: false })
      .filter((f) => !current.has(f.id) && p.clueSettings.folders.some((folder) => isInside(folder, f.path))).map((f) => f.id);
  }
  previewProjectShare(id: number, acceptedOnly = false, showBudget = false) { return this.projectsCtrl.previewProjectShare(id, acceptedOnly, showBudget); }
  previewShareDiagram(id: number, choice: ShareChoice) { return this.projectsCtrl.previewShareDiagram(id, choice); }
  discardShareDiagram(token: string) { return this.projectsCtrl.discardShareDiagram(token); }
  saveProjectShare(id: number, choice: ShareChoice) { return this.projectsCtrl.saveProjectShare(id, choice); }
  exportProject(id: number, opts: { thumbnails?: boolean; snapshot?: string | null } = {}, target?: string) { return this.projectsCtrl.exportProject(id, opts, target); }

  // ------------------------------------------------------------------ 画布 ↔ 知识库 delegation
  kbFromCards(projectId: number, itemIds: string[]) { return this.knowledgeCtrl.kbFromCards(projectId, itemIds); }
  kbFromMindmapBranch(mindmapId: number, nodeId: string) { return this.knowledgeCtrl.kbFromMindmapBranch(mindmapId, nodeId); }
  kbFromText(text: string, fileIds: number[] = [], opts: { question?: string; quote?: string } = {}) { return this.knowledgeCtrl.kbFromText(text, fileIds, opts); }
  kbAddToProject(projectId: number, entryIds: number[], at?: { x: number; y: number }) { return this.knowledgeCtrl.kbAddToProject(projectId, entryIds, at); }
  projectsForEntry(entryId: number) { return this.knowledgeCtrl.projectsForEntry(entryId); }
  kbQuick(q: string, limit = 8) { return this.knowledgeCtrl.kbQuick(q, limit); }

  // ------------------------------------------------------------------ 看板 AI（收割 / 关联 / 综合 / 发现 / 升格）
  async boardHarvestAnalyze(projectId: number, scope: boardai.HarvestScope) {
    const send = this.aiChat(projectId);
    return boardai.harvestBoardKnowledge(this.store, this.content, projectId, scope, send);
  }
  boardHarvestApply(projectId: number, items: boardai.HarvestApplyItem[]) {
    projects.assertBoardWritable(this.store, projectId);
    const res = boardai.applyBoardHarvest(this.store, projectId, items ?? []);
    this.store.save();
    return res;
  }
  #reviewTarget(id:number,key:string,ref:string) {
    const board = projects.getBoard(this.store,id);
    const reports = board.items.flatMap(it=>{
      const report = it.meta?.latticeSnapshot && readReviewSnapshot(it.meta.latticeSnapshot);
      return report && report.key===key ? [report] : [];
    });
    const report = reports[0];
    if (reports.length!==1 || board.boardSkin!=='standard') return null;
    const sources = report.sources.filter(s=>s.id===ref);
    const source = sources[0];
    const fid = source?.fileVersion?.id;
    if (!fid || sources.length!==1 ||
      !board.items.some(i=>i.id===source.card && i.type==='file' && i.fileId===fid)) return null;
    const file = board.files.find(f=>f.id===fid);
    if (!file) return null;
    const root = this.store.getRoot(file.rootId);
    if (!root || !isInside(root.path,file.path)) return null;
    return {board,report,source,fid,file,root};
  }

  #reviewStat(rootPath:string, filePath:string) {
    try {
      const st = fs.lstatSync(filePath);
      if (!st.isFile() || !isInside(fs.realpathSync(rootPath),fs.realpathSync(filePath))) return null;
      return {size:st.size,mtime:Math.round(st.mtimeMs)};
    } catch { return null; }
  }

  async latticeFileRecovery(id:number,key:string,ref:string,revision:number,action?:string) {
    const target = this.#reviewTarget(id,key,ref);
    if (!target) return {message:'来源已变化，请重新打开项目。'};
    const {fid,file,root} = target;
    const stat = this.#reviewStat(root.path,file.path);
    if (!stat) return {message:root.online ? '找不到可用原件，请检查文件位置和读取权限。' : '文件夹离线，请连接原文件夹。'};
    if (!root.online) return {message:'文件夹已连接，请在文件夹设置中重新扫描以恢复索引。'};
    if (!this.content || !contentJobKind(file.ext,root.contentMode)) return {message:'请检查文件夹的正文索引设置和文件格式。'};
    const latest = file.textStatus==='ok' ? this.content.textRevisions([fid]).get(fid) ?? 0 : 0;
    const changed = file.size!==stat.size || file.mtime!==stat.mtime;
    if (revision!==latest || (!changed && latest)) {
      if (action==='refresh') this.emit({type:'file-text-updated',fileId:fid});
      return {message:'请刷新当前版本并重新确认比对。',action:'refresh'};
    }
    const project = projects.getProject(this.store,id);
    if (project?.status!=='active' || project.decisionClosedAt!==undefined) return {message:'只读项目不能更新索引。'};
    if (this.contentPaused) return {message:'索引已暂停，请先恢复索引。'};
    if (this.scanning.has(root.id) || this.busyRoots.has(root.id) || this.contentRunning.has(fid) || file.textStatus===null)
      return {message:'正在扫描或等待正文提取，完成后请重新确认。'};
    if (!changed && !this.boardFileTextState(id,fid)?.info.canRetry) return {message:'当前文件暂时无法提取，请检查格式或大小。'};
    if (action!==(changed ? 'update' : 'retry')) return changed ?
      {message:'原件与索引版本不一致。只更新这份文件的索引，并按现有规则处理。',action:'update'} :
      {message:'缺少可用正文，重试只处理这份文件。',action:'retry'};
    if (changed) {
      const store = this.store;
      const hash = await partialHash(file.path,stat.size);
      if (store!==this.store) return {message:'工作区已切换，请重新打开项目。'};
      const again = this.#reviewTarget(id,key,ref);
      const now = this.#reviewStat(root.path,file.path);
      if (projects.getProject(store,id)?.status!=='active' || !again || again.fid!==fid || again.file.path!==file.path ||
        again.root.id!==root.id || again.root.path!==root.path || again.file.mtime!==file.mtime || again.file.size!==file.size || again.file.textStatus!==file.textStatus ||
        (file.textStatus==='ok' && (this.content?.textRevisions([fid]).get(fid) ?? 0)!==revision) ||
        !again.root.online || again.root.contentMode!==root.contentMode || this.contentPaused ||
        this.scanning.has(root.id) || this.busyRoots.has(root.id) || this.contentRunning.has(fid) ||
        !now || now.size!==stat.size || now.mtime!==stat.mtime)
        return {message:'文件状态再次变化，请重新检查。'};
      projects.assertBoardWritable(store,id);
      invalidateChangedFile(store,fid,stat,hash);
      store.save();
      this.emit({type:'index-changed',updated:1});
      this.afterScan([], [fid]);
    } else if (!this.retryBoardText(id,fid)) return {message:'提取状态已变化，请重新检查。'};
    this.emit({type:'file-text-updated',fileId:fid});
    return {message:'已提交正文提取，完成后请重新确认。'};
  }

  #reviewFile(id:number, key:string, ref:string, revision:number) {
    const target = this.#reviewTarget(id,key,ref);
    if (!target || !Number.isSafeInteger(revision) || revision<=0) return null;
    const {board,report,source,fid,file,root} = target;
    if (file.textStatus!=='ok' || !root.online || root.contentMode==='off') return null;
    const st = this.#reviewStat(root.path,file.path);
    if (!st || st.size!==file.size || st.mtime!==file.mtime) return null;
    const body = this.content?.get(fid);
    if (!body?.text.trim() || body.updatedAt!==revision) return null;
    const group = sourceImpacts(report,board,[],{[fid]:{revision}},{[fid]:'ok'}).find(g=>g.ref===ref);
    if (!group?.fileReview) return null;
    const indexed = body.text.trim().replace(/\r\n/g,'\n').replace(/\n{3,}/g,'\n\n');
    return {group,source,indexed};
  }

  attendanceMonth(id: number | null, month: string, write?: SavedMonth, opts?: AttendanceLoadOptions) { return this.tradeCtrl.attendanceMonth(id, month, write, opts); }
  attendanceCarryFixedPay(id: number | null, month: string) { return this.tradeCtrl.attendanceCarryFixedPay(id, month); }
  payrollSaveCsv(id: number | null, month: string, data?: Month) { return this.tradeCtrl.payrollSaveCsv(id, month, data); }
  chooseOfficeSheet() { return this.tradeCtrl.chooseOfficeSheet(); }
  listOfficeSheets(projectId: number | null) { return this.tradeCtrl.listOfficeSheets(projectId); }
  officeSheets(id: number | null, fileId: number) { return this.tradeCtrl.officeSheets(id, fileId); }

  projectTemplates(id: number, change?: import('../core/document-templates').TemplateChange) { return this.projectsCtrl.projectTemplates(id, change); }
  lineRules(id: number, write?: import('../core/line-rules').RuleUpdate) { return this.projectsCtrl.lineRules(id, write); }
  ledgerSettings(id: number, write?: import('../core/ledger-settings').LedgerSettings) { return this.projectsCtrl.ledgerSettings(id, write); }
  projectReviewFocus(id: number, write?: import('../core/schedule-priority').ReviewFocus) { return this.projectsCtrl.projectReviewFocus(id, write); }

  projectScheduleDecision(id:number,scope:DecisionScope,write?:DecisionWrite) {
    return scheduleDecision(this.store,id,scope,({id:fid,card,revision})=>{
      const member=this.store.get("SELECT 1 FROM project_items WHERE project_id=? AND id=? AND type='file' AND file_id=?",[id,card,fid]);
      const file=member && this.store.getFile(fid);
      if (!file || file.textStatus!=='ok') return false;
      const root=this.store.getRoot(file.rootId);
      if (!root?.online || root.contentMode==='off') return false;
      const stat=this.#reviewStat(root.path,file.path);
      return !!stat && stat.size===file.size && stat.mtime===file.mtime &&
        this.content?.textRevisions([fid]).get(fid)===revision;
    },write);
  }

  projectDeadlineLimit(id: number, scope: string, write?: { limit: string | null }) { return this.projectsCtrl.projectDeadlineLimit(id, scope, write); }
  projectBudgetLimit(id: number, scope: string, write?: { limit: string | null }) { return this.projectsCtrl.projectBudgetLimit(id, scope, write); }

  latticeFileCheck(id:number, key:string, ref:string, revision:number) {
    const review = this.#reviewFile(id,key,ref,revision);
    if (!review) return null;
    const {group,source,indexed} = review;
    return group.rows.map(row=>row.evidence.map(({quote})=>fileQuoteStatus(source.text,indexed,quote)));
  }

  latticeFileValues(id:number,key:string,ref:string,revision:number) {
    const review = this.#reviewFile(id,key,ref,revision);
    if (!review?.group.fileReview?.canCompareValues) return null;
    const {group,source,indexed} = review;
    const changes = fileChanges(source,indexed);
    return group.rows.map(row=>row.evidence.map(({quote})=>changes?.value(quote) ?? null));
  }

  latticeFileDates(id:number,key:string,ref:string,revision:number) {
    const review = this.#reviewFile(id,key,ref,revision);
    if (!review?.group.fileReview?.canCompareDates) return null;
    const {group,source,indexed} = review;
    const changes = fileChanges(source,indexed);
    return group.rows.map(row=>row.evidence.map(({quote})=>changes?.date(quote) ?? null));
  }

  latticePreview(id: number, input: GridSelection) {
    return previewLattice(this.store, this.content, id, input, this.aiConfig());
  }
  async latticeRun(id: number, run: GridRun, runId: string) {
    projects.assertBoardWritable(this.store, id);
    if (!runId || this.aiRuns.has(runId)) throw Error('请重新发起分析');
    const ctrl = new AbortController();
    const store = this.store;
    this.aiRuns.set(runId, ctrl);
    try {
      const current = () => {
        ctrl.signal.throwIfAborted();
        if (this.store !== store) throw Error('工作区已切换');
        this.requireCluePermission(id);
        return this.aiConfig();
      };
      return await runLattice(store, this.content, id, run, current(), this.aiChat(id, ctrl.signal), current);
    } finally {
      if (this.aiRuns.get(runId) === ctrl) this.aiRuns.delete(runId);
    }
  }
  latticeRevoke(id: number) { revokeLattice(this.store, id); }
  latticeReview(id: string, accept: boolean) { reviewLens(this.store, id, accept, this.content); }

  async boardAnalyzeRelation(projectId: number, fromId: string, toId: string, opts: boardai.AnalyzeRelationOpts = {}) {
    const send = this.aiChat(projectId);
    const res = await boardai.analyzePairRelation(this.store, this.content, projectId, fromId, toId, opts, send, (file) => this.cachedClueText(file));
    if (!res.locked) this.store.save();
    return res;
  }
  async boardAnalyzeSynthesis(projectId: number, sourceItemIds: string[], opts: boardai.AnalyzeSynthesisOpts = {}) {
    const send = this.aiChat(projectId);
    const res = await boardai.analyzeMultiSynthesis(this.store, this.content, projectId, sourceItemIds ?? [], opts, send);
    if (!res.locked) this.store.save();
    return res;
  }
  async boardDiscoverConnections(projectId: number) {
    const send = this.aiChat(projectId);
    return boardai.discoverBoardConnections(this.store, this.content, projectId, send);
  }
  boardPromoteCardPrefill(projectId: number, cardId: string) {
    return boardai.promoteDerivedCardToKb(this.store, this.content, projectId, cardId);
  }
  boardUpdateItemMeta(projectId: number, itemId: string, patch: Partial<projects.BoardItemMeta>) {
    const updated = projects.updateBoardItemMeta(this.store, projectId, itemId, patch ?? {});
    this.store.save();
    return updated;
  }

  // ------------------------------------------------------------------ 问 AI (project ask / summary)
  private aiGather(req: AiRequest) {
    let ids = [...new Set(req.fileIds ?? [])];
    let project: { name: string; note: string; canvas: string } | undefined;
    if (req.projectId) {
      const p = projects.getProject(this.store, req.projectId);
      if (!p) throw new Error('项目不存在');
      const b = projects.getBoard(this.store, req.projectId);
      const note = projects.getNote(this.store, req.projectId).body;
      ids = [...new Set([...b.files.map((f) => f.id), ...projects.noteFiles(this.store, req.projectId).map((f) => f.id), ...ids])];
      project = { name: p.name, note: notePlainText(note).slice(0, 4000), canvas: b.items.filter((i) => i.type === 'note' || i.type === 'text').map((i) => i.text).join('\n').slice(0, 3000) };
    }
    const files = ids.length ? this.store.query({ ids, allVersions: true, content: false }) : [];
    const vaultPath = this.vault.file ?? this.store.getConfig().vaultPath ?? '';
    const values = this.store.fieldValuesByName(files.map((f) => f.id));
    const include: AiFile[] = [];
    const excluded: { id: number; name: string; reason: string }[] = [];
    for (const f of files) {
      if (/^(kdbx|kdb)$/i.test(f.ext) || (vaultPath && path.resolve(vaultPath).toLowerCase() === path.resolve(f.path).toLowerCase())) {
        excluded.push({ id: f.id, name: f.name, reason: '密码保险箱文件，永远不发' });
      } else if (include.length >= AI_MAX_FILES) {
        excluded.push({ id: f.id, name: f.name, reason: `一次最多发 ${AI_MAX_FILES} 个文件` });
      } else {
        include.push({ id: f.id, name: f.name, category: f.category, fields: values.get(f.id) ?? {}, tags: f.tags, text: this.content?.get(f.id)?.text ?? '' });
      }
    }
    return { include, excluded, project };
  }
  private aiBuildMessages(req: AiRequest, g: ReturnType<Api['aiGather']>, budget: number) {
    const ctx = buildContext(g.include, budget, req.question ?? '');
    let messages: ChatMessage[];
    if (req.kind === 'summary') {
      if (!g.project) throw new Error('只能总结项目');
      messages = summaryMessages(ctx.text, g.project);
    } else if (req.kind === 'extract') {
      messages = extractMessages(ctx.text);
    } else {
      if (!req.question?.trim()) throw new Error('请先输入问题');
      messages = askMessages(ctx.text, req.question.trim().slice(0, 2000), g.project ? { name: g.project.name, note: g.project.note } : undefined);
    }
    return { messages, parts: ctx.parts };
  }
  aiPreview(req: AiRequest) {
    const c = this.aiConfig();
    const g = this.aiGather(req);
    const per = req.kind === 'extract';
    const groups = per ? g.include.map((f) => ({ ...g, include: [f] })) : [g];
    const sends = groups.map((x) => this.aiBuildMessages({ ...req, question: req.question || '（问题待输入）' }, x, c.budgetChars));
    let host = '';
    try {
      host = new URL(c.baseUrl).host;
    } catch {
      host = '';
    }
    const msgText = (m: ChatMessage) => typeof m.content === 'string' ? m.content : m.content.map((p) => p.type === 'text' ? p.text : '[图片]').join('\n');
    return {
      host,
      model: c.model,
      provider: isLoopback(c.baseUrl) ? '本地模型' : host,
      files: sends.flatMap((s) => s.parts),
      excluded: g.excluded,
      project: g.project ? { name: g.project.name, noteChars: g.project.note.length, canvasChars: g.project.canvas.length } : null,
      totalChars: sends.reduce((n, s) => n + s.messages.reduce((m, x) => m + msgText(x).length, 0), 0),
      requests: sends.length,
      sample: sends[0]?.messages.map((m) => `【${m.role === 'system' ? '说明' : '内容'}】\n${msgText(m)}`).join('\n\n') ?? '',
      consented: true,
    };
  }
  async aiRun(runId: string, req: AiRequest) {
    const c = this.aiConfig();
    if (!aiReady(c)) throw new Error('AI 未开启。请先在 设置 → AI 模型 里填写并打开');
    if (req.projectId !== undefined) this.requireCluePermission(req.projectId);
    const problem = validateAiConfig(c);
    if (problem) throw new Error(problem);
    const key = this.aiKeys().get() ?? '';
    const g = this.aiGather(req);
    if (!g.include.length && req.kind !== 'ask' && req.kind !== 'summary') {
      throw new Error(g.excluded.length ? `选中的文件都不能发给 AI：${g.excluded[0].reason}` : '没有可发送的文件');
    }
    const ctrl = new AbortController();
    this.aiRuns.get(runId)?.abort();
    this.aiRuns.set(runId, ctrl);
    const timeoutMs = isLoopback(c.baseUrl) ? 240_000 : 120_000;
    const send = (messages: ChatMessage[]) => chat({ baseUrl: c.baseUrl, model: c.model, key, messages, signal: ctrl.signal, timeoutMs });
    try {
      if (req.kind === 'extract') {
        const results: { fileId: number; name: string; added: number; items: { label: string; value: string; confidence: 'high' | 'medium' | 'low'; reason: string; quote?: string }[]; error?: string }[] = [];
        for (const f of g.include) {
          this.emit({ type: 'ai-progress', runId, fileId: f.id, name: f.name, done: results.length, total: g.include.length });
          const { messages } = this.aiBuildMessages(req, { ...g, include: [f] }, c.budgetChars);
          try {
            const reply = await send(messages);
            const { parseJsonReply } = await import('../core/ai');
            const pts = extractedPoints(parseJsonReply(reply), f.text, f.name);
            results.push({ fileId: f.id, name: f.name, added: 0, items: pts.map((p) => ({ label: p.key, value: p.value, confidence: p.confidence, reason: p.reason, quote: p.quote })) });
          } catch (e: any) {
            if (e instanceof AiError && ['cancel', 'auth', 'rate', 'network', 'timeout', 'notfound'].includes(e.code)) throw e;
            results.push({ fileId: f.id, name: f.name, added: 0, items: [], error: e?.message ?? String(e) });
          }
        }
        this.emit({ type: 'ai-done', runId });
        return { kind: req.kind, results, excluded: g.excluded, text: '' };
      }
      const { messages, parts } = this.aiBuildMessages(req, g, c.budgetChars);
      const text = await send(messages);
      this.emit({ type: 'ai-chunk', runId, text });
      const sent = new Set(parts.map((p) => p.fileId));
      const cites = [...new Set([...text.matchAll(/\[#(\d+)\]/g)].map((m) => Number(m[1])))].filter((id) => sent.has(id));
      this.emit({ type: 'ai-done', runId });
      return { kind: req.kind, text, cites, files: parts.map((p) => ({ id: p.fileId, name: p.name })), excluded: g.excluded, results: [] };
    } catch (e: any) {
      this.emit({ type: 'ai-done', runId });
      if (e instanceof AiError) throw new Error(e.message);
      const msg = String(e?.message ?? e);
      throw new Error(key ? msg.split(key).join('***') : msg);
    } finally {
      if (this.aiRuns.get(runId) === ctrl) this.aiRuns.delete(runId);
    }
  }
  aiCancel(runId: string) {
    this.aiRuns.get(runId)?.abort();
    this.aiRuns.delete(runId);
  }

  // ------------------------------------------------------------------ trade & office delegation
  tradeLink(formId: string) { return this.tradeCtrl.tradeLink(formId); }
  saleContracts(id: string) { return this.tradeCtrl.saleContracts(id); }
  saleContractGenerate(id: string) { return this.tradeCtrl.saleContractGenerate(id); }
  tradeDocGenerate(id: string, opts: TradeDocOptions) { return this.tradeCtrl.tradeDocGenerate(id, opts); }
  tradeContracts(id: string) { return this.tradeCtrl.tradeContracts(id); }
  purchaseContractGenerate(id: string) { return this.tradeCtrl.purchaseContractGenerate(id); }
  officeContracts() { return this.tradeCtrl.officeContracts(); }
  officeOpenContract(file: string) { return this.tradeCtrl.officeOpenContract(file); }
  officeRevealReport(file: string) { return this.tradeCtrl.officeRevealReport(file); }
  officeDecisionProjects() { return this.tradeCtrl.officeDecisionProjects(); }
  runOfficeSkill(input: SkillInput, withModel: boolean) { return this.tradeCtrl.runOfficeSkill(input, withModel); }
  officeTasks() { return this.tradeCtrl.officeTasks(); }
  officeTaskAdvice(ids: string[]) { return this.tradeCtrl.officeTaskAdvice(ids); }
  customerLog(input?: import("../core/trade-types").FollowUp) { return this.tradeCtrl.customerLog(input); }
  tradeList() { return this.tradeCtrl.tradeList(); }
  tradeSave(input: OrderInput, id?: string, revision?: number) { return this.tradeCtrl.tradeSave(input, id, revision); }
  tradeTransfer(id: string, input: Parameters<typeof trades.postTransfer>[2]) { return this.tradeCtrl.tradeTransfer(id, input); }
  tradeVoid(id: string, token: string, reason: string) { return this.tradeCtrl.tradeVoid(id, token, reason); }
  tradeReturn(id: string, req: string, reason: string) { return this.tradeCtrl.tradeReturn(id, req, reason); }
  tradeRequest(id: string, input: Parameters<typeof trades.createRequest>[3]) { return this.tradeCtrl.tradeRequest(id, input); }
  tradeAttach(id: string, file: string, ocrText = '') { return this.tradeCtrl.tradeAttach(id, file, ocrText); }
  tradeFileKind(id: string, fileId: string, kind: FileKind) { return this.tradeCtrl.tradeFileKind(id, fileId, kind); }
  tradeOpenFile(id: string, fileId: string) { return this.tradeCtrl.tradeOpenFile(id, fileId); }
  tradeExport(kind: TradeKind, ids: string[]) { return this.tradeCtrl.tradeExport(kind, ids); }
  tradeExtract(text: string) { return this.tradeCtrl.tradeExtract(text); }
  tradeCases() { return this.tradeCtrl.tradeCases(); }
  tradeDecisionForm(id: number) { return this.tradeCtrl.tradeDecisionForm(id); }

  // ------------------------------------------------------------------ invoice archive & batch intake delegation
  invoiceList() { return this.financeCtrl.invoiceList(); }
  intakeList(filter: { status?: intakeQueue.IntakeStatus | 'all'; q?: string } = {}) { return this.financeCtrl.intakeList(filter); }
  intakePickAndEnqueue() { return this.financeCtrl.intakePickAndEnqueue(); }
  intakeEnqueuePaths(paths: string[]) { return this.financeCtrl.intakeEnqueuePaths(paths); }
  intakeEnqueueFiles(fileIds: number[]) { return this.financeCtrl.intakeEnqueueFiles(fileIds); }
  intakeUpdate(id: number, patch: intakeQueue.IntakeQueuePatch, rematch = false) { return this.financeCtrl.intakeUpdate(id, patch, rematch); }
  intakeRematch(id?: number) { return this.financeCtrl.intakeRematch(id); }
  intakeDelete(id: number) { return this.financeCtrl.intakeDelete(id); }
  intakeClear(statuses?: intakeQueue.IntakeStatus[]) { return this.financeCtrl.intakeClear(statuses); }
  intakeCommit(id: number, opts: { forceDuplicate?: boolean; applicant?: string } = {}) { return this.financeCtrl.intakeCommit(id, opts); }
  intakeCommitBatch(opts: { ids?: number[]; minConfidence?: number; forceDuplicate?: boolean; applicant?: string } = {}) { return this.financeCtrl.intakeCommitBatch(opts); }
  intakeCommitMergedExpense(ids: number[], opts: { title?: string; applicant?: string; forceDuplicate?: boolean } = {}) { return this.financeCtrl.intakeCommitMergedExpense(ids, opts); }
  invoiceDelete(id: string) { return this.financeCtrl.invoiceDelete(id); }
  invoiceSaveCsv() { return this.financeCtrl.invoiceSaveCsv(); }
  invoiceImport(file: string, company: string, direction: invoices.InvoiceDirection, ocr = '') { return this.financeCtrl.invoiceImport(file, company, direction, ocr); }
  invoiceCorrect(id: string, fields: invoices.InvoiceFields, revision: number) { return this.financeCtrl.invoiceCorrect(id, fields, revision); }
  invoiceLocate(id: string) { return this.financeCtrl.invoiceLocate(id); }
  invoiceChooseRoot() { return this.financeCtrl.invoiceChooseRoot(); }

  // ------------------------------------------------------------------ administrative forms delegation
  formCompanies() { return this.tradeCtrl.formCompanies(); }
  formSaveCompany(input: Company) { return this.tradeCtrl.formSaveCompany(input); }
  formImportText() { return this.tradeCtrl.formImportText(); }
  formGenerate(text: string, company: Company, preset: string, useAi: boolean) { return this.tradeCtrl.formGenerate(text, company, preset, useAi); }
  formArchive(form: FormDraft, status: '草稿' | '已签字' | '手写空表' | '已导出') { return this.tradeCtrl.formArchive(form, status); }
  formSignPayment(key: string, role: Parameters<typeof signPayment>[3], name: string, image: string) { return this.tradeCtrl.formSignPayment(key, role, name, image); }
  formEntries() { return this.tradeCtrl.formEntries(); }
  formRead(key: string) { return this.tradeCtrl.formRead(key); }
  formLocate(key: string) { return this.tradeCtrl.formLocate(key); }
  formSaveCopy(key: string, format: 'xlsx' | 'docx' | 'choose' = 'xlsx') { return this.tradeCtrl.formSaveCopy(key, format); }

  // ------------------------------------------------------------------ admin registry & seal stamping delegation
  adminSummary() { return this.adminCtrl.adminSummary(); }
  adminListItems(filter: Parameters<typeof admin.listAdminItems>[1] = {}) { return this.adminCtrl.adminListItems(filter); }
  adminSaveItem(input: admin.AdminItemInput) { return this.adminCtrl.adminSaveItem(input); }
  adminDeleteItem(id: number) { return this.adminCtrl.adminDeleteItem(id); }
  adminListLogs(opts: Parameters<typeof admin.listAdminLogs>[1] = {}) { return this.adminCtrl.adminListLogs(opts); }
  adminCheckoutItem(input: admin.CheckoutInput) { return this.adminCtrl.adminCheckoutItem(input); }
  adminReturnLoan(logId: number, qty?: number, note = '', opts: { fileId?: number | null } = {}) { return this.adminCtrl.adminReturnLoan(logId, qty, note, opts); }
  adminRestockItem(itemId: number, qty: number, person = '', note = '', opts: { fileId?: number | null; supplier?: string; unitPrice?: string } = {}) { return this.adminCtrl.adminRestockItem(itemId, qty, person, note, opts); }
  adminAdjustItem(input: admin.AdjustAdminItemInput) { return this.adminCtrl.adminAdjustItem(input); }
  adminRecordSeal(input: admin.RecordSealInput) { return this.adminCtrl.adminRecordSeal(input); }
  adminBatchCheckout(input: admin.BatchCheckoutInput) { return this.adminCtrl.adminBatchCheckout(input); }
  adminBatchReturn(input: admin.BatchReturnInput) { return this.adminCtrl.adminBatchReturn(input); }
  adminExportSealLedger(opts: { itemId?: number } = {}) { return this.adminCtrl.adminExportSealLedger(opts); }
  adminExportSealLedgerCsv(opts: { itemId?: number } = {}) { return this.adminCtrl.adminExportSealLedgerCsv(opts); }
  adminExportItemsCsv() { return this.adminCtrl.adminExportItemsCsv(); }
  adminSaveCsv(kind: 'seals' | 'items' | 'phones', opts: { itemId?: number; q?: string; status?: string; platform?: string; holder?: string } = {}) { return this.adminCtrl.adminSaveCsv(kind, opts); }
  adminPickImageFile() { return this.adminCtrl.adminPickImageFile(); }
  adminPickStampFile() { return this.adminCtrl.adminPickStampFile(); }
  adminApplySeal(input: Parameters<AdminSealController['adminApplySeal']>[0]) { return this.adminCtrl.adminApplySeal(input); }
  adminSealPreflight(opts: { fileId: number; orderId?: string; counterparty?: string; contractKind?: '销售合同' | '采购合同' | '' }) { return this.adminCtrl.adminSealPreflight(opts); }
  adminVerifySealFile(input: { fileId?: number; filePath?: string }) { return this.adminCtrl.adminVerifySealFile(input); }
  adminPickAndVerifySealFile() { return this.adminCtrl.adminPickAndVerifySealFile(); }
  adminListPhones(filter: Parameters<typeof admin.listAdminPhones>[1] = {}) { return this.adminCtrl.adminListPhones(filter); }
  adminSavePhone(input: admin.AdminPhoneInput) { return this.adminCtrl.adminSavePhone(input); }
  adminDeletePhone(id: number) { return this.adminCtrl.adminDeletePhone(id); }
  adminSaveSocialAccount(input: admin.AdminSocialAccountInput) { return this.adminCtrl.adminSaveSocialAccount(input); }
  adminDeleteSocialAccount(id: number) { return this.adminCtrl.adminDeleteSocialAccount(id); }
  adminSocialSuggestions(platform?: string) { return this.adminCtrl.adminSocialSuggestions(platform); }
  adminUpdateSample(logId: number, patch: { sampleStatus?: admin.SampleStatus; followUpDate?: string; trackingNo?: string; counterparty?: string; note?: string }) { return this.adminCtrl.adminUpdateSample(logId, patch); }
  adminCounterparties(q?: string) { return this.adminCtrl.adminCounterparties(q); }
  adminListPeople() { return this.adminCtrl.adminListPeople(); }
  adminPersonHandover(person: string) { return this.adminCtrl.adminPersonHandover(person); }

  // ------------------------------------------------------------------ counterparty CRM/SRM & SOA delegation
  counterpartyList(filter: counterparties.CounterpartyFilter = {}) { return this.financeCtrl.counterpartyList(filter); }
  counterpartySave(input: counterparties.CounterpartyInput) { return this.financeCtrl.counterpartySave(input); }
  counterpartyDelete(id: number) { return this.financeCtrl.counterpartyDelete(id); }
  counterpartyMergeAlias(masterId: number, aliasName: string) { return this.financeCtrl.counterpartyMergeAlias(masterId, aliasName); }
  counterpartyBillingText(id: number, locale?: 'zh' | 'en') { return this.financeCtrl.counterpartyBillingText(id, locale); }
  counterpartySoaPreview(opts: { partyName: string; masterId?: number; fromDate?: string; toDate?: string }) { return this.financeCtrl.counterpartySoaPreview(opts); }
  counterpartyExportSoa(opts: Parameters<FinanceIntakeController['counterpartyExportSoa']>[0]) { return this.financeCtrl.counterpartyExportSoa(opts); }

  // ------------------------------------------------------------------ HR roster & lifecycle delegation
  hrList(filter: { q?: string; status?: string; department?: string } = {}) { return this.hrCtrl.hrList(filter); }
  hrSave(input: hr.HrEmployeeInput) { return this.hrCtrl.hrSave(input); }
  hrDelete(id: number) { return this.hrCtrl.hrDelete(id); }
  hrChecklists(employeeId: number, stage?: hr.HrChecklistStage) { return this.hrCtrl.hrChecklists(employeeId, stage); }
  hrToggleChecklist(itemId: number, done?: boolean) { return this.hrCtrl.hrToggleChecklist(itemId, done); }
  hrAddChecklist(input: hr.HrChecklistInput) { return this.hrCtrl.hrAddChecklist(input); }
  hrDeleteChecklist(itemId: number) { return this.hrCtrl.hrDeleteChecklist(itemId); }
  hrOffboardingPack(employeeId: number) { return this.hrCtrl.hrOffboardingPack(employeeId); }
  hrSummary() { return this.hrCtrl.hrSummary(); }
  hrSaveCsv(filter: { q?: string; status?: string; department?: string } = {}) { return this.hrCtrl.hrSaveCsv(filter); }

  // ------------------------------------------------------------------ recurring commitments delegation
  commitList(filter: commitments.CommitmentFilter = {}) { return this.hrCtrl.commitList(filter); }
  commitSave(input: commitments.CommitmentInput) { return this.hrCtrl.commitSave(input); }
  commitDelete(id: number) { return this.hrCtrl.commitDelete(id); }
  commitLogs(commitmentId?: number) { return this.hrCtrl.commitLogs(commitmentId); }
  commitComplete(input: commitments.CompleteCommitmentInput) { return this.hrCtrl.commitComplete(input); }
  commitSummary(today?: string) { return this.hrCtrl.commitSummary(today); }
  commitSaveCsv(filter: commitments.CommitmentFilter = {}) { return this.hrCtrl.commitSaveCsv(filter); }

  // ------------------------------------------------------------------ expense claims & advances delegation
  advList(filter: expenses.AdvanceFilter = {}) { return this.financeCtrl.advList(filter); }
  advSave(input: expenses.AdvanceInput) { return this.financeCtrl.advSave(input); }
  advDelete(id: number) { return this.financeCtrl.advDelete(id); }
  advSettle(id: number, amountCents: number, note?: string) { return this.financeCtrl.advSettle(id, amountCents, note); }
  expList(filter: expenses.ExpenseFilter = {}) { return this.financeCtrl.expList(filter); }
  expGet(id: number) { return this.financeCtrl.expGet(id); }
  expSave(input: expenses.ExpenseInput) { return this.financeCtrl.expSave(input); }
  expSetStatus(id: number, status: expenses.ExpenseStatus, opts?: expenses.ExpenseStatusOpts) { return this.financeCtrl.expSetStatus(id, status, opts); }
  expDelete(id: number) { return this.financeCtrl.expDelete(id); }
  expSummary(month?: string) { return this.financeCtrl.expSummary(month); }
  expSaveCsv(filter: expenses.ExpenseFilter = {}) { return this.financeCtrl.expSaveCsv(filter); }
  expCreateForm(id: number) { return this.financeCtrl.expCreateForm(id); }

  // ------------------------------------------------------------------ admin procurement delegation
  reqList(filter: procurement.RequisitionFilter = {}) { return this.financeCtrl.reqList(filter); }
  reqGet(id: number) { return this.financeCtrl.reqGet(id); }
  reqSave(input: procurement.RequisitionInput) { return this.financeCtrl.reqSave(input); }
  reqDelete(id: number) { return this.financeCtrl.reqDelete(id); }
  reqSaveQuote(input: procurement.RequisitionQuoteInput) { return this.financeCtrl.reqSaveQuote(input); }
  reqDeleteQuote(id: number) { return this.financeCtrl.reqDeleteQuote(id); }
  reqSelectQuote(reqId: number, quoteId: number) { return this.financeCtrl.reqSelectQuote(reqId, quoteId); }
  reqSetStatus(reqId: number, status: procurement.RequisitionStatus, opts?: procurement.RequisitionStatusOpts) { return this.financeCtrl.reqSetStatus(reqId, status, opts); }
  reqReceive(reqId: number, opts: procurement.ReceiveRequisitionOpts) { return this.financeCtrl.reqReceive(reqId, opts); }
  reqSummary() { return this.financeCtrl.reqSummary(); }
  reqSaveCsv(filter: procurement.RequisitionFilter = {}) { return this.financeCtrl.reqSaveCsv(filter); }
  reqCreateForm(id: number) { return this.financeCtrl.reqCreateForm(id); }
}


function rescanExternalRoot(store: Store, root: { id: number; path: string }) {
  const rows = store.all<{ id: number; path: string; size: number; mtime: number }>('SELECT id, path, size, mtime FROM files WHERE root_id = ?', [root.id]);
  const missing: number[] = [];
  let updated = 0;
  const updatedIds: number[] = [];
  for (const r of rows) {
    const fp = String(r.path);
    if (!fs.existsSync(fp)) {
      missing.push(Number(r.id));
      continue;
    }
    try {
      const st = fs.statSync(fp);
      const mtime = Math.round(st.mtimeMs);
      if (st.size !== Number(r.size) || Math.abs(mtime - Number(r.mtime)) > 1000) {
        store.run("UPDATE files SET size = ?, mtime = ?, hash_full = NULL, thumb = 'none', thumb_frames = 0, text_status = NULL WHERE id = ?", [st.size, mtime, r.id]);
        store.content?.remove([Number(r.id)]);
        updated++;
        updatedIds.push(Number(r.id));
      }
    } catch {
      /* ignore inaccessible */
    }
  }
  if (missing.length) store.deleteFileRecords(missing);
  store.updateRoot(root.id, { online: true, lastScan: Date.now() });
  const total = Number(store.get<{ n: number }>('SELECT COUNT(*) AS n FROM files WHERE root_id = ?', [root.id])?.n ?? 0);
  return { rootId: root.id, online: true, added: 0, updated, moved: 0, removed: missing.length, total, newIds: [] as number[], updatedIds };
}

/** UTF-8 when valid, otherwise GB18030 (Chinese Windows text files). */
function decodeTextPreview(buf: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(buf);
    } catch {
      return buf.toString('utf8');
    }
  }
}
