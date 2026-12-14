import type { SqlValue } from 'sql.js';
import { buildPersonHandover, csvCell, type PersonHandover } from './admin';
import { addDays, daysBetween, isYmd, ymd, type ReminderSource } from './reminders';
import type { Store } from './store';

/**
 * Employee Roster & Lifecycle HR Hub (员工花名册与入转调离全周期台账).
 * - Additive SQLite tables (`hr_employees`, `hr_checklists`) keeping SCHEMA_VERSION = 4.
 * - Auto-seeded onboarding / probation / offboarding checklists.
 * - Integrated with `reminders.ts` (30-day contract redline, probation, contract expiry & 2nd-renewal alert, checklist due dates).
 * - Links offboarding directly with `buildPersonHandover` (admin loans/SIMs/social/custodian items) and `admin_advances`.
 */

export type HrEmployeeStatus = 'probation' | 'active' | 'leaving' | 'left';
export type HrSocialSecurityStatus = 'pending' | 'enrolled' | 'stopped' | 'exempt';
export type HrChecklistStage = 'onboarding' | 'probation' | 'offboarding';

export const HR_EMPLOYEE_STATUS_LABEL: Record<HrEmployeeStatus, string> = {
  probation: '试用期',
  active: '在职',
  leaving: '离职交接中',
  left: '已离职',
};

export const HR_SOCIAL_STATUS_LABEL: Record<HrSocialSecurityStatus, string> = {
  pending: '待增员',
  enrolled: '正常参保',
  stopped: '已减员停保',
  exempt: '免缴/退休返聘',
};

export const HR_CHECKLIST_STAGE_LABEL: Record<HrChecklistStage, string> = {
  onboarding: '入职办理',
  probation: '试用转正',
  offboarding: '离职交接',
};

export const SCHEMA_HR = `
CREATE TABLE IF NOT EXISTS hr_employees (
  id INTEGER PRIMARY KEY,
  emp_code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  department TEXT DEFAULT '',
  title TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'probation',
  hire_date TEXT DEFAULT '',
  probation_end_date TEXT DEFAULT '',
  contract_start TEXT DEFAULT '',
  contract_end TEXT DEFAULT '',
  contract_count INTEGER NOT NULL DEFAULT 1,
  social_security_status TEXT NOT NULL DEFAULT 'pending',
  leave_date TEXT DEFAULT '',
  leave_reason TEXT DEFAULT '',
  id_file_id INTEGER,
  id_file_name TEXT DEFAULT '',
  contract_file_id INTEGER,
  contract_file_name TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_hr_employees_status ON hr_employees(status);
CREATE INDEX IF NOT EXISTS ix_hr_employees_dept ON hr_employees(department);
CREATE INDEX IF NOT EXISTS ix_hr_employees_id_file ON hr_employees(id_file_id);
CREATE INDEX IF NOT EXISTS ix_hr_employees_contract_file ON hr_employees(contract_file_id);
CREATE TABLE IF NOT EXISTS hr_checklists (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL,
  stage TEXT NOT NULL DEFAULT 'onboarding',
  title TEXT NOT NULL,
  owner_role TEXT DEFAULT '',
  due_date TEXT DEFAULT '',
  done INTEGER NOT NULL DEFAULT 0,
  done_at INTEGER,
  note TEXT DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_hr_checklists_emp ON hr_checklists(employee_id);
`;

export interface HrEmployee {
  id: number;
  empCode: string;
  name: string;
  department: string;
  title: string;
  phone: string;
  email: string;
  status: HrEmployeeStatus;
  hireDate: string;
  probationEndDate: string;
  contractStart: string;
  contractEnd: string;
  contractCount: number;
  socialSecurityStatus: HrSocialSecurityStatus;
  leaveDate: string;
  leaveReason: string;
  idFileId: number | null;
  idFileName: string;
  contractFileId: number | null;
  contractFileName: string;
  note: string;
  createdAt: number;
  updatedAt: number;
  /** Computed checklist progress across all stages. */
  checklistDone: number;
  checklistTotal: number;
  /** True when active/probation employee has no contract start date and no contract scan attached. */
  unsignedContract: boolean;
}

export interface HrEmployeeInput {
  id?: number;
  empCode?: string;
  name: string;
  department?: string;
  title?: string;
  phone?: string;
  email?: string;
  status?: HrEmployeeStatus;
  hireDate?: string;
  probationEndDate?: string;
  contractStart?: string;
  contractEnd?: string;
  contractCount?: number;
  socialSecurityStatus?: HrSocialSecurityStatus;
  leaveDate?: string;
  leaveReason?: string;
  idFileId?: number | null;
  contractFileId?: number | null;
  note?: string;
}

