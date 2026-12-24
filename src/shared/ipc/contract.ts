/**
 * Cross-process IPC Contract & Security Policy Registry.
 *
 * Replaces fragile prototype blacklisting with an explicit, auditable whitelist
 * shared across Main (`ipcMain`), Preload (`contextBridge`), Renderer (`api.ts`),
 * and architectural verification (`scripts/check-arch.mjs`).
 */

export type IpcDomain =
  | 'files'
  | 'organize'
  | 'backup'
  | 'reminders'
  | 'rules'
  | 'ops'
  | 'publish'
  | 'content'
  | 'vault'
  | 'clue'
  | 'ai'
  | 'knowledge'
  | 'system'
  | 'projects'
  | 'mindmap'
  | 'lattice'
  | 'attendance'
  | 'office'
  | 'trade'
  | 'invoices'
  | 'intake'
  | 'forms'
  | 'admin'
  | 'counterparties'
  | 'hr'
  | 'commitments'
  | 'expenses'
  | 'procurement'
  | 'delivery';

export type IpcOperationKind = 'query' | 'mutation';

/**
 * Privacy Mode enforcement policy at the IPC boundary:
 * - `'allow'`: Allowed in Privacy Mode (non-sensitive or already handles masking/filtering internally).
 * - `'block'`: Rejected with a clear error when Privacy Mode is enabled.
 * - `'empty-array'`: Returns `[]` without hitting underlying sensitive tables when Privacy Mode is enabled.
 * - `'null'`: Returns `null` when Privacy Mode is enabled.
 */
export type IpcPrivacyPolicy = 'allow' | 'block' | 'empty-array' | 'null';

export interface IpcMethodSpec {
  domain: IpcDomain;
  kind: IpcOperationKind;
  privacy: IpcPrivacyPolicy;
  privacyLabel?: string;
}

const q = (domain: IpcDomain, privacy: IpcPrivacyPolicy = 'allow', privacyLabel?: string): IpcMethodSpec => ({
  domain,
  kind: 'query',
  privacy,
  ...(privacyLabel ? { privacyLabel } : {}),
});

const m = (domain: IpcDomain, privacy: IpcPrivacyPolicy = 'allow', privacyLabel?: string): IpcMethodSpec => ({
  domain,
  kind: 'mutation',
  privacy,
  ...(privacyLabel ? { privacyLabel } : {}),
});

