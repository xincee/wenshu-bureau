import type {OrderPost,OrderPreview} from '../core/order-decision-board';
import type { ShareChoice, SharePreview } from '../core/project-share';
import type {Selection as GridSelection,Run as GridRun,Preview as GridPreview,Report as GridReport,Finding,Lens,Synthesis,SynthesisIssue} from '../core/lattice';
import type {SkillInput,SkillOutput} from '../core/office-skills';
import { routeForReminder, reminderSourceLabel, type OfficeTask, type OpsSummary, type ReminderRoute, type ReminderAdminTab } from '../core/office-agenda';
import type { DbIntegrityResult } from '../core/backup';
import type { InvoiceClaimInfo, InvoiceDirection, InvoiceFields, InvoiceRecord } from '../core/invoices';
import type { AttendanceLoadOptions, CarryFixedPayResult } from '../core/attendance-store';
import type { OfficeSheetFile } from '../core/office-sheets';
import type { TradeKind, FileKind, TradeView, OrderInput } from '../core/trade-types';
import type { DeliveryPackFilePreview, DeliveryPackManifestItem, DeliveryPackPreview, DeliveryPackRecord, SealVerificationBadge } from '../core/delivery-pack';
import type {
  CounterpartyContact, CounterpartyCurrencyLedger, CounterpartyFilter, CounterpartyHubItem,
  CounterpartyInput, CounterpartyKind, CounterpartyMaster, CounterpartyRisk, CounterpartySoaData,
  SoaCurrencySummary, SoaInvoiceLine, SoaOrderLine, SoaSampleLine, SoaTransferLine,
} from '../core/counterparties';
import type {
  IntakeDocKind, IntakeMatchCandidate, IntakeQueueItem, IntakeQueuePatch, IntakeStatus, IntakeTargetLedger, MergedExpenseResult,
} from '../core/intake-queue';
import type {ExtractedSale} from '../core/trade-ai';
import type { ArchiveEntry, Company, FormDraft } from '../core/company-form';
type FormRecord = { entry: ArchiveEntry; form: FormDraft };
import type { SpreadsheetPreview } from '../core/content';
import type { FileRow, QueryFilter, RootRec, SmartFolder, AppConfig, VersionGroupInfo, BatchRec, TagInfo, UnfinishedKind, MetaSnapshot, ContentMode, TriageKey, StartupView } from '../core/store';
import type { FieldDef, NewFieldDef } from '../core/fields';
import type { Plan, OpLog, NamingRule } from '../core/organize';
import type { ReminderItem, NewReminder } from '../core/reminders';
import type { Rule, NewRule, FilePlan, RuleLogRec, QueueItem, Condition, Action, Trigger, Change } from '../core/rules';
import type {
  NewOpsRule, OpsActionConfig, OpsActionType, OpsRule, OpsRuleConfig,
  OpsRuleDryRunItem, OpsRuleRun, OpsRuleRunSummary, OpsTargetType, OpsTriggerType,
} from '../core/ops-rules';
import type { PublishRecord, NewPublishRecord, PublishStatus, StaleSocialAccount } from '../core/publish';
import type { VaultEntrySummary, VaultEntry, EntryInput, GenOptions } from '../core/vault';
import type { KbEntry, KbEntryInput, KbFilter, KbCounts, KbSource, KbSourceInput, KbOwner, KbSort, SourceDiff } from '../core/knowledge';
import {
  BOARD_PERSPECTIVES, RELATION_TYPES, computeSourceHash, isDerivedCardStale,
  type Board, type BoardItem, type BoardEdge, type BoardItemMeta, type BoardEdgeMeta, type EdgeKind,
  type RelationType, type BoardPerspective, type Viewport, type ProjectRec, type ProjectHit, type KbCard, type BoardEvidence, type ProjectPatch,
} from '../core/projects';
import type {
  AnalyzeRelationOpts, AnalyzeSynthesisOpts, BoardCardContext, ConflictResolution, DiscoverySuggestion,
  HarvestAnalyzeResult, HarvestApplyItem, HarvestApplyResult, HarvestCandidate, HarvestScope, HarvestSourceRef,
  RelationAnalyzeResponse, RelationResult, SynthesisAnalyzeResponse, SynthesisResult,
} from '../core/boardai';
import type { KbPrefill, CardPrefill } from '../core/kbcanvas';
import type { AskResult, EntryHit, PassageHit } from '../core/kbsearch';
import type { AiAnswer, ContextItem, ReconcileProposal } from '../core/kbai';
import type { AiConfig } from '../core/ai';
import type {
  ApplyFileAnalysisItem, FileAiConfidence, FileAiOwner, FileAnalysisBatchResult,
  FileAnalysisPreviewItem, FileAnalysisResult,
} from '../core/fileai';
import type { HandbookOptions } from '../core/kbexport';
import type { DailySummary, DailyDriveStat, DailyReminderBrief } from '../core/daily';
import type { OnboardingTemplate, OnboardingTemplateId, OwnerGuess, QuickFolderOption, OnboardingSummary, OnboardingResult } from '../core/onboarding';
import type { WorkLogRange, WorkLogAction, WorkLogOptions, WorkLogItem, WorkLogProjectGroup, WorkLogDay, WorkLogResult } from '../core/worklog';
import {
  ADMIN_ITEM_CATEGORIES, ADMIN_ITEM_CATEGORY_LABEL_EN, ADMIN_ITEM_STATUS_LABEL, ADMIN_ITEM_STATUS_LABEL_EN,
  ADMIN_LOG_ACTION_LABEL, ADMIN_LOG_ACTION_LABEL_EN, ADMIN_PHONE_STATUS_LABEL, ADMIN_PHONE_STATUS_LABEL_EN,
  ADMIN_SOCIAL_PLATFORMS, ADMIN_SOCIAL_PLATFORM_LABEL_EN, ADMIN_SOCIAL_STATUS_LABEL, ADMIN_SOCIAL_STATUS_LABEL_EN,
  SAMPLE_STATUS_LABEL, SAMPLE_STATUS_LABEL_EN, adminCategoryLabel, adminPlatformLabel, adminStatusLabel, formatAdminLogAction,
  type AdminItemMode, type AdminItemStatus, type AdminLogAction, type AdminPhoneStatus,
  type AdminSocialStatus, type SampleStatus, type SealMeta, type SealMode,
} from '../core/adminMeta';
import type {
  AdjustAdminItemInput, AdminItem, AdminItemInput, AdminLog, AdminPhone, AdminPhoneInput,
  AdminSocialAccount, AdminSocialAccountInput, AdminSummary, BatchCheckoutInput, BatchReturnInput,
  CheckoutInput, CounterpartyDossier, PersonHandover, RecordSealInput, SocialAccountSuggestion,
} from '../core/admin';
import type { CrossPageStampOption, StampPlacement } from '../core/stamp';
import type {
  HrChecklistInput, HrChecklistItem, HrChecklistStage, HrEmployee, HrEmployeeInput,
  HrEmployeeStatus, HrOffboardingPack, HrOpenAdvance, HrSocialSecurityStatus, HrSummary,
} from '../core/hr';
import type {
  Commitment, CommitmentCategory, CommitmentCycle, CommitmentFilter, CommitmentInput,
  CommitmentLog, CommitmentMeta, CommitmentStatus, CommitmentsSummary,
  CompleteCommitmentInput, CompleteCommitmentResult,
} from '../core/commitments';
import type {
  AdminAdvance, AdminExpense, AdminExpenseItem, AdvanceFilter, AdvanceInput, AdvanceKind,
  AdvanceStatus, ExpenseCategory, ExpenseCategoryBreakdown, ExpenseDepartmentBreakdown,
  ExpenseFilter, ExpenseInput, ExpenseItemInput, ExpenseStatus, ExpenseStatusOpts, ExpenseSummary,
} from '../core/expenses';
import type {
  AdminRequisition, ProcurementSummary, ReceiveRequisitionOpts, ReceiveRequisitionResult,
  RequisitionFilter, RequisitionInput, RequisitionItem, RequisitionItemInput,
  RequisitionQuote, RequisitionQuoteInput, RequisitionStatus, RequisitionStatusOpts, RequisitionUrgency,
} from '../core/procurement';
import type {
  ImplicitFileRelation, MindmapData, MindmapFileMeta, MindmapGenerateMode,
  MindmapGenerateOptions, MindmapLink, MindmapLinkKind, MindmapNode, MindmapOrganizePreview,
  MindmapOrganizeRootPlan, MindmapRecord, MindmapSearchHit, MindmapSummary,
} from '../core/mindmap';
import type {
  AuditFinding, MigrationCheckItem, MigrationChecklist, PrivacyAuditReport,
} from '../core/privacy-audit';
import type { TradeDocOptions, TradeDocResult, TradeDocType } from '../core/trade-docs';
import type { PreflightCheck, PreflightSeverity, SealPreflightReport } from '../core/seal-preflight';
export type { DeliveryPackFilePreview, DeliveryPackManifestItem, DeliveryPackPreview, DeliveryPackRecord, SealVerificationBadge } from '../core/delivery-pack';
export type {
  CounterpartyContact, CounterpartyCurrencyLedger, CounterpartyFilter, CounterpartyHubItem,
  CounterpartyInput, CounterpartyKind, CounterpartyMaster, CounterpartyRisk, CounterpartySoaData,
  SoaCurrencySummary, SoaInvoiceLine, SoaOrderLine, SoaSampleLine, SoaTransferLine,
};
export type {
  IntakeDocKind, IntakeMatchCandidate, IntakeQueueItem, IntakeQueuePatch, IntakeStatus, IntakeTargetLedger, MergedExpenseResult,
};
import type { OpsCalCategory, OpsCalendarEvent } from '../core/ops-calendar';
import { getCurrentLocale } from './i18n';

