import type { SqlValue } from 'sql.js';
import { adminSummary } from './admin';
import { checkDbIntegrity, listBackups } from './backup';
import type { MindmapData } from './mindmap';
import type { Store } from './store';

type Row = Record<string, SqlValue>;

export type AuditSeverity = 'high' | 'medium';
export type AuditCategory = 'secret_file' | 'api_key' | 'private_key' | 'id_card' | 'bank_card' | 'vault_unlocked';
export type AuditSource = 'file' | 'knowledge' | 'mindmap' | 'project' | 'vault';

export interface AuditFinding {
  id: string;
  severity: AuditSeverity;
  category: AuditCategory;
  source: AuditSource;
  title: string;
  location: string;
  maskedPreview: string;
  advice: string;
  fileId?: number;
  filePath?: string;
  entryId?: number;
  mindmapId?: number;
  projectId?: number;
}

export interface PrivacyAuditReport {
  scannedAt: number;
  counts: { files: number; totalFiles: number; truncatedFiles: boolean; kb: number; mindmaps: number; projects: number };
  high: number;
  medium: number;
  findings: AuditFinding[];
}

export interface MigrationCheckItem {
  id: string;
  label: string;
  status: 'ok' | 'warn';
  detail: string;
}

export interface MigrationChecklist {
  generatedAt: number;
  appVersion: string;
  dataDir: string;
  backupCount: number;
  latestBackupName: string | null;
  latestBackupAt: number | null;
  vaultExists: boolean;
  vaultUnlocked: boolean;
  vaultPath: string | null;
  roots: { id: number; label: string; path: string; mode: string; online: boolean; fileCount: number }[];
  openLoanCount: number;
  phoneCount: number;
  sealCount: number;
  auditSummary: { high: number; medium: number };
  items: MigrationCheckItem[];
}

const SECRET_EXT_RE = /\.(txt|md|doc|docx|xls|xlsx|csv|pdf|json|env|ini|cfg|conf|key|pem|p12)$/i;
const SECRET_FILE_RE = /(密码|口令|账号密码|密钥|私钥|助记词|password|passwd|secret|credential|private[_-]?key|recovery[_-]?code|\.(env|key|pem|p12)$|(?:^|\.)env(?:\.|$))/i;
const HIGH_SECRET_FILE_RE = /(\.(env|key|pem|p12)$|私钥|密钥|助记词|private[_-]?key|recovery[_-]?code|(?:^|\.)env(?:\.|$))/i;
const PEM_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g;
const API_KEY_RES = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
] as const;
const CN_ID_RE = /(^|[^\d])([1-9]\d{5}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx])(?=$|[^\d])/g;
const BANK_CTX_RE = /(卡号|银行卡|账户|储蓄卡|信用卡|打款账号|收款账号|iban|bank|card)/i;
const BANK_NUM_RE = /\b(?:\d[ -]?){15,18}\d\b/g;

export function maskSecret(raw: string): string {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= 6) return '****';
  return `${s.slice(0, 3)}****${s.slice(-3)}`;
}