export const IPC_CONTRACT = {
  // ---- Core file index, tags, fields, versions & search
  getState: q('files'),
  query: q('files'),
  getFile: q('files'),
  fileIdsByPaths: q('files'),
  pickFolder: m('files'),
  addRoot: m('files'),
  setRootMode: m('files'),
  removeRoot: m('files'),
  relocateRoot: m('files'),
  rescan: m('files'),
  inboxFromPath: m('files'),
  setCategory: m('files'),
  acceptSuggestedCategory: m('files'),
  acceptSuggestions: m('files'),
  dismissSuggestion: m('files'),
  addTags: m('files'),
  removeTags: m('files'),
  updateTag: m('files'),
  createTag: m('files'),
  mergeTags: m('files'),
  deleteTag: m('files'),
  setFieldValue: m('files'),
  setNote: m('files'),
  setFavorite: m('files'),
  upsertField: m('files'),
  fieldUsage: q('files'),
  deleteField: m('files'),
  saveConfig: m('system'),
  defaultRules: q('organize'),
  renderExample: q('organize'),
  saveSmartFolder: m('files'),
  deleteSmartFolder: m('files'),
  versionProposals: q('files'),
  confirmProposal: m('files'),
  dismissProposal: m('files'),
  createVersionGroup: m('files'),
  setCurrentVersion: m('files'),
  setVersionMeta: m('files'),
  removeFromGroup: m('files'),
  duplicates: q('files'),
  confirmDuplicates: m('files'),
  snapshotMeta: q('files'),
  restoreMeta: m('files'),
  thumbJobs: q('files'),
  saveThumb: m('files'),
  openFile: m('files'),
  showInFolder: m('files'),
  openDataDir: m('system'),
  openPath: m('system'),
  showPathInFolder: m('system'),
  revealPath: m('system'),
  openUrl: m('system'),
  copyText: m('system'),

  // ---- File organization & batches
  previewOrganize: q('organize'),
  executeOrganize: m('organize'),
  listBatches: q('organize'),
  getBatch: q('organize'),
  undoOrganize: m('organize'),

  // ---- Backups, DB integrity & privacy/migration audit
  listAutoBackups: q('backup'),
  backupNow: m('backup'),
  exportBackup: m('backup'),
  restoreBackupFile: m('backup'),
  importBackup: m('backup'),
  dbIntegrityCheck: q('backup'),
  privacyAudit: q('backup'),
  migrationChecklist: q('backup'),
  exportMigrationChecklist: m('backup'),

  // ---- Dashboard, daily summary, worklog & onboarding
  dashboard: q('system'),
  driveSpace: q('system'),
  dailySummary: q('system'),
  worklog: q('system'),
  worklogReport: q('system'),
  exportWorklogReport: m('system'),
  onboardingTemplates: q('system'),
  onboardingQuickFolders: q('system'),
  onboardingPreview: q('system'),
  onboardingApply: m('system'),

  // ---- Desktop shell, privacy toggle & quick search
  setPrivacyMode: m('system'),
  quickSearch: q('system'),
  quickSearchShow: m('system'),
  quickSearchHide: m('system'),
  quickSearchToggle: m('system'),
  quickSearchStatus: q('system'),
  quickSearchOpenKb: m('system'),
  quickSearchOpenFileInApp: m('system'),
  shellMenuStatus: q('system'),
  setShellMenuEnabled: m('system'),
  loginItemStatus: q('system'),
  setLoginItemEnabled: m('system'),

  // ---- Reminders & unified operations calendar
  reminders: q('reminders'),
  remindersForFile: q('reminders'),
  reminderDone: m('reminders'),
  reminderReopen: m('reminders'),
  reminderSnooze: m('reminders'),
  addReminder: m('reminders'),
  deleteReminder: m('reminders'),
  dailyCheck: m('reminders'),
  opsCalendar: q('ops'),
  opsCalendarExportIcs: m('ops'),

  // ---- Zero-cloud verifiable delivery packs
  deliveryPackPreview: q('delivery'),
  deliveryPackExport: m('delivery'),
  deliveryPackList: q('delivery'),
  deliveryPackDelete: m('delivery'),

  // ---- File automation rules & cross-module Ops Triggers
  listRules: q('rules'),
  saveRule: m('rules'),
  deleteRule: m('rules'),
  setRuleEnabled: m('rules'),
  dryRunRule: q('rules'),
  applyRule: m('rules'),
  ruleLog: q('rules'),
  undoRuleLog: m('rules'),
  ruleTemplates: q('rules'),
  organizeQueue: q('rules'),
  clearOrganizeQueue: m('rules'),
  opsRuleTemplates: q('ops'),
  opsRuleList: q('ops'),
  opsRuleSave: m('ops'),
  opsRuleSetEnabled: m('ops'),
  opsRuleDelete: m('ops'),
  opsRuleDryRun: q('ops'),
  opsRuleRun: m('ops'),
  opsRuleRuns: q('ops'),
  opsRuleUndo: m('ops'),

  // ---- Social publishing
  listPublish: q('publish'),
  savePublish: m('publish'),
  savePublishBatch: m('publish'),
  setPublishStatus: m('publish'),
  setPublishDate: m('publish'),
  deletePublish: m('publish'),
  calendarMonth: q('publish'),
  staleSocialAccounts: q('publish'),

  // ---- Document text extraction & OCR worker pipeline
  setRootContentMode: m('content'),
  contentStatus: q('content'),
  pauseContent: m('content'),
  kickContent: m('content'),
  contentJobs: q('content'),
  saveContentResult: m('content'),
  getFileText: q('content'),
  boardFileTextState: q('content'),
  retryBoardText: m('content'),
  redoContent: m('content'),
  retryFailedContent: m('content'),
  previewText: q('content'),
  previewDocText: q('content'),
  previewTable: q('content'),

  // ---- KeePass (.kdbx) password vault (sensitive in Privacy Mode except status/locking/utilities)
  vaultStatus: q('vault'),
  vaultLock: m('vault'),
  vaultTouch: m('vault'),
  clearClipboard: m('vault'),
  vaultGenerate: q('vault'),
  vaultStrength: q('vault'),
  vaultPickFile: m('vault', 'block', '密码保险箱'),
  vaultCreate: m('vault', 'block', '密码保险箱'),
  vaultOpen: m('vault', 'block', '密码保险箱'),
  vaultList: q('vault', 'empty-array', '密码保险箱'),
  vaultGet: q('vault', 'block', '密码保险箱'),
  vaultReveal: q('vault', 'block', '密码保险箱'),
  vaultSave: m('vault', 'block', '密码保险箱'),
  vaultDelete: m('vault', 'block', '密码保险箱'),
  vaultChangeMaster: m('vault', 'block', '密码保险箱'),
  vaultCopy: m('vault', 'block', '密码保险箱'),
  vaultForFile: q('vault', 'empty-array', '密码保险箱'),

  // ---- Clue Wall & AI engine
  clueConfig: q('clue'),
  clueSaveSettings: m('clue'),
  clueCurrentRevision: q('clue'),
  clueRun: m('clue'),
  clueJob: q('clue'),
  clueCancel: m('clue'),
  clueAcknowledged: m('clue'),
  clueFolderPending: q('clue'),
  aiStatus: q('ai'),
  aiSaveConfig: m('ai'),
  aiSetKey: m('ai'),
  aiClearKey: m('ai'),
  aiTest: m('ai'),
  aiListModels: q('ai'),
  aiFileAnalyzePreview: q('ai'),
  aiAnalyzeFiles: m('ai'),
  aiApplyFileAnalyses: m('ai'),
  aiPreview: q('ai'),
  aiRun: m('ai'),
  aiCancel: m('ai'),

  // ---- Cited Knowledge Base (handles personal exclusion internally)
  kbList: q('knowledge'),
  kbGet: q('knowledge'),
  kbSave: m('knowledge'),
  kbDelete: m('knowledge'),
  kbConfirm: m('knowledge'),
  kbUseLatest: m('knowledge'),
  kbForFile: q('knowledge'),
  kbAddType: m('knowledge'),
  kbRemoveType: m('knowledge'),
  kbDraftConfirm: m('knowledge'),
  kbSourceDiff: q('knowledge'),
  kbAiReconcile: m('knowledge'),
  kbAsk: q('knowledge'),
  kbAiAnswer: m('knowledge'),
  kbDraftScope: q('knowledge'),
  kbAiDraft: m('knowledge'),
  kbExportPreview: q('knowledge'),
  kbExport: m('knowledge'),
  kbFromCards: q('knowledge'),
  kbFromMindmapBranch: q('knowledge'),
  kbFromText: q('knowledge'),
  kbAddToProject: m('knowledge'),
  projectsForEntry: q('knowledge'),
  kbQuick: m('knowledge'),

  // ---- Projects, Decision Canvas & Lattice
  listProjects: q('projects'),
  allProjects: q('projects'),
  getProject: q('projects'),
  decisionAgenda: q('projects'),
  recheckOrder: m('projects'),
  recordOrderChoice: m('projects'),
  saveComparison: m('projects'),
  previewOrderCard: q('projects'),
  postOrderCard: m('projects'),
  createProject: m('projects'),
  updateProject: m('projects'),
  archiveProject: m('projects'),
  deleteProject: m('projects'),
  getBoard: q('projects'),
  saveBoard: m('projects'),
  decisionGet: q('projects'),
  decisionChange: m('projects'),
  decisionSimilar: q('projects'),
  decisionReviewSummary: q('projects'),
  decisionReviewExport: m('projects'),
  decisionReviewImport: m('projects'),
  decisionReopen: m('projects'),
  decisionExport: m('projects'),
  saveViewport: m('projects'),
  addToProject: m('projects'),
  projectsForFile: q('projects'),
  getProjectNote: q('projects'),
  saveProjectNote: m('projects'),
  noteFiles: q('projects'),
  searchProjects: q('projects'),
  previewProjectShare: q('projects'),
  previewShareDiagram: m('projects'),
  discardShareDiagram: m('projects'),
  saveProjectShare: m('projects'),
  exportProject: m('projects'),
  boardHarvestAnalyze: m('projects'),
  boardHarvestApply: m('projects'),
  boardAnalyzeRelation: m('projects'),
  boardAnalyzeSynthesis: m('projects'),
  boardDiscoverConnections: m('projects'),
  boardPromoteCardPrefill: q('projects'),
  boardUpdateItemMeta: m('projects'),
  projectTemplates: m('projects'),
  lineRules: m('projects'),
  ledgerSettings: m('projects'),
  projectReviewFocus: m('projects'),
  projectScheduleDecision: m('projects'),
  projectDeadlineLimit: m('projects'),
  projectBudgetLimit: m('projects'),
  latticeFileRecovery: m('lattice'),
  latticeFileCheck: q('lattice'),
  latticeFileValues: q('lattice'),
  latticeFileDates: q('lattice'),
  latticePreview: q('lattice'),
  latticeRun: m('lattice'),
  latticeRevoke: m('lattice'),
  latticeReview: m('lattice'),

  // ---- File Mind Maps
  mindmapList: q('mindmap'),
  mindmapGet: q('mindmap'),
  mindmapCreate: m('mindmap'),
  mindmapSave: m('mindmap'),
  mindmapDelete: m('mindmap'),
  mindmapAddFiles: m('mindmap'),
  mindmapDetectRelations: q('mindmap'),
  mindmapGenerate: m('mindmap'),
  mindmapSearch: q('mindmap'),
  mindmapExportMd: m('mindmap'),
  mindmapExportSvg: m('mindmap'),
  mindmapsForFile: q('mindmap'),
  mindmapPlanOrganize: m('mindmap'),
  mindmapExecuteOrganize: m('mindmap'),

  // ---- Attendance & Payroll (sensitive in Privacy Mode)
  attendanceMonth: m('attendance', 'block', '考勤与薪资核算'),
  attendanceCarryFixedPay: m('attendance', 'block', '考勤与薪资核算'),
  payrollSaveCsv: m('attendance', 'block', '考勤与薪资核算'),
  chooseOfficeSheet: m('office'),
  listOfficeSheets: q('office'),
  officeSheets: q('office'),

  // ---- Office contracts, tasks & forms
  officeContracts: q('office'),
  officeOpenContract: m('office'),
  officeRevealReport: m('office'),
  officeDecisionProjects: q('office'),
  runOfficeSkill: m('office'),
  officeTasks: q('office'),
  officeTaskAdvice: m('office'),
  formCompanies: q('forms'),
  formSaveCompany: m('forms'),
  formImportText: m('forms'),
  formGenerate: m('forms'),
  formArchive: m('forms'),
  formSignPayment: m('forms'),
  formEntries: q('forms'),
  formRead: q('forms'),
  formLocate: m('forms'),
  formSaveCopy: m('forms'),

  // ---- Trade orders & foreign-trade documents (sensitive in Privacy Mode)
  tradeLink: q('trade', 'null', '贸易业务台账'),
  saleContracts: q('trade', 'empty-array', '贸易业务台账'),
  saleContractGenerate: m('trade', 'block', '贸易业务台账'),
  tradeDocGenerate: m('trade', 'block', '贸易业务台账'),
  tradeContracts: q('trade', 'empty-array', '贸易业务台账'),
  purchaseContractGenerate: m('trade', 'block', '贸易业务台账'),
  customerLog: m('trade', 'block', '客户跟进与贸易台账'),
  tradeList: q('trade', 'empty-array', '贸易业务台账'),
  tradeSave: m('trade', 'block', '贸易业务台账'),
  tradeTransfer: m('trade', 'block', '贸易业务台账'),
  tradeVoid: m('trade', 'block', '贸易业务台账'),
  tradeReturn: m('trade', 'block', '贸易业务台账'),
  tradeRequest: m('trade', 'block', '贸易业务台账'),
  tradeAttach: m('trade', 'block', '贸易业务台账'),
  tradeFileKind: m('trade', 'block', '贸易业务台账'),
  tradeOpenFile: m('trade', 'block', '贸易业务台账'),
  tradeExport: m('trade', 'block', '贸易业务台账'),
  tradeExtract: m('trade', 'block', '贸易业务台账'),
  tradeCases: q('trade', 'empty-array', '贸易业务台账'),
  tradeDecisionForm: m('trade', 'block', '贸易业务台账'),

  // ---- Invoice archive (sensitive in Privacy Mode)
  invoiceList: q('invoices'),
  invoiceDelete: m('invoices', 'block', '发票档案库'),
  invoiceSaveCsv: m('invoices', 'block', '发票档案库'),
  invoiceImport: m('invoices', 'block', '发票档案库'),
  invoiceCorrect: m('invoices', 'block', '发票档案库'),
  invoiceLocate: m('invoices', 'block', '发票档案库'),
  invoiceChooseRoot: m('invoices', 'block', '发票档案库'),

  // ---- Batch Document Intake Queue (sensitive in Privacy Mode)
  intakeList: q('intake', 'empty-array', '财务单据入账队列'),
  intakePickAndEnqueue: m('intake', 'block', '财务单据入账队列'),
  intakeEnqueuePaths: m('intake', 'block', '财务单据入账队列'),
  intakeEnqueueFiles: m('intake', 'block', '财务单据入账队列'),
  intakeUpdate: m('intake', 'block', '财务单据入账队列'),
  intakeRematch: m('intake', 'block', '财务单据入账队列'),
  intakeDelete: m('intake', 'block', '财务单据入账队列'),
  intakeClear: m('intake', 'block', '财务单据入账队列'),
  intakeCommit: m('intake', 'block', '财务单据入账队列'),
  intakeCommitBatch: m('intake', 'block', '财务单据入账队列'),
  intakeCommitMergedExpense: m('intake', 'block', '财务单据入账队列'),

  // ---- Administrative Registry, Seals & Work Phones
  adminSummary: q('admin'),
  adminListItems: q('admin'),
  adminSaveItem: m('admin'),
  adminDeleteItem: m('admin'),
  adminListLogs: q('admin'),
  adminCheckoutItem: m('admin'),
  adminReturnLoan: m('admin'),
  adminRestockItem: m('admin'),
  adminAdjustItem: m('admin'),
  adminRecordSeal: m('admin'),
  adminBatchCheckout: m('admin'),
  adminBatchReturn: m('admin'),
  adminExportSealLedger: q('admin'),
  adminExportSealLedgerCsv: q('admin'),
  adminExportItemsCsv: q('admin'),
  adminSaveCsv: m('admin'),
  adminPickImageFile: m('admin'),
  adminPickStampFile: m('admin'),
  adminApplySeal: m('admin'),
  adminSealPreflight: q('admin'),
  adminVerifySealFile: q('admin'),
  adminPickAndVerifySealFile: m('admin'),
  adminListPhones: q('admin'),
  adminSavePhone: m('admin'),
  adminDeletePhone: m('admin'),
  adminSaveSocialAccount: m('admin'),
  adminDeleteSocialAccount: m('admin'),
  adminSocialSuggestions: q('admin'),
  adminUpdateSample: m('admin'),
  adminCounterparties: q('admin'),
  adminListPeople: q('admin'),
  adminPersonHandover: q('admin'),

  // ---- Counterparty CRM/SRM Hub & SOA (masks bank/phone & hides ledgers in Privacy Mode)
  counterpartyList: q('counterparties'),
  counterpartySave: m('counterparties', 'block', '往来单位主档变更'),
  counterpartyDelete: m('counterparties', 'block', '往来单位主档变更'),
  counterpartyMergeAlias: m('counterparties', 'block', '往来单位主档变更'),
  counterpartyBillingText: q('counterparties'),
  counterpartySoaPreview: q('counterparties'),
  counterpartyExportSoa: m('counterparties'),

  // ---- HR Roster & Lifecycle (sensitive in Privacy Mode)
  hrList: q('hr', 'empty-array', '人事花名册'),
  hrSave: m('hr', 'block', '人事花名册'),
  hrDelete: m('hr', 'block', '人事花名册'),
  hrChecklists: q('hr', 'empty-array', '人事入转调离清单'),
  hrToggleChecklist: m('hr', 'block', '人事入转调离清单'),
  hrAddChecklist: m('hr', 'block', '人事入转调离清单'),
  hrDeleteChecklist: m('hr', 'block', '人事入转调离清单'),
  hrOffboardingPack: q('hr', 'block', '人事离职交接包'),
  hrSummary: q('hr'),
  hrSaveCsv: m('hr', 'block', '人事花名册'),

  // ---- Recurring Commitments, Fleet & Compliance
  commitList: q('commitments'),
  commitSave: m('commitments'),
  commitDelete: m('commitments'),
  commitLogs: q('commitments'),
  commitComplete: m('commitments'),
  commitSummary: q('commitments'),
  commitSaveCsv: m('commitments'),

  // ---- Expense Claims & Cash Advances (sensitive in Privacy Mode)
  advList: q('expenses', 'empty-array', '备用金与借款台账'),
  advSave: m('expenses', 'block', '备用金与借款台账'),
  advDelete: m('expenses', 'block', '备用金与借款台账'),
  advSettle: m('expenses', 'block', '备用金与借款台账'),
  expList: q('expenses', 'empty-array', '费用报销台账'),
  expGet: q('expenses', 'null', '费用报销台账'),
  expSave: m('expenses', 'block', '费用报销台账'),
  expSetStatus: m('expenses', 'block', '费用报销台账'),
  expDelete: m('expenses', 'block', '费用报销台账'),
  expSummary: q('expenses'),
  expSaveCsv: m('expenses', 'block', '费用报销台账'),
  expCreateForm: m('expenses', 'block', '费用报销台账'),

  // ---- Admin Procurement & Quote Comparison
  reqList: q('procurement'),
  reqGet: q('procurement'),
  reqSave: m('procurement'),
  reqDelete: m('procurement'),
  reqSaveQuote: m('procurement'),
  reqDeleteQuote: m('procurement'),
  reqSelectQuote: m('procurement'),
  reqSetStatus: m('procurement'),
  reqReceive: m('procurement'),
  reqSummary: q('procurement'),
  reqSaveCsv: m('procurement'),
  reqCreateForm: m('procurement'),
} as const satisfies Record<string, IpcMethodSpec>;

export type IpcMethodName = keyof typeof IPC_CONTRACT;

export const ALLOWED_IPC_METHODS: ReadonlySet<string> = new Set(Object.keys(IPC_CONTRACT));

export function isAllowedIpcMethod(method: string): method is IpcMethodName {
  return ALLOWED_IPC_METHODS.has(method);
}

export function getIpcMethodSpec(method: string): IpcMethodSpec | undefined {
  return isAllowedIpcMethod(method) ? IPC_CONTRACT[method] : undefined;
}