export type { TradeKind, FileKind, TradeView, OrderInput };
export type { SpreadsheetPreview, FileRow, QueryFilter, RootRec, SmartFolder, AppConfig, VersionGroupInfo, FieldDef, NewFieldDef, Plan, OpLog, NamingRule, BatchRec, StartupView, InvoiceClaimInfo, AttendanceLoadOptions, CarryFixedPayResult, OfficeSheetFile };
export type { TagInfo, UnfinishedKind, MetaSnapshot, ContentMode, TriageKey, ReminderItem, NewReminder, ReminderRoute, ReminderAdminTab, OpsSummary, DbIntegrityResult, Rule, NewRule, FilePlan, RuleLogRec, QueueItem, Condition, Action, Trigger, Change };
export type {
  NewOpsRule, OpsActionConfig, OpsActionType, OpsRule, OpsRuleConfig,
  OpsRuleDryRunItem, OpsRuleRun, OpsRuleRunSummary, OpsTargetType, OpsTriggerType,
};
export { routeForReminder, reminderSourceLabel };
export type { PublishRecord, NewPublishRecord, PublishStatus, StaleSocialAccount, VaultEntrySummary, VaultEntry, EntryInput, GenOptions };
export type { KbEntry, KbEntryInput, KbFilter, KbCounts, KbSource, KbSourceInput, KbOwner, KbSort, SourceDiff, AskResult, EntryHit, PassageHit, AiAnswer, ContextItem, ReconcileProposal, AiConfig, HandbookOptions };
export type { Board, BoardItem, BoardEdge, BoardItemMeta, BoardEdgeMeta, EdgeKind, RelationType, BoardPerspective, Viewport, ProjectRec, ProjectHit, KbCard, KbPrefill, CardPrefill };
export type {
  AnalyzeRelationOpts, AnalyzeSynthesisOpts, BoardCardContext, ConflictResolution, DiscoverySuggestion,
  HarvestAnalyzeResult, HarvestApplyItem, HarvestApplyResult, HarvestCandidate, HarvestScope, HarvestSourceRef,
  RelationAnalyzeResponse, RelationResult, SynthesisAnalyzeResponse, SynthesisResult,
};
export { BOARD_PERSPECTIVES, RELATION_TYPES, computeSourceHash, isDerivedCardStale };
export type Confidence = 'high' | 'medium' | 'low';
export type BoardData = Board & { comparisonFiles?:Record<number,string>; orderIssues?:Record<string,string>; textInfo?: Record<number, import('../core/content').FileTextInfo>; knowledgeWarnings?: Record<string, string[]>; fileState: Record<number, 'ok' | 'offline' | 'missing'>; evidence: Record<number, BoardEvidence> };
export type ClueConfiguration = { ready: boolean; available: boolean; local: boolean; host: string; settings: import('../core/clue-types').ClueSettings };
export interface AiRequest { kind: 'ask' | 'summary' | 'extract' | 'classify'; fileIds?: number[]; projectId?: number; question?: string }
export interface AiPreview {
  host: string; model: string; provider: string;
  files: { fileId: number; name: string; chars: number; total: number; truncated: boolean }[];
  excluded: { id: number; name: string; reason: string }[];
  project: { name: string; noteChars: number; canvasChars: number } | null;
  totalChars: number; requests: number; sample: string; consented: boolean;
}
export interface AiResult {
  kind: AiRequest['kind']; text: string; cites?: number[]; files?: { id: number; name: string }[];
  excluded: { id: number; name: string; reason: string }[];
  results: { fileId: number; name: string; added: number; items: { label: string; value: string; confidence: Confidence; reason: string; quote?: string }[]; error?: string }[];
}
export type { ApplyFileAnalysisItem, FileAiConfidence, FileAiOwner, FileAnalysisBatchResult, FileAnalysisPreviewItem, FileAnalysisResult };
export type { DailySummary, DailyDriveStat, DailyReminderBrief };
export type { OnboardingTemplate, OnboardingTemplateId, OwnerGuess, QuickFolderOption, OnboardingSummary, OnboardingResult };
export type { WorkLogRange, WorkLogAction, WorkLogOptions, WorkLogItem, WorkLogProjectGroup, WorkLogDay, WorkLogResult };
export type {
  AdjustAdminItemInput, AdminItem, AdminItemInput, AdminItemMode, AdminItemStatus, AdminLog, AdminLogAction,
  AdminPhone, AdminPhoneInput, AdminPhoneStatus, AdminSocialAccount, AdminSocialAccountInput,
  AdminSocialStatus, AdminSummary, BatchCheckoutInput, BatchReturnInput, CheckoutInput, CounterpartyDossier,
  CrossPageStampOption, PersonHandover, RecordSealInput, SampleStatus, SealMeta, SealMode, SocialAccountSuggestion, StampPlacement,
};
export {
  ADMIN_ITEM_CATEGORIES, ADMIN_ITEM_CATEGORY_LABEL_EN, ADMIN_ITEM_STATUS_LABEL, ADMIN_ITEM_STATUS_LABEL_EN,
  ADMIN_LOG_ACTION_LABEL, ADMIN_LOG_ACTION_LABEL_EN, ADMIN_PHONE_STATUS_LABEL, ADMIN_PHONE_STATUS_LABEL_EN,
  ADMIN_SOCIAL_PLATFORMS, ADMIN_SOCIAL_PLATFORM_LABEL_EN, ADMIN_SOCIAL_STATUS_LABEL, ADMIN_SOCIAL_STATUS_LABEL_EN,
  SAMPLE_STATUS_LABEL, SAMPLE_STATUS_LABEL_EN, adminCategoryLabel, adminPlatformLabel, adminStatusLabel, formatAdminLogAction,
};
export type {
  HrChecklistInput, HrChecklistItem, HrChecklistStage, HrEmployee, HrEmployeeInput,
  HrEmployeeStatus, HrOffboardingPack, HrOpenAdvance, HrSocialSecurityStatus, HrSummary,
};
export type {
  Commitment, CommitmentCategory, CommitmentCycle, CommitmentFilter, CommitmentInput,
  CommitmentLog, CommitmentMeta, CommitmentStatus, CommitmentsSummary,
  CompleteCommitmentInput, CompleteCommitmentResult,
};
export type {
  AdminAdvance, AdminExpense, AdminExpenseItem, AdvanceFilter, AdvanceInput, AdvanceKind,
  AdvanceStatus, ExpenseCategory, ExpenseCategoryBreakdown, ExpenseDepartmentBreakdown,
  ExpenseFilter, ExpenseInput, ExpenseItemInput, ExpenseStatus, ExpenseStatusOpts, ExpenseSummary,
};
export type {
  AdminRequisition, ProcurementSummary, ReceiveRequisitionOpts, ReceiveRequisitionResult,
  RequisitionFilter, RequisitionInput, RequisitionItem, RequisitionItemInput,
  RequisitionQuote, RequisitionQuoteInput, RequisitionStatus, RequisitionStatusOpts, RequisitionUrgency,
};
export type {
  ImplicitFileRelation, MindmapData, MindmapFileMeta, MindmapGenerateMode,
  MindmapGenerateOptions, MindmapLink, MindmapLinkKind, MindmapNode, MindmapOrganizePreview,
  MindmapOrganizeRootPlan, MindmapRecord, MindmapSearchHit, MindmapSummary,
};
export type {
  AuditFinding, MigrationCheckItem, MigrationChecklist, PrivacyAuditReport,
  TradeDocOptions, TradeDocResult, TradeDocType,
  PreflightCheck, PreflightSeverity, SealPreflightReport,
  OpsCalCategory, OpsCalendarEvent,
};

export interface QuickSearchStatus { enabled: boolean; shortcut: string; registered: boolean; error: string | null }
export interface QuickSearchResult { files: FileRow[]; kb: KbEntry[] }
export interface ShellMenuStatus { supported: boolean; enabled: boolean; command: string; error?: string }
export interface LoginItemStatus { supported: boolean; enabled: boolean; error?: string }

export interface AiStatus { config: AiConfig; ready: boolean; problem: string | null; hasKey: boolean; encryption: boolean; local: boolean }
export type DraftScope = { kind: 'files'; ids: number[] } | { kind: 'root'; rootId: number } | { kind: 'category'; category: string };
export interface DraftScopeInfo { files: { id: number; name: string; chars: number; total: number }[]; chars: number; requests: number; skipped: number; noText: number }
export interface DraftResult { created: number; duplicates: number; droppedClaims: number; droppedEntries: number; filesSent: number; filesSkipped: number; requests: number; badReplies: number; noText: number }
export interface KbListResult { entries: KbEntry[]; counts: KbCounts; types: string[] }
export interface KbExportResult { file: string; total: number; stale: number; paragraphs: number; tables: number }