export function isValidCnId18(id: string): boolean {
  if (!/^[1-9]\d{5}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/.test(id)) return false;
  const year = Number(id.slice(6, 10));
  const month = Number(id.slice(10, 12));
  const day = Number(id.slice(12, 14));
  if (year < 1920 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const codes = '10X98765432';
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(id[i]) * weights[i];
  return codes[sum % 11] === id[17].toUpperCase();
}

export function luhnValid(digits: string): boolean {
  if (!/^\d{16,19}$/.test(digits)) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export interface TextSecretHit {
  category: Exclude<AuditCategory, 'secret_file' | 'vault_unlocked'>;
  severity: AuditSeverity;
  masked: string;
}

export function scanSensitiveText(text: string): TextSecretHit[] {
  const src = String(text ?? '');
  if (!src) return [];
  const hits: TextSecretHit[] = [];
  const seen = new Set<string>();
  const push = (category: TextSecretHit['category'], severity: AuditSeverity, masked: string) => {
    const key = `${category}:${masked}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({ category, severity, masked });
  };

  for (const m of src.matchAll(PEM_KEY_RE)) {
    push('private_key', 'high', `${m[0].slice(0, 16)}****`);
  }
  for (const re of API_KEY_RES) {
    re.lastIndex = 0;
    for (const m of src.matchAll(re)) {
      push('api_key', 'high', maskSecret(m[0]));
    }
  }
  for (const m of src.matchAll(CN_ID_RE)) {
    const candidate = m[2];
    if (isValidCnId18(candidate)) push('id_card', 'medium', maskSecret(candidate));
  }
  for (const m of src.matchAll(BANK_NUM_RE)) {
    const idx = m.index ?? 0;
    const prefix = src.slice(Math.max(0, idx - 36), idx);
    if (!BANK_CTX_RE.test(prefix)) continue;
    const digits = m[0].replace(/[ -]/g, '');
    if (luhnValid(digits)) push('bank_card', 'medium', maskSecret(digits));
  }
  return hits;
}

function categoryAdvice(cat: AuditCategory): string {
  switch (cat) {
    case 'secret_file':
      return '建议把口令/密钥迁移进离线「密码保险箱 (.kdbx)」，原明文文档请确认是否需要清理或加密。';
    case 'api_key':
      return '发现疑似明文 API 密钥/令牌，建议迁移到设置页系统加密凭据或保险箱，避免随导出外泄。';
    case 'private_key':
      return '发现明文私钥块，建议改用密码保险箱或专用密钥文件保管，切勿留在看板/笔记原文中。';
    case 'id_card':
      return '包含身份证号，建议投屏时开启「投屏保护」或在导出分享时脱敏处理。';
    case 'bank_card':
      return '包含银行卡号，对外导出报价、项目报告或交接单时注意核对并脱敏。';
    case 'vault_unlocked':
      return '投屏、离开工位或交还电脑前请立即锁定密码保险箱。';
  }
}

export function runPrivacyAudit(
  store: Store,
  opts: { excludePersonal?: boolean; vaultUnlocked?: boolean; maxFindings?: number } = {},
): PrivacyAuditReport {
  const maxFindings = Math.max(10, Math.min(500, opts.maxFindings ?? 120));
  const findings: AuditFinding[] = [];
  let seq = 0;

  const add = (f: Omit<AuditFinding, 'id'>) => {
    if (findings.length >= maxFindings) return;
    findings.push({ id: `pa_${++seq}`, ...f });
  };

  if (opts.vaultUnlocked) {
    add({
      severity: 'medium',
      category: 'vault_unlocked',
      source: 'vault',
      title: '密码保险箱当前处于已解锁状态',
      location: '密码保险箱 (.kdbx)',
      maskedPreview: 'UNLOCKED',
      advice: categoryAdvice('vault_unlocked'),
    });
  }

  // 1. Files
  const totalFiles = Number(store.get<Row>('SELECT COUNT(*) AS n FROM files')?.n ?? 0);
  const files = store.all<Row>('SELECT id, name, rel_path, path FROM files ORDER BY mtime DESC LIMIT 3000');
  const truncatedFiles = totalFiles > files.length;
  for (const r of files) {
    if (findings.length >= maxFindings) break;
    const fid = Number(r.id);
    const name = String(r.name ?? '');
    const relPath = String(r.rel_path ?? '');
    const fullPath = String(r.path ?? '');
    const loc = relPath || fullPath || name;

    if (SECRET_EXT_RE.test(name) && SECRET_FILE_RE.test(name)) {
      const sev: AuditSeverity = HIGH_SECRET_FILE_RE.test(name) ? 'high' : 'medium';
      add({
        severity: sev,
        category: 'secret_file',
        source: 'file',
        title: name,
        location: loc,
        maskedPreview: sev === 'high' ? '密钥/环境明文文件' : '密码/凭据明文文件',
        advice: categoryAdvice('secret_file'),
        fileId: fid,
        filePath: fullPath || loc,
      });
    }
    for (const hit of scanSensitiveText(name)) {
      add({
        severity: hit.severity,
        category: hit.category,
        source: 'file',
        title: name,
        location: loc,
        maskedPreview: hit.masked,
        advice: categoryAdvice(hit.category),
        fileId: fid,
        filePath: fullPath || loc,
      });
    }
  }

  // 2. Knowledge Base (respects Privacy Mode)
  let kbCount = 0;
  try {
    const ownerClause = opts.excludePersonal ? " AND owner <> 'personal'" : '';
    const kbRows = store.all<Row>(`SELECT id, question, answer FROM kb_entries WHERE status = 'active'${ownerClause}`);
    kbCount = kbRows.length;
    for (const r of kbRows) {
      if (findings.length >= maxFindings) break;
      const eid = Number(r.id);
      const question = String(r.question ?? '');
      const answer = String(r.answer ?? '');
      for (const hit of scanSensitiveText(`${question}\n${answer}`)) {
        add({
          severity: hit.severity,
          category: hit.category,
          source: 'knowledge',
          title: question.slice(0, 60) || `知识条目 #${eid}`,
          location: `知识库 #${eid}`,
          maskedPreview: hit.masked,
          advice: categoryAdvice(hit.category),
          entryId: eid,
        });
      }
    }
  } catch {
    kbCount = 0;
  }

  // 3. Mind maps
  let mmCount = 0;
  try {
    const mmRows = store.all<Row>('SELECT id, name, data_json FROM mindmaps');
    mmCount = mmRows.length;
    for (const r of mmRows) {
      if (findings.length >= maxFindings) break;
      const mid = Number(r.id);
      const mname = String(r.name ?? '');
      let data: MindmapData | null = null;
      try {
        data = JSON.parse(String(r.data_json ?? '')) as MindmapData;
      } catch {
        data = null;
      }
      if (!data?.nodes) continue;
      for (const n of data.nodes) {
        if (findings.length >= maxFindings) break;
        const text = `${n.title ?? ''}\n${n.note ?? ''}`;
        for (const hit of scanSensitiveText(text)) {
          add({
            severity: hit.severity,
            category: hit.category,
            source: 'mindmap',
            title: String(n.title ?? mname).slice(0, 60),
            location: `导图「${mname}」`,
            maskedPreview: hit.masked,
            advice: categoryAdvice(hit.category),
            mindmapId: mid,
          });
        }
      }
    }
  } catch {
    mmCount = 0;
  }

  // 4. Project board cards
  let projCount = 0;
  try {
    projCount = Number(store.get<Row>('SELECT COUNT(*) AS n FROM projects')?.n ?? 0);
    const pRows = store.all<Row>(
      "SELECT p.id AS pid, p.name AS pname, i.text FROM project_items i JOIN projects p ON p.id = i.project_id WHERE i.text <> '' LIMIT 1500",
    );
    for (const r of pRows) {
      if (findings.length >= maxFindings) break;
      const pid = Number(r.pid);
      const pname = String(r.pname ?? '');
      const text = String(r.text ?? '');
      for (const hit of scanSensitiveText(text)) {
        add({
          severity: hit.severity,
          category: hit.category,
          source: 'project',
          title: text.split(/\r?\n/)[0]?.slice(0, 60) || pname,
          location: `看板「${pname}」`,
          maskedPreview: hit.masked,
          advice: categoryAdvice(hit.category),
          projectId: pid,
        });
      }
    }
  } catch {
    projCount = 0;
  }

  findings.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'high' ? -1 : 1));
  const high = findings.filter((f) => f.severity === 'high').length;
  const medium = findings.filter((f) => f.severity === 'medium').length;

  return {
    scannedAt: Date.now(),
    counts: { files: files.length, totalFiles, truncatedFiles, kb: kbCount, mindmaps: mmCount, projects: projCount },
    high,
    medium,
    findings,
  };
}

