/**
 * Core SQLite schema definitions for Vektor.
 * Extracted from `src/core/store.ts` to keep schema evolution declarative and auditable.
 * Module-specific additive schemas live alongside their domain modules (`hr.ts`,
 * `commitments.ts`, `expenses.ts`, `procurement.ts`, `mindmap.ts`, `counterparties.ts`,
 * `intake-queue.ts`, `ops-rules.ts`, `delivery-pack.ts`) while keeping SCHEMA_VERSION = 4.
 */

export const SCHEMA_VERSION = 4;

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS roots (id INTEGER PRIMARY KEY, path TEXT UNIQUE, mode TEXT NOT NULL, label TEXT, online INTEGER DEFAULT 1, last_scan INTEGER, added_at INTEGER, cloud TEXT);
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY, root_id INTEGER NOT NULL, path TEXT UNIQUE NOT NULL, rel_path TEXT, name TEXT, ext TEXT, kind TEXT,
  size INTEGER, mtime INTEGER, hash_partial TEXT, hash_full TEXT, width INTEGER, height INTEGER, duration REAL,
  category TEXT, suggested_category TEXT, status TEXT DEFAULT 'inbox', inbox_reason TEXT, original_name TEXT,
  note TEXT DEFAULT '', favorite INTEGER DEFAULT 0, thumb TEXT DEFAULT 'none', thumb_frames INTEGER DEFAULT 0,
  added_at INTEGER, last_opened INTEGER);