export interface VaultStatus { file: string | null; exists: boolean; unlocked: boolean; name: string | null; count: number; idleMinutes: number; clipboardSeconds: number }
export interface ContentStatus {
  roots: { rootId: number; label: string; mode: ContentMode; total: number; done: number; ok: number; errors: number }[];
  total: number; done: number; errors?: number; lastError?: string | null; paused: boolean; current: string | null; indexed: number;
}
export interface Dashboard {
  counts: AppState['counts'];
  reminders: ReminderItem[];
  /** Not-done reminders due within 60 days (the list shows the first 8). */
  reminderTotal: number;
  reminderBadge: number;
  /** Of those, how many are snoozed (listed, but not in the badge). */
  reminderSnoozed: number;
  recent: FileRow[];
  drives: { drive: string; labels: string[]; free: number; total: number; online: boolean }[];
  lastBackup: number | null;
  publish: { 待剪: number; 待发: number; thisWeek: PublishRecord[]; stale: { platform: string; last: string }[] };
  queue: number;
  content: ContentStatus;
  rules: number;
  projects: ProjectRec[];
  kb: KbCounts;
  admin: AdminSummary;
  ops?: OpsSummary;
}

export interface AppState {
  version: string;
  platform: string;
  dataDir: string;
  roots: (RootRec & { scanning: boolean })[];
  config: AppConfig;
  categories: string[];
  fields: FieldDef[];
  tags: TagInfo[];
  smartFolders: SmartFolder[];
  counts: { all: number; inbox: number; favorites: number; recent: number; categories: Record<string, number>; uncategorized: number; proposals: number; dupes: number; unfinished: Record<UnfinishedKind, number> };
  kindLabels: Record<string, string>;
  fieldTypeLabels: Record<string, string>;
  builtinTokens: string[];
  historyDir: string;
  reminderBadge: number;
  queueCount: number;
  vault: Omit<VaultStatus, 'idleMinutes' | 'clipboardSeconds'>;
  platforms: string[];
  migratedFrom: { schema: number; backup: string | null } | null;
  projects: ProjectRec[];
  archivedProjects: number;
  mindmaps: MindmapSummary[];
  kb: KbCounts;
  kbTypes: string[];
  admin: AdminSummary;
  ops?: OpsSummary;
  ai: { enabled: boolean; ready: boolean };
}

export interface FileDetail {
  file: FileRow;
  root: RootRec | undefined;
  exists: boolean;
  suggestions: { fieldId: number; fieldName: string; value: string; source: string }[];
  group: VersionGroupInfo | null;
  dupes: { id: number; path: string }[];
  projects: { id: number; name: string; status: string; itemId: string }[];
  mindmaps?: { id: number; name: string; nodeId: string }[];
}

export interface Proposal {
  key: string;
  name: string;
  fileIds: number[];
  files: FileRow[];
}

declare global {
  interface Window {
    suku: {
      call: (method: string, ...args: unknown[]) => Promise<any>;
      on: (cb: (evt: any) => void) => () => void;
      startDrag: (ids: number[]) => void;
      pathForFile: (f: File) => string;
      platform: string;
    };
  }
}

async function call<T = any>(method: string, ...args: unknown[]): Promise<T> {
  try {
    return await window.suku.call(method, ...args);
  } catch (e: any) {
    // Electron prefixes remote errors; keep only the human message.
    const msg = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    throw new Error(msg);
  }
}