export function buildMigrationChecklist(
  store: Store,
  ctx: {
    appVersion: string;
    dataDir: string;
    backupsDir: string;
    vaultExists: boolean;
    vaultUnlocked: boolean;
    vaultPath: string | null;
    excludePersonal?: boolean;
  },
): MigrationChecklist {
  const now = Date.now();
  const integrity = checkDbIntegrity(store);
  const backups = listBackups(ctx.backupsDir);
  const latest = backups[0] ?? null;
  const roots = store.listRoots().map((r) => ({
    id: r.id,
    label: r.label,
    path: r.path,
    mode: r.mode,
    online: r.online,
    fileCount: r.fileCount ?? 0,
  }));

  let adminStats = { openLoanCount: 0, phoneCount: 0, sealCount: 0 };
  try {
    const s = adminSummary(store);
    adminStats = { openLoanCount: s.openLoanCount, phoneCount: s.phoneCount, sealCount: s.sealCount };
  } catch {
    /* ignore if minimal test store lacks admin tables */
  }

  const audit = runPrivacyAudit(store, {
    excludePersonal: ctx.excludePersonal,
    vaultUnlocked: ctx.vaultUnlocked,
  });

  const backupAgeHours = latest ? (now - (latest.at || latest.mtime)) / 3600000 : Infinity;
  const offlineRoots = roots.filter((r) => !r.online);

  const items: MigrationCheckItem[] = [
    {
      id: 'db',
      label: '数据库完整性校验',
      status: integrity.ok ? 'ok' : 'warn',
      detail: integrity.ok
        ? `校验通过 · ${integrity.tables} 张表 · ${integrity.files} 个文件`
        : `发现异常：${integrity.details}`,
    },
    {
      id: 'backup',
      label: '最新自动备份新鲜度',
      status: latest && backupAgeHours <= 24 ? 'ok' : 'warn',
      detail: latest
        ? `${latest.name}（共 ${backups.length} 份，距今 ${Math.max(0, Math.round(backupAgeHours))} 小时）`
        : '尚无自动备份，换机前请点「立即备份」或「导出备份」',
    },
    {
      id: 'vault',
      label: '密码保险箱 (.kdbx) 独立拷贝',
      status: ctx.vaultUnlocked ? 'warn' : 'ok',
      detail: ctx.vaultExists
        ? `${ctx.vaultUnlocked ? '当前已解锁（交还前请先锁定）；' : '已锁定；'}.kdbx 与主密码不进数据库备份，换机需单独拷贝：${ctx.vaultPath}`
        : '未创建密码保险箱；如有 AI API Key 仅存本机系统加密，换机需重新输入',
    },
    {
      id: 'roots',
      label: `关联文件夹盘符清单（${roots.length} 个）`,
      status: offlineRoots.length === 0 ? 'ok' : 'warn',
      detail: offlineRoots.length
        ? `有 ${offlineRoots.length} 个目录当前离线，恢复备份后请在设置页「重新定位」`
        : roots.length
          ? '全部目录在线；换机恢复备份后可一键「重新定位」保留全部标签与字段'
          : '暂无已关联文件夹',
    },
    {
      id: 'admin',
      label: '还电脑 / 交接行政核对',
      status: adminStats.openLoanCount === 0 ? 'ok' : 'warn',
      detail: `待归还借用 ${adminStats.openLoanCount} 笔 · 保管手机号 ${adminStats.phoneCount} 张 · 印章 ${adminStats.sealCount} 枚`,
    },
    {
      id: 'privacy',
      label: '敏感信息与明文凭据体检',
      status: audit.high === 0 && audit.medium === 0 ? 'ok' : 'warn',
      detail:
        audit.high + audit.medium === 0
          ? `未发现明文密钥、口令文件或高风险信息（${audit.counts.truncatedFiles ? `抽检最近 ${audit.counts.files}/${audit.counts.totalFiles} 文件` : `扫描 ${audit.counts.files} 文件`} / ${audit.counts.kb} 知识）`
          : `发现 ${audit.high} 项高风险 · ${audit.medium} 项提示（清单已自动脱敏，请在下方逐项核实）${audit.counts.truncatedFiles ? `；注：文件过多仅抽检最近 ${audit.counts.files}/${audit.counts.totalFiles} 个` : ''}`,
    },
  ];

  return {
    generatedAt: now,
    appVersion: ctx.appVersion,
    dataDir: ctx.dataDir,
    backupCount: backups.length,
    latestBackupName: latest?.name ?? null,
    latestBackupAt: latest ? latest.at || latest.mtime : null,
    vaultExists: ctx.vaultExists,
    vaultUnlocked: ctx.vaultUnlocked,
    vaultPath: ctx.vaultPath,
    roots,
    ...adminStats,
    auditSummary: { high: audit.high, medium: audit.medium },
    items,
  };
}