export interface HrChecklistItem {
  id: number;
  employeeId: number;
  stage: HrChecklistStage;
  title: string;
  ownerRole: string;
  dueDate: string;
  done: boolean;
  doneAt: number | null;
  note: string;
  sort: number;
}

export interface HrChecklistInput {
  employeeId: number;
  stage: HrChecklistStage;
  title: string;
  ownerRole?: string;
  dueDate?: string;
  note?: string;
}

export interface HrOpenAdvance {
  id: number;
  code: string;
  kind: string;
  purpose: string;
  amountCents: number;
  settledCents: number;
  remainingCents: number;
  currency: string;
  expectedSettleDate: string;
  status: string;
}

export interface HrOffboardingPack {
  employee: HrEmployee;
  checklists: HrChecklistItem[];
  handover: PersonHandover;
  openAdvances: HrOpenAdvance[];
  pendingChecklistCount: number;
  blockerCount: number;
  markdown: string;
}

export interface HrSummary {
  totalActive: number;
  probationCount: number;
  activeCount: number;
  leavingCount: number;
  leftCount: number;
  unsignedContractCount: number;
  expiringContractCount: number;
  socialPendingCount: number;
}

type Row = Record<string, SqlValue>;

const clean = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);

function normalizeStatus(v: unknown, fallback: HrEmployeeStatus = 'probation'): HrEmployeeStatus {
  return v === 'probation' || v === 'active' || v === 'leaving' || v === 'left' ? v : fallback;
}

function normalizeSocialStatus(v: unknown, fallback: HrSocialSecurityStatus = 'pending'): HrSocialSecurityStatus {
  return v === 'pending' || v === 'enrolled' || v === 'stopped' || v === 'exempt' ? v : fallback;
}

function normalizeStage(v: unknown, fallback: HrChecklistStage = 'onboarding'): HrChecklistStage {
  return v === 'onboarding' || v === 'probation' || v === 'offboarding' ? v : fallback;
}

function normalizeDateField(raw: unknown, label: string): string {
  const s = clean(raw, 20);
  if (!s) return '';
  if (!isYmd(s)) throw new Error(`${label}格式不正确（应为 YYYY-MM-DD，例如 2026-12-31）`);
  return s;
}

function resolveFileName(store: Store, fileId: number | null | undefined, fallback = ''): { fileId: number | null; fileName: string } {
  if (!fileId) return { fileId: null, fileName: '' };
  const row = store.get<Row>('SELECT name FROM files WHERE id = ?', [fileId]);
  if (!row) return { fileId: null, fileName: fallback };
  return { fileId: Number(fileId), fileName: String(row.name ?? '') };
}

function nextEmpCode(store: Store): string {
  const rows = store.all<{ emp_code: string }>('SELECT emp_code FROM hr_employees');
  let maxN = 0;
  for (const r of rows) {
    const m = /^EMP-(\d+)$/i.exec(String(r.emp_code ?? '').trim());
    if (m) maxN = Math.max(maxN, Number(m[1]));
  }
  return `EMP-${String(maxN + 1).padStart(3, '0')}`;
}

export function ensureHrSchema(store: Store): void {
  store.db.exec(SCHEMA_HR);
}

export function unlinkHrFiles(store: Store, fileIds: number[]): void {
  if (!fileIds.length) return;
  ensureHrSchema(store);
  const ph = fileIds.map(() => '?').join(',');
  store.run(`UPDATE hr_employees SET id_file_id = NULL WHERE id_file_id IN (${ph})`, fileIds);
  store.run(`UPDATE hr_employees SET contract_file_id = NULL WHERE contract_file_id IN (${ph})`, fileIds);
}