export const api = {
  getState: () => call<AppState>('getState'),
  query: (f: QueryFilter) => call<FileRow[]>('query', f),
  getFile: (id: number) => call<FileDetail | null>('getFile', id),
  pickFolder: () => call<string | null>('pickFolder'),
  addRoot: (p: string, mode: 'managed' | 'readonly', contentMode: ContentMode = 'off') => call<RootRec>('addRoot', p, mode, contentMode),
  setRootMode: (id: number, mode: 'managed' | 'readonly') => call('setRootMode', id, mode),
  removeRoot: (id: number) => call('removeRoot', id),
  relocateRoot: (id: number) => call<boolean>('relocateRoot', id),
  rescan: (id?: number) => call('rescan', id),
  setCategory: (ids: number[], c: string | null) => call('setCategory', ids, c),
  acceptSuggestedCategory: (ids: number[]) => call<number>('acceptSuggestedCategory', ids),
  acceptSuggestions: (ids: number[], fieldId?: number) => call<number>('acceptSuggestions', ids, fieldId),
  dismissSuggestion: (fileId: number, fieldId: number) => call('dismissSuggestion', fileId, fieldId),
  addTags: (ids: number[], names: string[]) => call('addTags', ids, names),
  removeTags: (ids: number[], names: string[]) => call('removeTags', ids, names),
  setFieldValue: (ids: number[], fieldId: number, v: unknown) => call<number>('setFieldValue', ids, fieldId, v),
  setNote: (id: number, note: string) => call('setNote', id, note),
  setFavorite: (ids: number[], fav: boolean) => call('setFavorite', ids, fav),
  upsertField: (d: NewFieldDef) => call<FieldDef>('upsertField', d),
  fieldUsage: (id: number) => call<number>('fieldUsage', id),
  deleteField: (id: number) => call('deleteField', id),
  saveConfig: (patch: Partial<AppConfig>) => call<AppConfig>('saveConfig', patch),
  defaultRules: () => call<{ categoryRules: AppConfig['categoryRules']; namingRules: AppConfig['namingRules']; categories: string[] }>('defaultRules'),
  renderExample: (rule: NamingRule, category: string, sample: Record<string, string>) => call<{ ok: boolean; path: string; missing: string[] }>('renderExample', rule, category, sample),
  saveSmartFolder: (name: string, f: QueryFilter, id?: number) => call<number>('saveSmartFolder', name, f, id),
  deleteSmartFolder: (id: number) => call('deleteSmartFolder', id),
  versionProposals: () => call<Proposal[]>('versionProposals'),
  confirmProposal: (ids: number[], name?: string) => call<number>('confirmProposal', ids, name),
  dismissProposal: (key: string) => call('dismissProposal', key),
  createVersionGroup: (ids: number[]) => call<number>('createVersionGroup', ids),
  setCurrentVersion: (gid: number, fid: number) => call('setCurrentVersion', gid, fid),
  setVersionMeta: (fid: number, patch: { mark?: string; note?: string }) => call('setVersionMeta', fid, patch),
  removeFromGroup: (fid: number) => call('removeFromGroup', fid),
  duplicates: () => call<{ hash: string; confirmed: boolean; files: FileRow[] }[]>('duplicates'),
  confirmDuplicates: (ids: number[]) => call<{ hash: string; confirmed: boolean; files: FileRow[] }[]>('confirmDuplicates', ids),
  previewOrganize: (rootId: number, fromQueue = false, onlyIds?: number[]) => call<{ plan: Plan; cloud: string | null }>('previewOrganize', rootId, fromQueue, onlyIds),
  executeOrganize: (planId: string) => call<OpLog>('executeOrganize', planId),
  listBatches: () => call<(BatchRec & { rootPath: string })[]>('listBatches'),
  getBatch: (id: string) => call<OpLog | null>('getBatch', id),
  undoOrganize: (id: string) => call<OpLog>('undoOrganize', id),
  thumbJobs: (n?: number) => call<{ id: number; kind: string; ext: string; mtime: number; size?: number }[]>('thumbJobs', n),
  saveThumb: (id: number, data: Record<string, unknown>) => call('saveThumb', id, data),
  openFile: (id: number) => call('openFile', id),
  showInFolder: (id: number) => call('showInFolder', id),
  openDataDir: (sub?: string) => call('openDataDir', sub),
  openPath: (filePath: string) => call<void>('openPath', filePath),
  showPathInFolder: (filePath: string) => call<void>('showPathInFolder', filePath),
  revealPath: (filePath: string) => call<void>('revealPath', filePath),
  openUrl: (url: string) => call<void>('openUrl', url),
  listAutoBackups: () => call<{ path: string; name: string; mtime: number; size: number }[]>('listAutoBackups'),
  backupNow: () => call<string | null>('backupNow'),
  exportBackup: () => call<string | null>('exportBackup'),
  importBackup: () => call<{ file: string; createdAt: number } | null>('importBackup'),
  restoreBackupFile: (filePath: string) => call<{ file: string; createdAt: number } | null>('restoreBackupFile', filePath),
  dbIntegrityCheck: () => call<DbIntegrityResult>('dbIntegrityCheck'),
  // ---- v0.2
  dashboard: () => call<Dashboard>('dashboard'),
  updateTag: (id: number, patch: { name?: string; parentId?: number | null; aliases?: string[] }) => call('updateTag', id, patch),
  createTag: (name: string, parentId: number | null = null) => call<number>('createTag', name, parentId),
  mergeTags: (from: number, into: number) => call('mergeTags', from, into),
  deleteTag: (id: number) => call('deleteTag', id),
  snapshotMeta: (ids: number[]) => call<MetaSnapshot[]>('snapshotMeta', ids),
  restoreMeta: (s: MetaSnapshot[]) => call('restoreMeta', s),
  reminders: () => call<ReminderItem[]>('reminders'),
  remindersForFile: (id: number) => call<ReminderItem[]>('remindersForFile', id),
  reminderDone: (key: string) => call('reminderDone', key),
  reminderReopen: (key: string) => call('reminderReopen', key),
  reminderSnooze: (key: string, days: number) => call('reminderSnooze', key, days),
  addReminder: (r: NewReminder) => call<number>('addReminder', r),
  deleteReminder: (id: number) => call('deleteReminder', id),
  dailyCheck: (notify = true) => call<number>('dailyCheck', notify),
  listRules: () => call<Rule[]>('listRules'),
  saveRule: (r: NewRule) => call<Rule>('saveRule', r),
  deleteRule: (id: number) => call('deleteRule', id),
  setRuleEnabled: (id: number, on: boolean) => call('setRuleEnabled', id, on),
  dryRunRule: (r: NewRule) => call<{ matched: number; plans: FilePlan[] }>('dryRunRule', r),
  applyRule: (id: number) => call<{ logId: number | null; files: number }>('applyRule', id),
  ruleLog: () => call<RuleLogRec[]>('ruleLog'),
  undoRuleLog: (id: number) => call<number>('undoRuleLog', id),
  ruleTemplates: () => call<NewRule[]>('ruleTemplates'),
  organizeQueue: () => call<QueueItem[]>('organizeQueue'),
  clearOrganizeQueue: (ids?: number[]) => call('clearOrganizeQueue', ids),
  opsRuleTemplates: () => call<NewOpsRule[]>('opsRuleTemplates'),
  opsRuleList: () => call<OpsRule[]>('opsRuleList'),
  opsRuleSave: (input: NewOpsRule) => call<OpsRule>('opsRuleSave', input),
  opsRuleSetEnabled: (id: number, enabled: boolean) => call<void>('opsRuleSetEnabled', id, enabled),
  opsRuleDelete: (id: number) => call<void>('opsRuleDelete', id),
  opsRuleDryRun: (opts?: { ruleId?: number; triggerTypes?: OpsTriggerType[] }) =>
    call<OpsRuleDryRunItem[]>('opsRuleDryRun', opts),
  opsRuleRun: (opts?: { ruleId?: number; triggerTypes?: OpsTriggerType[] }) =>
    call<OpsRuleRunSummary>('opsRuleRun', opts),
  opsRuleRuns: (limit = 100) => call<OpsRuleRun[]>('opsRuleRuns', limit),
  opsRuleUndo: (runId: number) => call<{ undone: boolean; summary: string }>('opsRuleUndo', runId),
  listPublish: (
    f: { status?: PublishStatus; platform?: string; fileId?: number; accountId?: number; brand?: string; operator?: string } = {},
  ) => call<PublishRecord[]>('listPublish', f),
  savePublish: (r: NewPublishRecord) => call<PublishRecord>('savePublish', r),
  savePublishBatch: (
    base: NewPublishRecord,
    targets: { accountId?: number | null; platform?: string; account?: string; brand?: string }[],
  ) => call<PublishRecord[]>('savePublishBatch', base, targets),
  setPublishStatus: (id: number, s: PublishStatus) => call('setPublishStatus', id, s),
  setPublishDate: (id: number, date: string) => call<PublishRecord>('setPublishDate', id, date),
  deletePublish: (id: number) => call('deletePublish', id),
  calendarMonth: (month: string) => call<Record<string, PublishRecord[]>>('calendarMonth', month),
  staleSocialAccounts: (staleDays = 14) => call<StaleSocialAccount[]>('staleSocialAccounts', staleDays),
  setRootContentMode: (id: number, m: ContentMode) => call('setRootContentMode', id, m),
  contentStatus: () => call<ContentStatus>('contentStatus'),
  pauseContent: (p: boolean) => call('pauseContent', p),
  getFileText: (id: number) => call<{ status: string | null; text: string; method: string; error?: string }>('getFileText', id),
  boardFileTextState: (projectId:number,fileId:number) =>
    call<{state:'ok'|'offline'|'missing';info:import('../core/content').FileTextInfo}|null>('boardFileTextState',projectId,fileId),
  retryBoardText: (projectId:number, fileId:number) => call<boolean>('retryBoardText',projectId,fileId),
  redoContent: (id: number) => call('redoContent', id),
  retryFailedContent: (rootId?: number) => call<number>('retryFailedContent', rootId),
  previewText: (id: number) => call<{ text: string; truncated: boolean }>('previewText', id),
  previewDocText: (id: number) => call<{ text: string; truncated: boolean }>('previewDocText', id),
  previewTable: (id: number) => call<SpreadsheetPreview>('previewTable', id),
  vaultStatus: () => call<VaultStatus>('vaultStatus'),
  vaultPickFile: (mode: 'create' | 'open') => call<string | null>('vaultPickFile', mode),
  vaultCreate: (file: string, master: string) => call<VaultStatus>('vaultCreate', file, master),
  vaultOpen: (file: string | null, master: string) => call<VaultStatus>('vaultOpen', file, master),
  vaultLock: () => call('vaultLock'),
  vaultTouch: () => call('vaultTouch'),
  vaultList: (q = '') => call<VaultEntrySummary[]>('vaultList', q),
  vaultGet: (uuid: string) => call<VaultEntry & { files: { id: number; name: string }[] }>('vaultGet', uuid),
  vaultReveal: (uuid: string) => call<string>('vaultReveal', uuid),
  vaultSave: (e: EntryInput) => call<string>('vaultSave', e),
  vaultDelete: (uuid: string) => call('vaultDelete', uuid),
  vaultChangeMaster: (o: string, n: string) => call('vaultChangeMaster', o, n),
  vaultCopy: (uuid: string, field: 'Password' | 'UserName' | 'URL' = 'Password') => call<number>('vaultCopy', uuid, field),
  vaultGenerate: (opts: Partial<GenOptions> = {}) => call<string>('vaultGenerate', opts),
  vaultStrength: (pw: string) => call<{ label: string; bits: number }>('vaultStrength', pw),
  vaultForFile: (id: number) => call<VaultEntrySummary[]>('vaultForFile', id),
  // ---- v0.4 知识库
  kbList: (f: KbFilter = {}) => call<KbListResult>('kbList', f),
  kbGet: (id: number) => call<KbEntry | null>('kbGet', id),
  kbSave: (e: KbEntryInput) => call<KbEntry>('kbSave', e),
  kbDelete: (id: number) => call('kbDelete', id),
  kbConfirm: (id: number) => call<KbEntry>('kbConfirm', id),
  kbSourceDiff: (entryId: number) => call<SourceDiff[]>('kbSourceDiff', entryId),
  kbAiReconcile: (entryId: number) => call<ReconcileProposal>('kbAiReconcile', entryId),
  kbUseLatest: (sourceId: number) => call<KbEntry>('kbUseLatest', sourceId),
  kbForFile: (fileId: number) => call<KbEntry[]>('kbForFile', fileId),
  kbAddType: (name: string) => call<string[]>('kbAddType', name),
  kbRemoveType: (name: string) => call<string[]>('kbRemoveType', name),
  kbDraftConfirm: (id: number) => call<KbEntry>('kbDraftConfirm', id),
  kbAsk: (q: string, opts?: { excludePersonal?: boolean }) => call<AskResult>('kbAsk', q, opts),
  kbAiAnswer: (q: string, opts?: { excludePersonal?: boolean }) => call<AiAnswer>('kbAiAnswer', q, opts),
  kbDraftScope: (s: DraftScope) => call<DraftScopeInfo>('kbDraftScope', s),
  kbAiDraft: (s: DraftScope) => call<DraftResult>('kbAiDraft', s),
  kbExportPreview: (o: HandbookOptions = {}) => call<{ total: number; stale: number; personal: number }>('kbExportPreview', o),
  kbExport: (format: 'docx' | 'md', o: HandbookOptions = {}, target?: string) => call<KbExportResult | null>('kbExport', format, o, target),
  aiStatus: () => call<AiStatus>('aiStatus'),
  aiSaveConfig: (patch: Partial<AiConfig>) => call<AiStatus>('aiSaveConfig', patch),
  aiSetKey: (key: string) => call<AiStatus>('aiSetKey', key),
  aiClearKey: () => call<AiStatus>('aiClearKey'),
  aiTest: (patch: Partial<AiConfig> = {}, typedKey = '') => call<{ ms: number; reply: string; model: string }>('aiTest', patch, typedKey),
  aiListModels: (draft?: { baseUrl?: string }, typedKey = '') => call<string[]>('aiListModels', draft, typedKey),
  aiFileAnalyzePreview: (fileIds: number[]) =>
    call<{ files: FileAnalysisPreviewItem[]; skipped: number; isLocal: boolean; endpointScope?: 'loopback' | 'lan' | 'cloud'; baseUrl?: string; model?: string }>('aiFileAnalyzePreview', fileIds),
  setPrivacyMode: (enabled: boolean) => call<boolean>('setPrivacyMode', enabled),
  aiAnalyzeFiles: (fileIds: number[], opts: { includeImages?: boolean } = {}) => call<FileAnalysisBatchResult>('aiAnalyzeFiles', fileIds, opts),
  aiApplyFileAnalyses: (items: ApplyFileAnalysisItem[]) => call<{ applied: number; queued: number; rootIds: number[] }>('aiApplyFileAnalyses', items),
  // ---- projects (board/canvas + notes)
  listProjects: (archived = false) => call<ProjectRec[]>('listProjects', archived),
  allProjects: () => call<ProjectRec[]>('allProjects'),
  getProject: (id: number) => call<ProjectRec | null>('getProject', id),
  decisionAgenda:()=>call<import('../core/decision-agenda').DecisionEntry[]>('decisionAgenda'),
  saveComparison:(request:import('../core/board-comparison').CompareRequest)=>
    call<import('../core/comparison-service').ComparisonChange>('saveComparison',request),
  recordOrderChoice:(projectId:number,id:string,expected:string,choice:import('../core/order-decision').OrderChoice)=>
    call<import('../core/order-decision').OrderDecision>('recordOrderChoice',projectId,id,expected,choice),
  recheckOrder:(projectId:number,id:string,expected:string,confirm?:string)=>
    call<import('../core/order-decision-board').RevisionPreview>('recheckOrder',projectId,id,expected,confirm),
  previewOrderCard:(input:OrderPost)=>call<OrderPreview>('previewOrderCard',input),
  postOrderCard:(input:OrderPost,token:string)=>call<{id:string;projectId:number;mode:OrderPreview['mode']}>('postOrderCard',input,token),
  createProject: (name: string, description = '', fileIds: number[] = []) => call<ProjectRec>('createProject', name, description, fileIds),
  updateProject: (id: number, patch: ProjectPatch) => call<ProjectRec>('updateProject', id, patch),
  archiveProject: (id: number, archived: boolean) => call<ProjectRec>('archiveProject', id, archived),
  deleteProject: (id: number) => call('deleteProject', id),
  getBoard: (id: number) => call<BoardData>('getBoard', id),
  decisionGet: (id: number) => call<import('../core/decision').Decision | null>('decisionGet', id),
  decisionChange: (id: number, action: import('../core/decision').DecisionAction) =>
    call<import('../core/decision').Decision>('decisionChange', id, action),
  decisionExport: (id: number) => call<string | null>('decisionExport', id),
  decisionReopen: (id: number) => call<ProjectRec>('decisionReopen', id),
  decisionSimilar: (id: number) => call<import('../core/decision-project').SimilarDecision[]>('decisionSimilar', id),
  decisionReviewSummary: (id: number) => call<import('../core/decision-review').PeerReviewSummary>('decisionReviewSummary', id),
  decisionReviewExport: (id: number) => call<string | null>('decisionReviewExport', id),
  decisionReviewImport: (id: number) => call<{
    imported: number; duplicates: number; summary: import('../core/decision-review').PeerReviewSummary;
  } | null>('decisionReviewImport', id),
  clueConfig: (id: number) => call<ClueConfiguration>('clueConfig', id),
  clueSaveSettings: (id: number, patch: Partial<import('../core/clue-types').ClueSettings>) => call<ClueConfiguration>('clueSaveSettings', id, patch),
  clueCurrentRevision: (id: number, item: string) => call<{name:string;extract:import('../core/clue-revisions').RevisionDocument;limited:boolean}>('clueCurrentRevision',id,item),
  clueRun: (id: number, ids?: string[], fresh?: string[]) => call<import('../core/clue-types').ClueJobState>('clueRun', id, ids, fresh),
  clueJob: (id: number) => call<import('../core/clue-types').ClueJobState>('clueJob', id),
  clueCancel: (id: number) => call<void>('clueCancel', id),
  clueAcknowledged: (id: number, batchId: number) => call<void>('clueAcknowledged', id, batchId),
  clueFolderPending: (id: number) => call<number[]>('clueFolderPending', id),
  saveBoard: (id: number, b: { items: BoardItem[]; edges: BoardEdge[]; viewport?: Viewport | null }) => call<{ items: number; edges: number }>('saveBoard', id, b),
  saveViewport: (id: number, vp: Viewport) => call<void>('saveViewport', id, vp),
  addToProject: (id: number, fileIds: number[], at?: { x: number; y: number }) => call<{ added: number; skipped: number; itemIds: string[] }>('addToProject', id, fileIds, at),
  projectsForFile: (fileId: number) => call<{ id: number; name: string; status: string; itemId: string }[]>('projectsForFile', fileId),
  getProjectNote: (id: number) => call<{ body: string; updatedAt: number | null }>('getProjectNote', id),
  saveProjectNote: (id: number, body: string) => call<{ body: string; updatedAt: number | null }>('saveProjectNote', id, body),
  noteFiles: (id: number) => call<FileRow[]>('noteFiles', id),
  searchProjects: (q: string) => call<ProjectHit[]>('searchProjects', q),
  fileIdsByPaths: (paths: string[], clueProjectId?: number, expandFolders = false) =>
    call<{ ids: number[]; missing: string[] }>('fileIdsByPaths', paths, clueProjectId, expandFolders),
  previewProjectShare: (id: number,acceptedOnly=false,showBudget=false) => call<SharePreview>('previewProjectShare', id,acceptedOnly,showBudget),
  previewShareDiagram: (id: number, choice: ShareChoice) => call<{ token: string; pages: string[] }>('previewShareDiagram', id, choice),
  discardShareDiagram: (token: string) => call<void>('discardShareDiagram', token),
  saveProjectShare: (id: number, choice: ShareChoice) => call<string | null>('saveProjectShare', id, choice),
  exportProject: (id: number, opts: { thumbnails?: boolean; snapshot?: string | null }) => call<string | null>('exportProject', id, opts),
  // ---- 画布 ↔ 知识库
  kbFromCards: (projectId: number, itemIds: string[]) => call<CardPrefill>('kbFromCards', projectId, itemIds),
  kbFromText: (text: string, fileIds: number[] = [], opts: { question?: string; quote?: string } = {}) => call<KbPrefill>('kbFromText', text, fileIds, opts),
  kbAddToProject: (projectId: number, entryIds: number[], at?: { x: number; y: number }) => call<{ added: number; skipped: number; itemIds: string[] }>('kbAddToProject', projectId, entryIds, at),
  projectsForEntry: (entryId: number) => call<{ id: number; name: string; status: string; itemId: string }[]>('projectsForEntry', entryId),
  kbQuick: (q: string, limit = 8) => call<{ id: number; question: string; type: string; owner: KbOwner; stale: boolean }[]>('kbQuick', q, limit),
  aiPreview: (req: AiRequest) => call<AiPreview>('aiPreview', req),
  aiRun: (runId: string, req: AiRequest) => call<AiResult>('aiRun', runId, req),
  aiCancel: (runId: string) => call('aiCancel', runId),
  // ---- 看板 AI
  boardHarvestAnalyze: (projectId: number, scope: HarvestScope) => call<HarvestAnalyzeResult>('boardHarvestAnalyze', projectId, scope),
  boardHarvestApply: (projectId: number, items: HarvestApplyItem[]) => call<HarvestApplyResult>('boardHarvestApply', projectId, items),
  boardAnalyzeRelation: (projectId: number, fromId: string, toId: string, opts: AnalyzeRelationOpts = {}) => call<RelationAnalyzeResponse>('boardAnalyzeRelation', projectId, fromId, toId, opts),
  latticeFileRecovery:(id:number,key:string,ref:string,revision:number,action?:string)=>
    call<{message:string;action?:'refresh'|'update'|'retry'}>('latticeFileRecovery',id,key,ref,revision,action),
  latticeFileDates:(id:number,key:string,ref:string,revision:number)=>call<(import('../core/date-change').DateChange|null)[][]|null>('latticeFileDates',id,key,ref,revision),
  latticeFileValues:(id:number,key:string,ref:string,revision:number)=>call<(import('../core/analysis-metrics').MetricChange|null)[][]|null>('latticeFileValues',id,key,ref,revision),
  chooseOfficeSheet:()=>call<{name:string;sheets:import('../core/attendance-import').Table[]}|null>('chooseOfficeSheet'),
  attendanceMonth:(id:number|null,month:string,write?:import('../core/attendance').SavedMonth,opts?:AttendanceLoadOptions)=>
    call<import('../core/attendance').SavedMonth>('attendanceMonth',id,month,write,opts),
  attendanceCarryFixedPay:(id:number|null,month:string)=>
    call<CarryFixedPayResult>('attendanceCarryFixedPay',id,month),
  payrollSaveCsv:(id:number|null,month:string,data?:import('../core/attendance').Month)=>
    call<{file:string;rows:number}|null>('payrollSaveCsv',id,month,data),
  listOfficeSheets:(projectId:number|null)=>call<OfficeSheetFile[]>('listOfficeSheets',projectId),
  officeSheets:(id:number|null,fileId:number)=>call<import('../core/attendance-import').Table[]>('officeSheets',id,fileId),
  projectTemplates:(id:number,change?:import('../core/document-templates').TemplateChange)=>
    call<ReturnType<typeof import('../core/document-templates').projectTemplates>>('projectTemplates',id,change),
  lineRules:(id:number,write?:import('../core/line-rules').RuleUpdate)=>
    call<ReturnType<typeof import('../core/line-rules').lineRules>>('lineRules',id,write),
  ledgerSettings:(id:number,write?:import('../core/ledger-settings').LedgerSettings)=>
    call<ReturnType<typeof import('../core/ledger-settings').ledgerSettings>>('ledgerSettings',id,write),
  projectReviewFocus:(id:number,write?:import('../core/schedule-priority').ReviewFocus)=>
    call<ReturnType<typeof import('../core/review-focus').projectReviewFocus>>('projectReviewFocus',id,write),
  projectScheduleDecision:(id:number,scope:import('../core/schedule-decision').DecisionScope,write?:import('../core/schedule-decision').DecisionWrite)=>
    call<ReturnType<typeof import('../core/schedule-decision').scheduleDecision>>('projectScheduleDecision',id,scope,write),
  projectDeadlineLimit:(id:number,scope:string,write?:{limit:string|null})=>
    call<{limit:string|null;editable:boolean}>('projectDeadlineLimit',id,scope,write),
  projectBudgetLimit:(id:number,scope:string,write?:{limit:string|null})=>
    call<{limit:string|null;editable:boolean}>('projectBudgetLimit',id,scope,write),
  latticeFileCheck:(id:number,key:string,ref:string,revision:number)=>call<string[][]|null>('latticeFileCheck',id,key,ref,revision),
  latticePreview:(id:number,input:GridSelection)=>call<GridPreview>('latticePreview',id,input),
  latticeRun:(id:number,input:GridRun,runId:string)=>call<{synthesisIssue?:SynthesisIssue;synthesis?:Synthesis;report?:GridReport;draft?:Lens;finding?:Finding;retryContext?:{hash:string;scope:string}}>('latticeRun',id,input,runId),
  latticeRevoke:(id:number)=>call<void>('latticeRevoke',id),
  latticeReview:(id:string,accept:boolean)=>call<void>('latticeReview',id,accept),
  boardAnalyzeSynthesis: (projectId: number, sourceItemIds: string[], opts: AnalyzeSynthesisOpts = {}) => call<SynthesisAnalyzeResponse>('boardAnalyzeSynthesis', projectId, sourceItemIds, opts),
  boardDiscoverConnections: (projectId: number) => call<DiscoverySuggestion[]>('boardDiscoverConnections', projectId),
  boardPromoteCardPrefill: (projectId: number, cardId: string) => call<CardPrefill>('boardPromoteCardPrefill', projectId, cardId),
  boardUpdateItemMeta: (projectId: number, itemId: string, patch: Partial<BoardItemMeta>) => call<BoardItem>('boardUpdateItemMeta', projectId, itemId, patch),
  // ---- v0.5 PRD v5 Batch 1
  dailySummary: () => call<DailySummary>('dailySummary'),
  inboxFromPath: (filePath: string) => call<{ file: FileRow; added: boolean }>('inboxFromPath', filePath),
  quickSearch: (q: string) => call<QuickSearchResult>('quickSearch', q),
  quickSearchShow: () => call<void>('quickSearchShow'),
  quickSearchHide: () => call<void>('quickSearchHide'),
  quickSearchToggle: () => call<void>('quickSearchToggle'),
  quickSearchStatus: () => call<QuickSearchStatus>('quickSearchStatus'),
  quickSearchOpenKb: (entryId: number) => call<void>('quickSearchOpenKb', entryId),
  quickSearchOpenFileInApp: (fileId: number, fileName?: string) => call<void>('quickSearchOpenFileInApp', fileId, fileName),
  shellMenuStatus: () => call<ShellMenuStatus>('shellMenuStatus'),
  setShellMenuEnabled: (enabled: boolean) => call<ShellMenuStatus>('setShellMenuEnabled', enabled),
  loginItemStatus: () => call<LoginItemStatus>('loginItemStatus'),
  setLoginItemEnabled: (enabled: boolean) => call<LoginItemStatus>('setLoginItemEnabled', enabled),
  worklog: (opts: WorkLogOptions = {}) => call<WorkLogResult>('worklog', opts),
  worklogReport: (opts: WorkLogOptions = {}) => call<string>('worklogReport', opts),
  exportWorklogReport: (opts: WorkLogOptions = {}, target?: string) => call<{ file: string; count: number } | null>('exportWorklogReport', opts, target),
  copyText: (text: string) => call<boolean>('copyText', text),
  onboardingTemplates: () => call<OnboardingTemplate[]>('onboardingTemplates'),
  onboardingQuickFolders: () => call<QuickFolderOption[]>('onboardingQuickFolders'),
  onboardingPreview: (folders: string[], templateId: string) => call<OnboardingSummary>('onboardingPreview', folders, templateId),
  onboardingApply: (folders: string[], templateId: string, contentMode: ContentMode = 'off') => call<OnboardingResult>('onboardingApply', folders, templateId, contentMode),
  // ---- v0.4.5+ 行政台账（物料登记领用 + 公章软件盖章 + 工作手机号及名下社媒账号）
  adminSummary: () => call<AdminSummary>('adminSummary'),
  invoiceList:()=>call<{entries:InvoiceRecord[];root:string;claims:Record<string,InvoiceClaimInfo>}>('invoiceList'),
  invoiceDelete:(id:string)=>call<void>('invoiceDelete',id),
  invoiceSaveCsv:()=>call<{file:string;rows:number}|null>('invoiceSaveCsv'),
  invoiceImport:(p:string,c:string,d:InvoiceDirection,text:string)=>call<InvoiceRecord>('invoiceImport',p,c,d,text),
  invoiceCorrect:(id:string,fields:InvoiceFields,rev:number)=>call<InvoiceRecord>('invoiceCorrect',id,fields,rev),
  invoiceLocate:(id:string)=>call<void>('invoiceLocate',id),
  invoiceChooseRoot:()=>call<string>('invoiceChooseRoot'),
  tradeLink:(id:string)=>call<{returned:string;id:string;requestId:string}|null>('tradeLink',id),
  tradeContracts:(id:string)=>call<{file:string;name:string}[]>('tradeContracts',id),
  purchaseContractGenerate:(id:string)=>call<{file:string;created:boolean}>('purchaseContractGenerate',id),
  saleContracts:(id:string)=>call<{file:string;name:string}[]>('saleContracts',id),
  saleContractGenerate:(id:string)=>call<{file:string;created:boolean}>('saleContractGenerate',id),
  officeContracts:()=>call<{file:string;name:string}[]>('officeContracts'),
  officeOpenContract:(file:string)=>call<void>('officeOpenContract',file),
  officeRevealReport:(file:string)=>call<void>('officeRevealReport',file),
  officeDecisionProjects:()=>call<{id:number;name:string}[]>('officeDecisionProjects'),
  runOfficeSkill:(input:SkillInput,ai:boolean)=>call<SkillOutput>('runOfficeSkill',input,ai),
  officeTasks:()=>call<{asOf:string; tasks:OfficeTask[]}>('officeTasks'),
  officeTaskAdvice:(ids:string[])=>call<string>('officeTaskAdvice',ids),
  customerLog:(input?:import('../core/trade-types').FollowUp)=>call<import('../core/trade-types').FollowUp[]>('customerLog',input),
  tradeList:()=>call<TradeView[]>('tradeList'),
  tradeSave:(input:OrderInput,id?:string,revision?:number)=>call<string>('tradeSave',input,id,revision),
  tradeTransfer:(id:string,input:{token:string;date:string;amount:string;note:string;reference:string;fileId:string;requestId?:string})=>call<void>('tradeTransfer',id,input),
  tradeVoid:(id:string,token:string,reason:string)=>call<void>('tradeVoid',id,token,reason),
  tradeReturn:(id:string,req:string,reason:string)=>call<void>('tradeReturn',id,req,reason),
  tradeRequest:(id:string,input:{amount:string;reason:string;previous?:string;token:string})=>call<string>('tradeRequest',id,input),
  tradeAttach:(id:string,path:string,text?:string)=>call<string>('tradeAttach',id,path,text),
  tradeFileKind:(id:string,f:string,k:FileKind)=>call<void>('tradeFileKind',id,f,k),
  tradeOpenFile:(id:string,f:string)=>call<void>('tradeOpenFile',id,f),
  tradeExport:(kind:TradeKind,ids:string[])=>call<boolean>('tradeExport',kind,ids),
  tradeExtract:(text:string)=>call<ExtractedSale>('tradeExtract',text),
  tradeCases:()=>call<{id:number;name:string}[]>('tradeCases'),
  tradeDecisionForm:(id:number)=>call<ArchiveEntry>('tradeDecisionForm',id),
  formCompanies: () => call<Company[]>('formCompanies'),
  formSaveCompany: (company:Company) => call<Company[]>('formSaveCompany',company),
  formImportText: () => call<{name:string; text:string}|null>('formImportText'),
  formGenerate: (text:string,company:Company,preset:string,ai:boolean) => call<FormRecord>('formGenerate',text,company,preset,ai),
  formArchive: (form:FormDraft,status:'草稿'|'已签字'|'已导出'|'手写空表') => call<FormRecord>('formArchive',form,status),
  formSignPayment:(key:string,role:import('../core/company-form').PaymentRole,name:string,image:string)=>call<FormRecord>('formSignPayment',key,role,name,image),
  formEntries: () => call<ArchiveEntry[]>('formEntries'),
  formRead: (key:string) => call<FormRecord>('formRead',key),
  formLocate: (key:string) => call<void>('formLocate',key),
  formSaveCopy: (key:string,format:'docx'|'xlsx'|'choose'='xlsx') => call<boolean>('formSaveCopy',key,format),
  adminListItems: (filter: { q?: string; category?: string; mode?: string; onlyLow?: boolean } = {}) => call<AdminItem[]>('adminListItems', filter),
  adminSaveItem: (input: AdminItemInput) => call<AdminItem>('adminSaveItem', input),
  adminDeleteItem: (id: number) => call<void>('adminDeleteItem', id),
  adminListLogs: (
    opts: {
      itemId?: number; person?: string; onlyOpenLoans?: boolean; action?: AdminLogAction; category?: string;
      batchId?: string; counterparty?: string; trackingNo?: string; q?: string; onlySamples?: boolean; limit?: number;
    } = {},
  ) => call<AdminLog[]>('adminListLogs', opts),
  adminCheckoutItem: (input: CheckoutInput) => call<{ item: AdminItem; log: AdminLog }>('adminCheckoutItem', input),
  adminReturnLoan: (logId: number, qty?: number, note = '', opts: { fileId?: number | null } = {}) => call<{ item: AdminItem; log: AdminLog }>('adminReturnLoan', logId, qty, note, opts),
  adminRestockItem: (itemId: number, qty: number, person = '', note = '', opts: { fileId?: number | null; supplier?: string; unitPrice?: string } = {}) => call<AdminItem>('adminRestockItem', itemId, qty, person, note, opts),
  adminAdjustItem: (input: AdjustAdminItemInput) => call<{ item: AdminItem; log: AdminLog }>('adminAdjustItem', input),
  adminRecordSeal: (input: RecordSealInput) => call<{ item: AdminItem; log: AdminLog }>('adminRecordSeal', input),
  adminBatchCheckout: (input: BatchCheckoutInput) => call<{ batchId: string; logs: AdminLog[] }>('adminBatchCheckout', input),
  adminBatchReturn: (input: BatchReturnInput) => call<{ returnedCount: number }>('adminBatchReturn', input),
  adminExportSealLedger: (opts: { itemId?: number } = {}) => call<string>('adminExportSealLedger', opts),
  adminExportSealLedgerCsv: (opts: { itemId?: number } = {}) => call<string>('adminExportSealLedgerCsv', opts),
  adminExportItemsCsv: () => call<string>('adminExportItemsCsv'),
  adminSaveCsv: (
    kind: 'seals' | 'items' | 'phones',
    opts: { itemId?: number; q?: string; status?: string; platform?: string; holder?: string } = {},
  ) => call<{ file: string; rows: number } | null>('adminSaveCsv', kind, opts),
  adminPickImageFile: () => call<{ name: string; dataUrl: string } | null>('adminPickImageFile'),
  adminPickStampFile: () => call<FileRow | null>('adminPickStampFile'),
  adminApplySeal: (input: {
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
  }) => call<{ file: FileRow; log: AdminLog; item: AdminItem; outPath: string }>('adminApplySeal', input),
  adminVerifySealFile: (input: { fileId?: number; filePath?: string }) =>
    call<{ fileName: string; filePath: string; sha256: string; matches: AdminLog[] }>('adminVerifySealFile', input),
  adminPickAndVerifySealFile: () =>
    call<{ fileName: string; filePath: string; sha256: string; matches: AdminLog[] } | null>('adminPickAndVerifySealFile'),
  adminListPhones: (filter: { q?: string; status?: string; platform?: string; holder?: string } = {}) => call<AdminPhone[]>('adminListPhones', filter),
  adminSavePhone: (input: AdminPhoneInput) => call<AdminPhone>('adminSavePhone', input),
  adminDeletePhone: (id: number) => call<void>('adminDeletePhone', id),
  adminSaveSocialAccount: (input: AdminSocialAccountInput) => call<AdminSocialAccount>('adminSaveSocialAccount', input),
  adminDeleteSocialAccount: (id: number) => call<void>('adminDeleteSocialAccount', id),
  adminSocialSuggestions: (platform?: string) => call<SocialAccountSuggestion[]>('adminSocialSuggestions', platform),
  adminUpdateSample: (
    logId: number,
    patch: { sampleStatus?: SampleStatus; followUpDate?: string; trackingNo?: string; counterparty?: string; note?: string },
  ) => call<AdminLog>('adminUpdateSample', logId, patch),
  adminCounterparties: (q?: string) => call<CounterpartyDossier[]>('adminCounterparties', q),
  counterpartyList: (filter: CounterpartyFilter = {}) => call<CounterpartyHubItem[]>('counterpartyList', filter),
  counterpartySave: (input: CounterpartyInput) => call<CounterpartyMaster>('counterpartySave', input),
  counterpartyDelete: (id: number) => call<void>('counterpartyDelete', id),
  counterpartyMergeAlias: (masterId: number, aliasName: string) =>
    call<CounterpartyMaster>('counterpartyMergeAlias', masterId, aliasName),
  counterpartyBillingText: (id: number, locale?: 'zh' | 'en') =>
    call<string>('counterpartyBillingText', id, locale),
  counterpartySoaPreview: (opts: { partyName: string; masterId?: number; fromDate?: string; toDate?: string }) =>
    call<CounterpartySoaData>('counterpartySoaPreview', opts),
  counterpartyExportSoa: (opts: {
    partyName: string;
    masterId?: number;
    fromDate?: string;
    toDate?: string;
    format: 'docx' | 'md';
    locale?: 'zh' | 'en';
    targetPath?: string;
  }) => call<{ file: string; format: string; orderCount: number } | null>('counterpartyExportSoa', opts),
  intakeList: (filter: { status?: IntakeStatus | 'all'; q?: string } = {}) =>
    call<IntakeQueueItem[]>('intakeList', filter),
  intakePickAndEnqueue: () =>
    call<{ added: IntakeQueueItem[]; errors: { path: string; error: string }[] }>('intakePickAndEnqueue'),
  intakeEnqueuePaths: (paths: string[]) =>
    call<{ added: IntakeQueueItem[]; errors: { path: string; error: string }[] }>('intakeEnqueuePaths', paths),
  intakeEnqueueFiles: (fileIds: number[]) =>
    call<{ added: IntakeQueueItem[]; errors: { path: string; error: string }[] }>('intakeEnqueueFiles', fileIds),
  intakeUpdate: (id: number, patch: IntakeQueuePatch, rematch = false) =>
    call<IntakeQueueItem>('intakeUpdate', id, patch, rematch),
  intakeRematch: (id?: number) => call<IntakeQueueItem[]>('intakeRematch', id),
  intakeDelete: (id: number) => call<void>('intakeDelete', id),
  intakeClear: (statuses?: IntakeStatus[]) => call<number>('intakeClear', statuses),
  intakeCommit: (id: number, opts: { forceDuplicate?: boolean; applicant?: string } = {}) =>
    call<IntakeQueueItem>('intakeCommit', id, opts),
  intakeCommitBatch: (opts: { ids?: number[]; minConfidence?: number; forceDuplicate?: boolean; applicant?: string } = {}) =>
    call<{ committed: number; skipped: number; failed: number; results: { id: number; ok: boolean; message: string }[] }>('intakeCommitBatch', opts),
  intakeCommitMergedExpense: (ids: number[], opts: { title?: string; applicant?: string; forceDuplicate?: boolean } = {}) =>
    call<MergedExpenseResult>('intakeCommitMergedExpense', ids, opts),
  adminListPeople: () => call<string[]>('adminListPeople'),
  adminPersonHandover: (person: string) => call<PersonHandover>('adminPersonHandover', person),
  // ---- HR roster & lifecycle
  hrList: (filter: { q?: string; status?: string; department?: string } = {}) => call<HrEmployee[]>('hrList', filter),
  hrSave: (input: HrEmployeeInput) => call<HrEmployee>('hrSave', input),
  hrDelete: (id: number) => call<void>('hrDelete', id),
  hrChecklists: (employeeId: number, stage?: HrChecklistStage) => call<HrChecklistItem[]>('hrChecklists', employeeId, stage),
  hrToggleChecklist: (itemId: number, done?: boolean) => call<HrChecklistItem>('hrToggleChecklist', itemId, done),
  hrAddChecklist: (input: HrChecklistInput) => call<HrChecklistItem>('hrAddChecklist', input),
  hrDeleteChecklist: (itemId: number) => call<void>('hrDeleteChecklist', itemId),
  hrOffboardingPack: (employeeId: number) => call<HrOffboardingPack>('hrOffboardingPack', employeeId),
  hrSummary: () => call<HrSummary>('hrSummary'),
  hrSaveCsv: (filter: { q?: string; status?: string; department?: string } = {}) => call<{ file: string; rows: number } | null>('hrSaveCsv', filter),
  // ---- recurring commitments, fleet & compliance
  commitList: (filter: CommitmentFilter = {}) => call<Commitment[]>('commitList', filter),
  commitSave: (input: CommitmentInput) => call<Commitment>('commitSave', input),
  commitDelete: (id: number) => call<void>('commitDelete', id),
  commitLogs: (commitmentId?: number) => call<CommitmentLog[]>('commitLogs', commitmentId),
  commitComplete: (input: CompleteCommitmentInput) => call<CompleteCommitmentResult>('commitComplete', input),
  commitSummary: (todayStr?: string) => call<CommitmentsSummary>('commitSummary', todayStr),
  commitSaveCsv: (filter: CommitmentFilter = {}) => call<{ file: string; rows: number } | null>('commitSaveCsv', filter),
  // ---- expense claims & advances
  advList: (filter: AdvanceFilter = {}) => call<AdminAdvance[]>('advList', filter),
  advSave: (input: AdvanceInput) => call<AdminAdvance>('advSave', input),
  advDelete: (id: number) => call<void>('advDelete', id),
  advSettle: (id: number, amountCents: number, note?: string) => call<AdminAdvance>('advSettle', id, amountCents, note),
  expList: (filter: ExpenseFilter = {}) => call<AdminExpense[]>('expList', filter),
  expGet: (id: number) => call<AdminExpense | null>('expGet', id),
  expSave: (input: ExpenseInput) => call<AdminExpense>('expSave', input),
  expSetStatus: (id: number, status: ExpenseStatus, opts?: ExpenseStatusOpts) => call<AdminExpense>('expSetStatus', id, status, opts),
  expDelete: (id: number) => call<void>('expDelete', id),
  expSummary: (month?: string) => call<ExpenseSummary>('expSummary', month),
  expSaveCsv: (filter: ExpenseFilter = {}) => call<{ file: string; rows: number } | null>('expSaveCsv', filter),
  expCreateForm: (id: number) => call<ArchiveEntry>('expCreateForm', id),
  // ---- admin procurement & quote comparison
  reqList: (filter: RequisitionFilter = {}) => call<AdminRequisition[]>('reqList', filter),
  reqGet: (id: number) => call<AdminRequisition | null>('reqGet', id),
  reqSave: (input: RequisitionInput) => call<AdminRequisition>('reqSave', input),
  reqDelete: (id: number) => call<void>('reqDelete', id),
  reqSaveQuote: (input: RequisitionQuoteInput) => call<RequisitionQuote>('reqSaveQuote', input),
  reqDeleteQuote: (id: number) => call<void>('reqDeleteQuote', id),
  reqSelectQuote: (reqId: number, quoteId: number) => call<AdminRequisition>('reqSelectQuote', reqId, quoteId),
  reqSetStatus: (reqId: number, status: RequisitionStatus, opts?: RequisitionStatusOpts) => call<AdminRequisition>('reqSetStatus', reqId, status, opts),
  reqReceive: (reqId: number, opts: ReceiveRequisitionOpts) => call<ReceiveRequisitionResult>('reqReceive', reqId, opts),
  reqSummary: () => call<ProcurementSummary>('reqSummary'),
  reqSaveCsv: (filter: RequisitionFilter = {}) => call<{ file: string; rows: number } | null>('reqSaveCsv', filter),
  reqCreateForm: (id: number) => call<ArchiveEntry>('reqCreateForm', id),
  // ---- file mind maps
  mindmapList: () => call<MindmapSummary[]>('mindmapList'),
  mindmapGet: (id: number) => call<MindmapRecord | null>('mindmapGet', id),
  mindmapCreate: (name: string, description = '', fileIds: number[] = []) => call<MindmapRecord>('mindmapCreate', name, description, fileIds),
  mindmapSave: (id: number, patch: { name?: string; description?: string; data?: MindmapData }) => call<MindmapRecord>('mindmapSave', id, patch),
  mindmapDelete: (id: number) => call<void>('mindmapDelete', id),
  mindmapAddFiles: (id: number, fileIds: number[], parentNodeId?: string) => call<{ added: number; nodeIds: string[]; record: MindmapRecord }>('mindmapAddFiles', id, fileIds, parentNodeId),
  mindmapDetectRelations: (fileIds: number[], opts: { excludePersonal?: boolean } = {}) => call<ImplicitFileRelation[]>('mindmapDetectRelations', fileIds, opts),
  mindmapGenerate: (opts: MindmapGenerateOptions) => call<MindmapRecord>('mindmapGenerate', opts),
  mindmapSearch: (q: string, limit = 16) => call<MindmapSearchHit[]>('mindmapSearch', q, limit),
  mindmapsForFile: (fileId: number) => call<{ id: number; name: string; nodeId: string }[]>('mindmapsForFile', fileId),
  mindmapExportMd: (id: number, opts: { excludePersonal?: boolean; targetPath?: string } = {}) =>
    call<{ file: string; markdown: string } | null>('mindmapExportMd', id, opts),
  mindmapExportSvg: (id: number, svgContent: string, targetPath?: string) =>
    call<{ file: string } | null>('mindmapExportSvg', id, svgContent, targetPath),
  mindmapPlanOrganize: (id: number) =>
    call<MindmapOrganizePreview>('mindmapPlanOrganize', id),
  mindmapExecuteOrganize: (id: number, planId?: string, excludedFileIds: number[] = []) =>
    call<{ batchIds: string[]; moved: number; skipped: number; record: MindmapRecord | null }>('mindmapExecuteOrganize', id, planId, excludedFileIds),
  privacyAudit: (opts: { excludePersonal?: boolean } = {}) =>
    call<PrivacyAuditReport>('privacyAudit', opts),
  migrationChecklist: (opts: { excludePersonal?: boolean } = {}) =>
    call<MigrationChecklist>('migrationChecklist', opts),
  exportMigrationChecklist: (opts: { excludePersonal?: boolean; targetPath?: string } = {}) =>
    call<{ file: string; markdown: string } | null>('exportMigrationChecklist', opts),
  tradeDocGenerate: (orderId: string, opts: TradeDocOptions) =>
    call<TradeDocResult>('tradeDocGenerate', orderId, opts),
  adminSealPreflight: (opts: { fileId: number; orderId?: string; counterparty?: string; contractKind?: '销售合同' | '采购合同' | '' }) =>
    call<SealPreflightReport>('adminSealPreflight', opts),
  opsCalendar: (opts: { month?: string; excludePersonal?: boolean } = {}) =>
    call<OpsCalendarEvent[]>('opsCalendar', opts),
  opsCalendarExportIcs: (opts: { month?: string; excludePersonal?: boolean; targetPath?: string } = {}) =>
    call<{ file: string; count: number } | null>('opsCalendarExportIcs', opts),
  kbFromMindmapBranch: (mindmapId: number, nodeId: string) =>
    call<KbPrefill>('kbFromMindmapBranch', mindmapId, nodeId),
  deliveryPackPreview: (opts: { fileIds: number[] }) =>
    call<DeliveryPackPreview>('deliveryPackPreview', opts),
  deliveryPackExport: (opts: {
    title: string;
    recipient?: string;
    reference?: string;
    note?: string;
    fileIds: number[];
    allowSensitive?: boolean;
    targetPath?: string;
  }) => call<{ file: string; record: DeliveryPackRecord } | null>('deliveryPackExport', opts),
  deliveryPackList: () => call<DeliveryPackRecord[]>('deliveryPackList'),
  deliveryPackDelete: (id: number) => call<void>('deliveryPackDelete', id),
};