export function formatMigrationChecklistMarkdown(
  checklist: MigrationChecklist,
  audit: PrivacyAuditReport,
  backupSha256?: string,
): string {
  const dt = new Date(checklist.generatedAt);
  const stampStr = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  const lines: string[] = [
    '# Vektor · 换电脑迁移与还电脑检查单',
    '',
    `- 生成时间：${stampStr}`,
    `- 软件版本：v${checklist.appVersion}`,
    `- 数据目录：\`${checklist.dataDir}\``,
    ...(checklist.latestBackupName
      ? [`- 最近备份：\`${checklist.latestBackupName}\`${backupSha256 ? `（SHA-256: \`${backupSha256}\`）` : ''}`]
      : ['- 最近备份：暂无']),
    '',
    '## 1. 检查项清单',
    '',
    ...checklist.items.map((it) => `- [${it.status === 'ok' ? 'x' : ' '}] **${it.label}**：${it.detail}`),
    '',
    '## 2. 已关联文件夹（新电脑恢复后对照「重新定位」）',
    '',
  ];

  if (!checklist.roots.length) {
    lines.push('- （暂无已关联文件夹）');
  } else {
    lines.push('| 名称 | 原电脑路径 | 模式 | 在线 | 文件数 |', '| --- | --- | --- | --- | --- |');
    for (const r of checklist.roots) {
      lines.push(`| ${r.label} | \`${r.path}\` | ${r.mode} | ${r.online ? '在线' : '离线'} | ${r.fileCount} |`);
    }
  }

  lines.push('', '## 3. 敏感信息体检结果（所有凭据均已脱敏）', '');
  if (audit.counts.truncatedFiles) {
    lines.push(`> 注意：文件库共 ${audit.counts.totalFiles} 个已索引文件，本次体检抽检最近修改的 ${audit.counts.files} 个文件名，并全量扫描知识库、思维导图与看板文本。`, '');
  }
  if (!audit.findings.length) {
    lines.push('- 本次扫描未发现高风险明文密钥或待处理敏感项。');
  } else {
    lines.push('| 级别 | 来源 | 对象 | 脱敏摘要 | 处理建议 |', '| --- | --- | --- | --- | --- |');
    for (const f of audit.findings) {
      lines.push(`| ${f.severity === 'high' ? '高风险' : '提示'} | ${f.location} | ${f.title} | \`${f.maskedPreview}\` | ${f.advice} |`);
    }
  }

  lines.push(
    '',
    '## 4. 换机 / 还电脑操作步骤',
    '',
    '1. 导出 `.sukubak` 备份包并拷贝需要迁移的原文件夹；若使用密码保险箱，同步拷贝 `.kdbx` 文件（主密码需人工保管）。',
    '2. 在新电脑安装并打开 Vektor，进入「设置 → 数据与备份 → 从备份恢复…」。',
    '3. 若盘符或目录路径变化，在「设置 → 文件夹」对每个目录点一次「重新定位」，即可保留全部标签、字段、知识库与导图。',
    '4. 若是还电脑或离职交接：确认待归还借用已清零、保险箱已锁定、并在「按人交接清单」核对工作手机号与公章权限。',
    '',
  );

  return lines.join('\n');
}