function seedStageChecklist(
  store: Store,
  employeeId: number,
  stage: HrChecklistStage,
  dates: { hireDate: string; probationEndDate: string; leaveDate: string },
): void {
  const existing = store.get<{ n: number }>(
    'SELECT COUNT(*) AS n FROM hr_checklists WHERE employee_id = ? AND stage = ?',
    [employeeId, stage],
  );
  if (Number(existing?.n ?? 0) > 0) return;

  const due = (base: string, offsetDays = 0) => (isYmd(base) ? addDays(base, offsetDays) : '');

  const templates: Record<HrChecklistStage, { title: string; ownerRole: string; dueDate: string }[]> = {
    onboarding: [
      { title: '身份/学历/入职登记表及原件核验留档', ownerRole: '人事', dueDate: due(dates.hireDate, 0) },
      { title: '签署书面劳动合同（入职 30 日法定红线）', ownerRole: '人事', dueDate: due(dates.hireDate, 25) },
      { title: '办理社保与公积金增员申报', ownerRole: '人事/财务', dueDate: due(dates.hireDate, 15) },
      { title: '工位门禁与电脑/工作手机等资产领用登记', ownerRole: '行政', dueDate: due(dates.hireDate, 0) },
      { title: '企业邮箱、社媒权限与密码库账号开通', ownerRole: '行政/IT', dueDate: due(dates.hireDate, 0) },
      { title: '录入月度考勤排班与薪酬档案', ownerRole: '人事/财务', dueDate: due(dates.hireDate, 3) },
    ],
    probation: [
      { title: '试用期工作述职与部门负责人转正评估', ownerRole: '部门负责人', dueDate: due(dates.probationEndDate, -14) },
      { title: '转正审批确认及调薪生效月份核定', ownerRole: '人事/总经理', dueDate: due(dates.probationEndDate, -7) },
      { title: '归档转正通知书并更新员工在职状态', ownerRole: '人事', dueDate: due(dates.probationEndDate, 0) },
    ],
    offboarding: [
      { title: '离职申请书 / 劳动合同解除协议签字归档', ownerRole: '人事', dueDate: due(dates.leaveDate, 0) },
      { title: '工作文件、客户资料与知识库交接确认', ownerRole: '部门负责人', dueDate: due(dates.leaveDate, 0) },
      { title: '归还借用物料/工作手机卡并过户社媒账号', ownerRole: '行政', dueDate: due(dates.leaveDate, 0) },
      { title: '核清差旅备用金、员工借款与待报销单据', ownerRole: '财务', dueDate: due(dates.leaveDate, 0) },
      { title: '办理社保与公积金当月减员停保', ownerRole: '人事/财务', dueDate: due(dates.leaveDate, 0) },
      { title: '结清末月考勤薪资并出具纸质离职证明', ownerRole: '人事/财务', dueDate: due(dates.leaveDate, 0) },
    ],
  };

  templates[stage].forEach((item, idx) => {
    store.run(
      'INSERT INTO hr_checklists (employee_id, stage, title, owner_role, due_date, done, done_at, note, sort) VALUES (?,?,?,?,?,0,NULL,?,?)',
      [employeeId, stage, item.title, item.ownerRole, item.dueDate, '', idx + 1],
    );
  });
}

function hydrateEmployee(r: Row, counts: Map<number, { done: number; total: number }>): HrEmployee {
  const id = Number(r.id);
  const status = normalizeStatus(r.status);
  const contractStart = String(r.contract_start ?? '');
  const contractFileId = r.contract_file_id === null || r.contract_file_id === undefined ? null : Number(r.contract_file_id);
  const c = counts.get(id) ?? { done: 0, total: 0 };
  return {
    id,
    empCode: String(r.emp_code ?? ''),
    name: String(r.name ?? ''),
    department: String(r.department ?? ''),
    title: String(r.title ?? ''),
    phone: String(r.phone ?? ''),
    email: String(r.email ?? ''),
    status,
    hireDate: String(r.hire_date ?? ''),
    probationEndDate: String(r.probation_end_date ?? ''),
    contractStart,
    contractEnd: String(r.contract_end ?? ''),
    contractCount: Math.max(0, Number(r.contract_count ?? 1)),
    socialSecurityStatus: normalizeSocialStatus(r.social_security_status),
    leaveDate: String(r.leave_date ?? ''),
    leaveReason: String(r.leave_reason ?? ''),
    idFileId: r.id_file_id === null || r.id_file_id === undefined ? null : Number(r.id_file_id),
    idFileName: String(r.id_file_name ?? ''),
    contractFileId,
    contractFileName: String(r.contract_file_name ?? ''),
    note: String(r.note ?? ''),
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
    checklistDone: c.done,
    checklistTotal: c.total,
    unsignedContract: (status === 'probation' || status === 'active') && !contractStart && contractFileId === null,
  };
}