export const mediaUrl = (id: number) => `suku://app/media/${id}`;
export const thumbUrl = (id: number, v: number | string = '') => `suku://app/thumb/${id}.jpg?v=${v}`;
export const stripUrl = (id: number, v: number | string = '') => `suku://app/strip/${id}.jpg?v=${v}`;

export function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
export function fmtDate(ms: number | null | undefined, withTime = false): string {
  if (!ms) return '';
  const d = new Date(ms);
  const p = (x: number) => String(x).padStart(2, '0');
  const s = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return withTime ? `${s} ${p(d.getHours())}:${p(d.getMinutes())}` : s;
}
/** Today as YYYY-MM-DD (local time). */
export function today(): string {
  return fmtDate(Date.now());
}
export function daysText(n: number): string {
  if (getCurrentLocale() === 'en') {
    if (n < 0) return `${-n}d overdue`;
    if (n === 0) return 'Due today';
    return `In ${n}d`;
  }
  if (n < 0) return `已过期 ${-n} 天`;
  if (n === 0) return '今天到期';
  return `还有 ${n} 天`;
}
export function fmtDuration(sec: number | null | undefined): string {
  if (!sec || !Number.isFinite(sec)) return '';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const p = (x: number) => String(x).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(r)}` : `${m}:${p(r)}`;
}
