import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { Store } from './store';

export interface BackupFile {
  format: 'suku-backup';
  version: 1;
  createdAt: number;
  app: string;
  /** Complete SQLite database, including projects, their boards and their board appearance, as base64. */
  db: string;
}

export interface AutoBackupOptions {
  lastAt?: number;
  now?: number;
  keep?: number;
  maxCopies?: number;
  minIntervalHours?: number;
  force?: boolean;
}

export interface DbIntegrityResult {
  ok: boolean;
  details: string;
  tables: number;
  files: number;
  bytes: number;
}

const AUTO_BACKUP_PREFIX = 'Vektor自动备份-';
const AUTO_BACKUP_PREFIXES = ['Vektor自动备份-', '文枢自动备份-', '素库自动备份-'] as const;

export function makeBackup(dbBytes: Uint8Array, appVersion: string): Buffer {
  const payload: BackupFile = { format: 'suku-backup', version: 1, createdAt: Date.now(), app: appVersion, db: Buffer.from(dbBytes).toString('base64') };
  return zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
}

export function readBackup(buf: Buffer): BackupFile {
  let json: string;
  try {
    json = zlib.gunzipSync(buf).toString('utf8');
  } catch {
    throw new Error('不是有效的 Vektor 备份文件（无法解压）');
  }
  let data: BackupFile;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('备份文件已损坏');
  }
  if (data?.format !== 'suku-backup' || !data.db) throw new Error('不是 Vektor 备份文件');
  const bytes = Buffer.from(data.db, 'base64');
  if (bytes.subarray(0, 15).toString('ascii') !== 'SQLite format 3') throw new Error('备份里的数据库已损坏');
  return data;
}

export function backupDbBytes(b: BackupFile): Uint8Array {
  return new Uint8Array(Buffer.from(b.db, 'base64'));
}

export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Daily automatic backup into dir; keeps the newest `maxCopies` (default 7) files. Returns the new file or null if not due. */
export function autoBackup(dir: string, dbBytes: () => Uint8Array, appVersion: string, opts: AutoBackupOptions = {}): string | null {
  const now = opts.now ?? Date.now();
  const maxCopies = Math.max(1, Math.floor(opts.maxCopies ?? opts.keep ?? 7));
  const minIntervalHours = Math.max(0, opts.minIntervalHours ?? 20);
  fs.mkdirSync(dir, { recursive: true });
  const existing = listBackups(dir);
  const last = Math.max(opts.lastAt ?? 0, existing[0]?.at ?? 0);
  if (!opts.force && now - last < minIntervalHours * 3600 * 1000) return null;
  const file = path.join(dir, `${AUTO_BACKUP_PREFIX}${stamp(new Date(now))}.sukubak`);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, makeBackup(dbBytes(), appVersion));
  fs.renameSync(tmp, file);
  // Rotation only ever removes our own automatic backup files in our own folder.
  const all = listBackups(dir);
  for (const old of all.slice(maxCopies)) fs.unlinkSync(old.path);
  return file;
}

export const maybeAutoBackup = autoBackup;

function stampTime(name: string): number {
  const m = /(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(name);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : 0;
}

export function listBackups(dir: string): { path: string; name: string; mtime: number; at: number; size: number }[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((n) => AUTO_BACKUP_PREFIXES.some((prefix) => n.startsWith(prefix)) && n.endsWith('.sukubak'))
    .map((n) => {
      const st = fs.statSync(path.join(dir, n));
      return { path: path.join(dir, n), name: n, mtime: st.mtimeMs, at: stampTime(n) || st.mtimeMs, size: st.size };
    })
    .sort((a, b) => b.at - a.at || b.mtime - a.mtime || b.name.localeCompare(a.name));
}

export function checkDbIntegrity(store: Store): DbIntegrityResult {
  let ok = false;
  let details = '';
  try {
    const rows = store.all<Record<string, unknown>>('PRAGMA integrity_check');
    const msgs = rows
      .map((r) => String(Object.values(r)[0] ?? '').trim())
      .filter(Boolean);
    ok = msgs.length === 1 && msgs[0].toLowerCase() === 'ok';
    details = msgs.length ? msgs.join('; ') : 'empty integrity_check result';
  } catch (e: any) {
    ok = false;
    details = String(e?.message ?? e);
  }
  let tables = 0;
  let files = 0;
  let bytes = 0;
  try {
    tables = Number(store.get<{ n: number }>("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")?.n ?? 0);
  } catch {
    /* ignore */
  }
  try {
    files = Number(store.get<{ n: number }>('SELECT COUNT(*) AS n FROM files')?.n ?? 0);
  } catch {
    /* ignore */
  }
  try {
    const pageCountRow = store.get<Record<string, unknown>>('PRAGMA page_count');
    const pageSizeRow = store.get<Record<string, unknown>>('PRAGMA page_size');
    const pageCount = Number(pageCountRow ? Object.values(pageCountRow)[0] : 0);
    const pageSize = Number(pageSizeRow ? Object.values(pageSizeRow)[0] : 0);
    bytes = pageCount > 0 && pageSize > 0 ? pageCount * pageSize : store.export().byteLength;
  } catch {
    try {
      bytes = store.export().byteLength;
    } catch {
      bytes = 0;
    }
  }
  return { ok, details, tables, files, bytes };
}