export function listHrEmployees(
  store: Store,
  filter: { q?: string; status?: string; department?: string } = {},
): HrEmployee[] {
  ensureHrSchema(store);
  const counts = new Map<number, { done: number; total: number }>();
  for (const r of store.all<Row>(
    'SELECT employee_id, COUNT(*) AS total, SUM(CASE WHEN done = 1 THEN 1 ELSE 0 END) AS done FROM hr_checklists GROUP BY employee_id',
  )) {
    counts.set(Number(r.employee_id), { total: Number(r.total ?? 0), done: Number(r.done ?? 0) });
  }

  let rows = store.all<Row>(
    `SELECT e.*,
       COALESCE(f1.name, e.id_file_name, '') AS id_file_name,
       COALESCE(f2.name, e.contract_file_name, '') AS contract_file_name
     FROM hr_employees e
     LEFT JOIN files f1 ON f1.id = e.id_file_id
     LEFT JOIN files f2 ON f2.id = e.contract_file_id
     ORDER BY
       CASE e.status WHEN 'leaving' THEN 0 WHEN 'probation' THEN 1 WHEN 'active' THEN 2 ELSE 3 END,
       e.emp_code ASC, e.id ASC`,
  );

  let out = rows.map((r) => hydrateEmployee(r, counts));
  if (filter.status) out = out.filter((e) => e.status === filter.status);
  if (filter.department) out = out.filter((e) => e.department === filter.department);
  const q = clean(filter.q).toLowerCase();
  if (q) {
    out = out.filter((e) =>
      [e.empCode, e.name, e.department, e.title, e.phone, e.email, e.note, e.leaveReason]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }
  return out;
}

export function saveHrEmployee(store: Store, input: HrEmployeeInput): HrEmployee {
  ensureHrSchema(store);
  const name = clean(input.name, 80);
  if (!name) throw new Error('员工姓名不能为空');

  const now = Date.now();
  const hireDate = normalizeDateField(input.hireDate, '入职日期');
  const probationEndDate = normalizeDateField(input.probationEndDate, '试用期截止日');
  const contractStart = normalizeDateField(input.contractStart, '合同开始日');
  const contractEnd = normalizeDateField(input.contractEnd, '合同到期日');
  const leaveDate = normalizeDateField(input.leaveDate, '离职/最后工作日');

  const contractCount = Number.isFinite(Number(input.contractCount))
    ? Math.max(0, Math.min(20, Math.floor(Number(input.contractCount))))
    : 1;

  if (input.id) {
    const empId = input.id;
    const existing = store.get<Row>('SELECT * FROM hr_employees WHERE id = ?', [empId]);
    if (!existing) throw new Error('员工档案不存在');
    const empCode = clean(input.empCode ?? existing.emp_code, 40);
    if (!empCode) throw new Error('员工工号不能为空');
    const dup = store.get<Row>('SELECT id FROM hr_employees WHERE lower(emp_code) = lower(?) AND id <> ?', [empCode, empId]);
    if (dup) throw new Error(`工号「${empCode}」已存在，请使用其他工号`);

    const prevStatus = normalizeStatus(existing.status);
    const status = input.status !== undefined ? normalizeStatus(input.status, prevStatus) : prevStatus;
    const socialSecurityStatus = input.socialSecurityStatus !== undefined
      ? normalizeSocialStatus(input.socialSecurityStatus, normalizeSocialStatus(existing.social_security_status))
      : normalizeSocialStatus(existing.social_security_status);

    const idFile = input.idFileId === undefined
      ? { fileId: existing.id_file_id === null ? null : Number(existing.id_file_id), fileName: String(existing.id_file_name ?? '') }
      : resolveFileName(store, input.idFileId);
    const contractFile = input.contractFileId === undefined
      ? { fileId: existing.contract_file_id === null ? null : Number(existing.contract_file_id), fileName: String(existing.contract_file_name ?? '') }
      : resolveFileName(store, input.contractFileId);

    store.transaction(() => {
      store.run(
        `UPDATE hr_employees SET
          emp_code = ?, name = ?, department = ?, title = ?, phone = ?, email = ?,
          status = ?, hire_date = ?, probation_end_date = ?, contract_start = ?, contract_end = ?, contract_count = ?,
          social_security_status = ?, leave_date = ?, leave_reason = ?,
          id_file_id = ?, id_file_name = ?, contract_file_id = ?, contract_file_name = ?,
          note = ?, updated_at = ?
         WHERE id = ?`,
        [
          empCode, name,
          clean(input.department ?? existing.department, 80),
          clean(input.title ?? existing.title, 80),
          clean(input.phone ?? existing.phone, 40),
          clean(input.email ?? existing.email, 120),
          status,
          input.hireDate === undefined ? String(existing.hire_date ?? '') : hireDate,
          input.probationEndDate === undefined ? String(existing.probation_end_date ?? '') : probationEndDate,
          input.contractStart === undefined ? String(existing.contract_start ?? '') : contractStart,
          input.contractEnd === undefined ? String(existing.contract_end ?? '') : contractEnd,
          input.contractCount === undefined ? Number(existing.contract_count ?? 1) : contractCount,
          socialSecurityStatus,
          input.leaveDate === undefined ? String(existing.leave_date ?? '') : leaveDate,
          clean(input.leaveReason ?? existing.leave_reason, 200),
          idFile.fileId, idFile.fileName,
          contractFile.fileId, contractFile.fileName,
          clean(input.note ?? existing.note, 500),
          now,
          empId,
        ],
      );

      const effHire = input.hireDate === undefined ? String(existing.hire_date ?? '') : hireDate;
      const effProb = input.probationEndDate === undefined ? String(existing.probation_end_date ?? '') : probationEndDate;
      const effLeave = input.leaveDate === undefined ? String(existing.leave_date ?? '') : leaveDate;

      if (status === 'probation') {
        seedStageChecklist(store, empId, 'probation', { hireDate: effHire, probationEndDate: effProb, leaveDate: effLeave });
      }
      if (status === 'leaving') {
        seedStageChecklist(store, empId, 'offboarding', { hireDate: effHire, probationEndDate: effProb, leaveDate: effLeave });
      }
    });

    const saved = listHrEmployees(store).find((e) => e.id === empId);
    if (!saved) throw new Error('读取更新后的员工档案失败');
    return saved;
  }

  const empCode = clean(input.empCode, 40) || nextEmpCode(store);
  const dup = store.get<Row>('SELECT id FROM hr_employees WHERE lower(emp_code) = lower(?)', [empCode]);
  if (dup) throw new Error(`工号「${empCode}」已存在，请使用其他工号`);

  const status = normalizeStatus(input.status, 'probation');
  const socialSecurityStatus = normalizeSocialStatus(input.socialSecurityStatus, 'pending');
  const idFile = resolveFileName(store, input.idFileId);
  const contractFile = resolveFileName(store, input.contractFileId);

  let newId = 0;
  store.transaction(() => {
    store.run(
      `INSERT INTO hr_employees (
        emp_code, name, department, title, phone, email, status,
        hire_date, probation_end_date, contract_start, contract_end, contract_count,
        social_security_status, leave_date, leave_reason,
        id_file_id, id_file_name, contract_file_id, contract_file_name,
        note, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        empCode, name,
        clean(input.department, 80),
        clean(input.title, 80),
        clean(input.phone, 40),
        clean(input.email, 120),
        status,
        hireDate, probationEndDate, contractStart, contractEnd, contractCount,
        socialSecurityStatus, leaveDate, clean(input.leaveReason, 200),
        idFile.fileId, idFile.fileName,
        contractFile.fileId, contractFile.fileName,
        clean(input.note, 500),
        now, now,
      ],
    );
    newId = store.lastId();
    const dates = { hireDate, probationEndDate, leaveDate };
    seedStageChecklist(store, newId, 'onboarding', dates);
    if (status === 'probation') seedStageChecklist(store, newId, 'probation', dates);
    if (status === 'leaving') seedStageChecklist(store, newId, 'offboarding', dates);
  });

  const created = listHrEmployees(store).find((e) => e.id === newId);
  if (!created) throw new Error('读取新建员工档案失败');
  return created;
}

export function deleteHrEmployee(store: Store, id: number): void {
  ensureHrSchema(store);
  store.transaction(() => {
    store.run('DELETE FROM hr_checklists WHERE employee_id = ?', [id]);
    store.run('DELETE FROM hr_employees WHERE id = ?', [id]);
  });
}

function hydrateChecklist(r: Row): HrChecklistItem {
  return {
    id: Number(r.id),
    employeeId: Number(r.employee_id),
    stage: normalizeStage(r.stage),
    title: String(r.title ?? ''),
    ownerRole: String(r.owner_role ?? ''),
    dueDate: String(r.due_date ?? ''),
    done: Boolean(r.done),
    doneAt: r.done_at === null || r.done_at === undefined ? null : Number(r.done_at),
    note: String(r.note ?? ''),
    sort: Number(r.sort ?? 0),
  };
}

export function listHrChecklists(store: Store, employeeId: number, stage?: HrChecklistStage): HrChecklistItem[] {
  ensureHrSchema(store);
  const rows = stage
    ? store.all<Row>(
        'SELECT * FROM hr_checklists WHERE employee_id = ? AND stage = ? ORDER BY sort ASC, id ASC',
        [employeeId, stage],
      )
    : store.all<Row>(
        "SELECT * FROM hr_checklists WHERE employee_id = ? ORDER BY CASE stage WHEN 'onboarding' THEN 0 WHEN 'probation' THEN 1 ELSE 2 END, sort ASC, id ASC",
        [employeeId],
      );
  return rows.map(hydrateChecklist);
}

export function toggleHrChecklist(store: Store, itemId: number, done?: boolean): HrChecklistItem {
  ensureHrSchema(store);
  const row = store.get<Row>('SELECT * FROM hr_checklists WHERE id = ?', [itemId]);
  if (!row) throw new Error('清单事项不存在');
  const nextDone = done === undefined ? !Boolean(row.done) : Boolean(done);
  store.run('UPDATE hr_checklists SET done = ?, done_at = ? WHERE id = ?', [
    nextDone ? 1 : 0,
    nextDone ? Date.now() : null,
    itemId,
  ]);
  const updated = store.get<Row>('SELECT * FROM hr_checklists WHERE id = ?', [itemId]);
  return hydrateChecklist(updated!);
}

export function addHrChecklistItem(store: Store, input: HrChecklistInput): HrChecklistItem {
  ensureHrSchema(store);
  const emp = store.get<Row>('SELECT id FROM hr_employees WHERE id = ?', [input.employeeId]);
  if (!emp) throw new Error('员工档案不存在');
  const title = clean(input.title, 160);
  if (!title) throw new Error('清单事项标题不能为空');
  const stage = normalizeStage(input.stage, 'onboarding');
  const dueDate = normalizeDateField(input.dueDate, '截止日期');
  const maxSort = store.get<{ m: number }>(
    'SELECT COALESCE(MAX(sort), 0) AS m FROM hr_checklists WHERE employee_id = ? AND stage = ?',
    [input.employeeId, stage],
  );
  store.run(
    'INSERT INTO hr_checklists (employee_id, stage, title, owner_role, due_date, done, done_at, note, sort) VALUES (?,?,?,?,?,0,NULL,?,?)',
    [input.employeeId, stage, title, clean(input.ownerRole, 60), dueDate, clean(input.note, 300), Number(maxSort?.m ?? 0) + 1],
  );
  const id = store.lastId();
  const created = store.get<Row>('SELECT * FROM hr_checklists WHERE id = ?', [id]);
  return hydrateChecklist(created!);
}

export function deleteHrChecklistItem(store: Store, itemId: number): void {
  ensureHrSchema(store);
  store.run('DELETE FROM hr_checklists WHERE id = ?', [itemId]);
}

function queryOpenAdvancesForEmployee(store: Store, emp: HrEmployee): HrOpenAdvance[] {
  try {
    const hasTable = store.get<Row>("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'admin_advances'");
    if (!hasTable) return [];
    const rows = store.all<Row>(
      `SELECT id, code, kind, purpose, amount_cents, settled_cents, currency, expected_settle_date, status
       FROM admin_advances
       WHERE status IN ('open', 'partial')
         AND (
           (? <> '' AND lower(trim(emp_code)) = lower(trim(?)))
           OR lower(trim(applicant)) = lower(trim(?))
         )
       ORDER BY expected_settle_date ASC, id ASC`,
      [emp.empCode, emp.empCode, emp.name],
    );
    return rows.map((r) => {
      const amountCents = Number(r.amount_cents ?? 0);
      const settledCents = Number(r.settled_cents ?? 0);
      return {
        id: Number(r.id),
        code: String(r.code ?? ''),
        kind: String(r.kind ?? ''),
        purpose: String(r.purpose ?? ''),
        amountCents,
        settledCents,
        remainingCents: Math.max(0, amountCents - settledCents),
        currency: String(r.currency ?? 'CNY') || 'CNY',
        expectedSettleDate: String(r.expected_settle_date ?? ''),
        status: String(r.status ?? 'open'),
      };
    });
  } catch {
    return [];
  }
}

function fmtMoney(cents: number, currency = 'CNY'): string {
  const amt = (cents / 100).toFixed(2);
  return currency === 'CNY' || currency === 'RMB' ? `¥${amt}` : `${currency} ${amt}`;
}

export function getHrOffboardingPack(store: Store, employeeId: number): HrOffboardingPack {
  ensureHrSchema(store);
  const employee = listHrEmployees(store).find((e) => e.id === employeeId);
  if (!employee) throw new Error('员工档案不存在');

  const checklists = listHrChecklists(store, employeeId);
  const offboardingItems = checklists.filter((c) => c.stage === 'offboarding');
  const handover = buildPersonHandover(store, employee.name);
  const openAdvances = queryOpenAdvancesForEmployee(store, employee);
  const pendingChecklistCount = offboardingItems.filter((c) => !c.done).length;
  const blockerCount =
    handover.openLoans.length +
    handover.phones.length +
    handover.operatedAccounts.length +
    handover.custodianItems.length +
    openAdvances.length +
    pendingChecklistCount;

  const lines: string[] = [
    `# 员工离职交接核销单 — ${employee.name}（${employee.empCode}）`,
    '',
    `- 部门 / 岗位：${employee.department || '未填'} / ${employee.title || '未填'}`,
    `- 状态：${HR_EMPLOYEE_STATUS_LABEL[employee.status]} · 入职日：${employee.hireDate || '未填'} · 最后工作日：${employee.leaveDate || '未填'}`,
    `- 社保状态：${HR_SOCIAL_STATUS_LABEL[employee.socialSecurityStatus]}${employee.leaveReason ? ` · 离职原因：${employee.leaveReason}` : ''}`,
    `- 生成日期：${ymd()} · 待清理阻塞项：${blockerCount} 项`,
    '',
    `## 一、人事离职手续清单（${offboardingItems.filter((c) => c.done).length}/${offboardingItems.length} 已完成）`,
  ];
  if (!offboardingItems.length) {
    lines.push('- 尚未生成离职手续清单（将状态切换为「离职交接中」后自动生成）');
  } else {
    for (const c of offboardingItems) {
      lines.push(`- [${c.done ? 'x' : ' '}] ${c.title}${c.ownerRole ? `（负责：${c.ownerRole}）` : ''}${c.dueDate ? ` · 截止 ${c.dueDate}` : ''}`);
    }
  }

  lines.push('');
  lines.push(`## 二、未核销备用金 / 借款（${openAdvances.length} 笔）`);
  if (!openAdvances.length) {
    lines.push('- 无未核销借款或备用金');
  } else {
    for (const a of openAdvances) {
      lines.push(`- [ ] **${a.code || `#${a.id}`}** · ${a.purpose} · 未冲账 ${fmtMoney(a.remainingCents, a.currency)}${a.expectedSettleDate ? `（预计归还 ${a.expectedSettleDate}）` : ''}`);
    }
  }

  lines.push('');
  lines.push(`## 三、行政资产、手机卡与社媒账号交接`);
  lines.push(`- 未归还借用物料：${handover.openLoans.length} 笔`);
  for (const l of handover.openLoans) {
    lines.push(`  - [ ] **${l.itemName}** · 未还 ${l.remainingQty}${l.itemUnit}${l.dueDate ? `（应还 ${l.dueDate}）` : ''}`);
  }
  lines.push(`- 保管工作手机号：${handover.phones.length} 张`);
  for (const p of handover.phones) {
    lines.push(`  - [ ] **${p.phoneNumber}**${p.label ? `（${p.label}）` : ''} · 名下 ${p.accounts.length} 个社媒账号`);
  }
  if (handover.operatedAccounts.length) {
    lines.push(`- 参与运营的社媒账号：${handover.operatedAccounts.length} 个`);
    for (const a of handover.operatedAccounts) {
      lines.push(`  - [ ] 【${a.platform}】**${a.accountName}**（绑卡 ${a.phoneNumber}）`);
    }
  }
  lines.push(`- 默认保管资产/印章：${handover.custodianItems.length} 项`);
  for (const it of handover.custodianItems) {
    lines.push(`  - [ ] **${it.name}**${it.code ? `（${it.code}）` : ''} · ${it.category} · 在库 ${it.availableQty}/${it.totalQty}${it.unit}`);
  }

  lines.push('');
  lines.push('## 四、签字确认栏');
  lines.push('| 角色 | 签字 | 日期 |');
  lines.push('| --- | --- | --- |');
  lines.push('| 离职员工 | | |');
  lines.push('| 部门交接人 | | |');
  lines.push('| 行政资产验收 | | |');
  lines.push('| 财务借款核销 | | |');
  lines.push('| 人事最终确认 | | |');

  return {
    employee,
    checklists,
    handover,
    openAdvances,
    pendingChecklistCount,
    blockerCount,
    markdown: lines.join('\n'),
  };
}

export function collectHrReminders(store: Store, _today = ymd()): ReminderSource[] {
  ensureHrSchema(store);
  const out: ReminderSource[] = [];

  const empRows = store.all<Row>(
    `SELECT e.*,
       COALESCE(f2.name, e.contract_file_name, '') AS resolved_contract_name
     FROM hr_employees e
     LEFT JOIN files f2 ON f2.id = e.contract_file_id`,
  );

  for (const r of empRows) {
    const id = Number(r.id);
    const empCode = String(r.emp_code ?? '');
    const name = String(r.name ?? '');
    const dept = String(r.department ?? '');
    const status = normalizeStatus(r.status);
    const hireDate = String(r.hire_date ?? '');
    const probationEnd = String(r.probation_end_date ?? '');
    const contractStart = String(r.contract_start ?? '');
    const contractEnd = String(r.contract_end ?? '');
    const contractCount = Math.max(0, Number(r.contract_count ?? 1));
    const contractFileId = r.contract_file_id === null || r.contract_file_id === undefined ? null : Number(r.contract_file_id);
    const contractFileName = String(r.resolved_contract_name ?? '');

    if ((status === 'probation' || status === 'active') && !contractStart && contractFileId === null && isYmd(hireDate)) {
      const redlineDue = addDays(hireDate, 25);
      out.push({
        key: `hr-unsigned:${id}:${redlineDue}`,
        fileId: null,
        fileName: '',
        fieldId: null,
        fieldName: '劳动合同红线',
        reminderId: null,
        title: `待签劳动合同（30日红线）：${name}（${empCode}）`,
        dueDate: redlineDue,
        remindDays: [10, 5, 1, 0],
        note: [dept, `入职日 ${hireDate} · 须在入职 30 日内签订书面合同`].filter(Boolean).join(' · '),
      });
    }

    if (status === 'probation' && isYmd(probationEnd)) {
      out.push({
        key: `hr-probation:${id}:${probationEnd}`,
        fileId: contractFileId,
        fileName: contractFileName,
        fieldId: null,
        fieldName: '试用期转正',
        reminderId: null,
        title: `试用期转正评估：${name}（${empCode}）`,
        dueDate: probationEnd,
        remindDays: [14, 3, 1],
        note: [dept, String(r.title ?? '')].filter(Boolean).join(' · '),
      });
    }

    if ((status === 'probation' || status === 'active') && isYmd(contractEnd)) {
      const openEndedWarn = contractCount >= 2;
      out.push({
        key: `hr-contract:${id}:${contractEnd}`,
        fileId: contractFileId,
        fileName: contractFileName,
        fieldId: null,
        fieldName: '劳动合同到期',
        reminderId: null,
        title: `劳动合同到期${openEndedWarn ? '（第2次+续签·无固定期限风险）' : ''}：${name}（${empCode}）`,
        dueDate: contractEnd,
        remindDays: [45, 15, 7, 1],
        note: [dept, `已签 ${contractCount} 次合同`, openEndedWarn ? '续签须评估无固定期限合同' : ''].filter(Boolean).join(' · '),
      });
    }
  }

  const checkRows = store.all<Row>(
    `SELECT c.id, c.stage, c.title, c.owner_role, c.due_date, e.name AS emp_name, e.emp_code, e.status AS emp_status
     FROM hr_checklists c
     JOIN hr_employees e ON e.id = c.employee_id
     WHERE c.done = 0 AND c.due_date <> ''`,
  );

  for (const r of checkRows) {
    const due = String(r.due_date ?? '');
    if (!isYmd(due)) continue;
    const empStatus = normalizeStatus(r.emp_status);
    const stage = normalizeStage(r.stage);
    if (empStatus === 'left') continue;
    const stageLabel = HR_CHECKLIST_STAGE_LABEL[stage];
    const ownerRole = String(r.owner_role ?? '').trim();
    out.push({
      key: `hr-checklist:${Number(r.id)}:${due}`,
      fileId: null,
      fileName: '',
      fieldId: null,
      fieldName: '人事清单',
      reminderId: null,
      title: `${stageLabel}待办：${String(r.emp_name ?? '')}（${String(r.emp_code ?? '')}）· ${String(r.title ?? '')}`,
      dueDate: due,
      remindDays: [3, 1, 0],
      note: ownerRole ? `负责角色：${ownerRole}` : '',
    });
  }

  return out;
}

export function hrSummary(store: Store, today = ymd()): HrSummary {
  const list = listHrEmployees(store);
  let probationCount = 0;
  let activeCount = 0;
  let leavingCount = 0;
  let leftCount = 0;
  let unsignedContractCount = 0;
  let expiringContractCount = 0;
  let socialPendingCount = 0;

  for (const e of list) {
    if (e.status === 'probation') probationCount++;
    else if (e.status === 'active') activeCount++;
    else if (e.status === 'leaving') leavingCount++;
    else leftCount++;

    if (e.unsignedContract) unsignedContractCount++;
    if ((e.status === 'probation' || e.status === 'active') && isYmd(e.contractEnd) && daysBetween(today, e.contractEnd) <= 45) {
      expiringContractCount++;
    }
    if ((e.status === 'probation' || e.status === 'active') && e.socialSecurityStatus === 'pending') {
      socialPendingCount++;
    }
  }

  return {
    totalActive: probationCount + activeCount + leavingCount,
    probationCount,
    activeCount,
    leavingCount,
    leftCount,
    unsignedContractCount,
    expiringContractCount,
    socialPendingCount,
  };
}

export function exportHrRosterCsv(
  store: Store,
  filter: { q?: string; status?: string; department?: string } = {},
): string {
  const list = listHrEmployees(store, filter);
  const headers = [
    '工号', '姓名', '部门', '岗位', '状态', '手机号', '邮箱',
    '入职日期', '试用期截止日', '合同开始日', '合同到期日', '合同续签次数',
    '社保状态', '离职日期', '离职原因', '清单进度', '备注',
  ];
  const lines = [headers.map(csvCell).join(',')];
  for (const e of list) {
    lines.push([
      e.empCode,
      e.name,
      e.department,
      e.title,
      HR_EMPLOYEE_STATUS_LABEL[e.status] ?? e.status,
      e.phone,
      e.email,
      e.hireDate,
      e.probationEndDate,
      e.contractStart,
      e.contractEnd,
      e.contractCount,
      HR_SOCIAL_STATUS_LABEL[e.socialSecurityStatus] ?? e.socialSecurityStatus,
      e.leaveDate,
      e.leaveReason,
      `${e.checklistDone}/${e.checklistTotal}`,
      e.note,
    ].map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}