CREATE INDEX IF NOT EXISTS ix_files_root ON files(root_id);
CREATE INDEX IF NOT EXISTS ix_files_hash ON files(hash_partial);
CREATE INDEX IF NOT EXISTS ix_files_cat ON files(category);
CREATE INDEX IF NOT EXISTS ix_files_mtime ON files(mtime);
CREATE TABLE IF NOT EXISTS tags (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, dim TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS file_tags (file_id INTEGER, tag_id INTEGER, PRIMARY KEY(file_id, tag_id));
CREATE TABLE IF NOT EXISTS fields (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, type TEXT NOT NULL, options TEXT, categories TEXT, required INTEGER DEFAULT 0, patterns TEXT, sort INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS field_values (file_id INTEGER, field_id INTEGER, value TEXT, PRIMARY KEY(file_id, field_id));
CREATE TABLE IF NOT EXISTS field_suggestions (file_id INTEGER, field_id INTEGER, value TEXT, source TEXT, PRIMARY KEY(file_id, field_id));
CREATE TABLE IF NOT EXISTS version_groups (id INTEGER PRIMARY KEY, name TEXT, current_file_id INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS version_members (group_id INTEGER NOT NULL, file_id INTEGER UNIQUE NOT NULL, version_no INTEGER, mark TEXT DEFAULT '', note TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS version_dismissed (key TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS smart_folders (id INTEGER PRIMARY KEY, name TEXT, filter TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS batches (id TEXT PRIMARY KEY, root_id INTEGER, created_at INTEGER, status TEXT, moved INTEGER, skipped INTEGER, log TEXT);
`;

/** Tables added in v0.2 (created after the v0.1 tables have been upgraded). */
export const SCHEMA_V2 = `
CREATE INDEX IF NOT EXISTS ix_tags_parent ON tags(parent_id);
CREATE INDEX IF NOT EXISTS ix_files_text ON files(text_status);
CREATE TABLE IF NOT EXISTS reminders (id INTEGER PRIMARY KEY, file_id INTEGER, file_name TEXT DEFAULT '', title TEXT NOT NULL, due_date TEXT NOT NULL, remind TEXT DEFAULT '[]', note TEXT DEFAULT '', source TEXT DEFAULT '', created_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_reminders_file ON reminders(file_id);
CREATE TABLE IF NOT EXISTS reminder_state (key TEXT PRIMARY KEY, status TEXT, snooze_until TEXT, notified INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS rules (id INTEGER PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER DEFAULT 1, trigger TEXT NOT NULL, match TEXT DEFAULT 'all', conditions TEXT DEFAULT '[]', actions TEXT DEFAULT '[]', sort INTEGER DEFAULT 0, created_at INTEGER, last_run_at INTEGER, run_count INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS rule_log (id INTEGER PRIMARY KEY, rule_id INTEGER, rule_name TEXT, at INTEGER, trigger TEXT, files INTEGER, changes TEXT, undo TEXT, undone_at INTEGER);
CREATE TABLE IF NOT EXISTS rule_runs (rule_id INTEGER, file_id INTEGER, key TEXT, at INTEGER, PRIMARY KEY(rule_id, file_id, key));
CREATE TABLE IF NOT EXISTS organize_queue (file_id INTEGER PRIMARY KEY, rule_id INTEGER, rule_name TEXT, folder TEXT, name TEXT, keep_folder INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS publish_records (id INTEGER PRIMARY KEY, file_id INTEGER, file_name TEXT DEFAULT '', platform TEXT, account TEXT DEFAULT '', publish_date TEXT, link TEXT DEFAULT '', status TEXT NOT NULL, note TEXT DEFAULT '', created_at INTEGER, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_publish_file ON publish_records(file_id);
CREATE INDEX IF NOT EXISTS ix_publish_date ON publish_records(publish_date);
`;

/**
 * Tables added in v0.4 (知识库). Schema number 3 is skipped on purpose: it belongs to the separate v0.3 line
 * (canvas / review centre), whose databases upgrade to 4 the same additive way.
 */
export const SCHEMA_V4 = `
CREATE TABLE IF NOT EXISTS kb_entries (id INTEGER PRIMARY KEY, question TEXT NOT NULL, answer TEXT DEFAULT '', type TEXT DEFAULT '', owner TEXT DEFAULT 'unset', status TEXT DEFAULT 'active', origin TEXT DEFAULT 'manual', created_at INTEGER, updated_at INTEGER, confirmed_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_kb_entries_status ON kb_entries(status);
CREATE TABLE IF NOT EXISTS kb_sources (id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL, file_id INTEGER, file_name TEXT DEFAULT '', file_path TEXT DEFAULT '', snippet TEXT DEFAULT '', location TEXT DEFAULT '', fingerprint TEXT, file_size INTEGER, file_mtime INTEGER, latest_id INTEGER, linked_at INTEGER, sort INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_kb_sources_entry ON kb_sources(entry_id);
CREATE INDEX IF NOT EXISTS ix_kb_sources_file ON kb_sources(file_id);
CREATE TABLE IF NOT EXISTS kb_tags (entry_id INTEGER NOT NULL, tag_id INTEGER NOT NULL, PRIMARY KEY(entry_id, tag_id));
`;

/** Tables for projects (canvas + note), ported from the B-line with Wave 2 extension columns. */
export const SCHEMA_PROJECTS = `
CREATE TABLE IF NOT EXISTS projects (id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '', status TEXT DEFAULT 'active', color TEXT DEFAULT '', created_at INTEGER, updated_at INTEGER, archived_at INTEGER, viewport TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS project_items (id TEXT NOT NULL, project_id INTEGER NOT NULL, type TEXT NOT NULL, file_id INTEGER, file_name TEXT DEFAULT '', file_path TEXT DEFAULT '', x REAL DEFAULT 0, y REAL DEFAULT 0, w REAL DEFAULT 200, h REAL DEFAULT 160, z INTEGER DEFAULT 0, color TEXT DEFAULT '', text TEXT DEFAULT '', created_at INTEGER, updated_at INTEGER, PRIMARY KEY (project_id, id));
CREATE INDEX IF NOT EXISTS ix_pitems_file ON project_items(file_id);
CREATE TABLE IF NOT EXISTS project_edges (id TEXT NOT NULL, project_id INTEGER NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL, label TEXT DEFAULT '', arrow TEXT DEFAULT 'end', color TEXT DEFAULT '', PRIMARY KEY (project_id, id));
CREATE TABLE IF NOT EXISTS project_notes (project_id INTEGER PRIMARY KEY, body TEXT DEFAULT '', updated_at INTEGER);
`;

/** Tables for v0.4.5+ administrative registry (supplies, seals/stamping, work phones & bound social accounts). */
export const SCHEMA_ADMIN = `
CREATE TABLE IF NOT EXISTS admin_items (
  id INTEGER PRIMARY KEY, code TEXT DEFAULT '', name TEXT NOT NULL, category TEXT NOT NULL DEFAULT '办公耗材',
  mode TEXT NOT NULL DEFAULT 'reusable', spec TEXT DEFAULT '', unit TEXT DEFAULT '件',
  total_qty INTEGER NOT NULL DEFAULT 1, available_qty INTEGER NOT NULL DEFAULT 1, min_stock INTEGER DEFAULT 0,
  location TEXT DEFAULT '', custodian TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'normal',
  file_id INTEGER, file_name TEXT DEFAULT '', note TEXT DEFAULT '',
  supplier TEXT DEFAULT '', unit_price TEXT DEFAULT '',
  seal_image TEXT DEFAULT '', seal_mm REAL DEFAULT 42, seal_pin_hash TEXT DEFAULT '',
  expire_date TEXT DEFAULT '',
  created_at INTEGER, updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_admin_items_file ON admin_items(file_id);
CREATE TABLE IF NOT EXISTS admin_logs (
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL, action TEXT NOT NULL, qty INTEGER NOT NULL,
  person TEXT NOT NULL DEFAULT '', department TEXT DEFAULT '', purpose TEXT DEFAULT '', due_date TEXT DEFAULT '',
  returned_qty INTEGER NOT NULL DEFAULT 0, returned_at INTEGER, note TEXT DEFAULT '',
  file_id INTEGER, file_name TEXT DEFAULT '', batch_id TEXT DEFAULT '',
  counterparty TEXT DEFAULT '', tracking_no TEXT DEFAULT '', seal_meta TEXT DEFAULT '',
  sample_status TEXT DEFAULT '', follow_up_date TEXT DEFAULT '',
  created_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_admin_logs_item ON admin_logs(item_id);
CREATE TABLE IF NOT EXISTS admin_phones (
  id INTEGER PRIMARY KEY, phone_number TEXT NOT NULL, label TEXT DEFAULT '', carrier TEXT DEFAULT '',
  region TEXT DEFAULT '中国大陆', plan_info TEXT DEFAULT '', real_name TEXT DEFAULT '', holder TEXT DEFAULT '',
  device_item_id INTEGER, device_label TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'active',
  renew_date TEXT DEFAULT '', file_id INTEGER, file_name TEXT DEFAULT '', note TEXT DEFAULT '',
  created_at INTEGER, updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_admin_phones_device ON admin_phones(device_item_id);
CREATE INDEX IF NOT EXISTS ix_admin_phones_file ON admin_phones(file_id);
CREATE TABLE IF NOT EXISTS admin_social_accounts (
  id INTEGER PRIMARY KEY, phone_id INTEGER NOT NULL, platform TEXT NOT NULL, account_name TEXT NOT NULL,
  handle TEXT DEFAULT '', profile_url TEXT DEFAULT '', brand TEXT DEFAULT '', bound_email TEXT DEFAULT '',
  operator TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'active', followers TEXT DEFAULT '',
  vault_hint TEXT DEFAULT '', note TEXT DEFAULT '', created_at INTEGER, updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_admin_social_phone ON admin_social_accounts(phone_id);
CREATE TABLE IF NOT EXISTS publish_meta (
  publish_id INTEGER PRIMARY KEY, account_id INTEGER, brand TEXT DEFAULT '', caption TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_publish_meta_account ON publish_meta(account_id);
`;
