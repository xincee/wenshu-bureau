import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { executePlan, planOrganize, snapshotRoot, undoLog, type ExecOptions, type OpEntry, type OpLog, type Plan, type PlanFile, type PlanSkip } from './organize';
import { fieldApplies } from './fields';
import { annotateLockedSkips } from './lockinfo';
import { clearQueue, listQueue } from './rules';
import type { Store } from './store';

export interface BuildOptions {
  /** v0.2: plan only files queued by rules, with the rule's templates. */
  fromQueue?: boolean;
  /** P2: restrict planning to selected file IDs inside the managed root. */
  onlyIds?: number[];
}

/** Gather everything the planner needs for one managed root from the index and the disk. */
export async function buildPlan(store: Store, rootId: number, opts: BuildOptions = {}): Promise<Plan> {
  const root = store.getRoot(rootId);
  if (!root) throw new Error('文件夹不存在');
  if (!fs.existsSync(root.path)) throw new Error(`文件夹当前不可访问（离线）：${root.path}`);
  const rows = store.all<{ id: number; path: string; name: string; size: number; mtime: number; category: string | null; original_name: string }>(
    'SELECT id, path, name, size, mtime, category, original_name FROM files WHERE root_id = ? ORDER BY mtime, id',
    [rootId],
  );
  const values = store.fieldValuesByName(rows.map((r) => Number(r.id)));
  // A version mark (已签署 / 定稿 / 已发客户) fills {状态} when the field itself is empty.
  for (const m of store.all<{ file_id: number; mark: string }>("SELECT file_id, mark FROM version_members WHERE mark <> ''")) {
    const v = values.get(Number(m.file_id));
    if (v && !v['状态']) v['状态'] = String(m.mark);
  }
  const queue = opts.fromQueue ? new Map(listQueue(store).filter((q) => q.rootId === rootId).map((q) => [q.fileId, q])) : null;
  const files: PlanFile[] = rows.map((r) => {
    const q = queue?.get(Number(r.id));
    return {
      id: Number(r.id), path: String(r.path), name: String(r.name), size: Number(r.size), mtime: Number(r.mtime), category: r.category ?? null,
      originalName: String(r.original_name ?? r.name), fields: values.get(Number(r.id)) ?? {},
      rule: q && (q.folder || q.name || q.keepFolder) ? { folder: q.folder ?? undefined, name: q.name ?? undefined, keepFolder: q.keepFolder } : undefined,
    };
  });
  const config = store.getConfig();
  const fields = store.listFields();
  const requiredFields: Record<string, string[]> = {};
  for (const c of config.categories) requiredFields[c] = fields.filter((f) => f.required && fieldApplies(f, c)).map((f) => f.name);
  const queueSet = queue ? new Set(queue.keys()) : null;
  let onlyIds: Set<number> | undefined = queueSet ?? undefined;
  if (opts.onlyIds?.length) {
    const clean = new Set(opts.onlyIds.map(Number).filter((x) => Number.isInteger(x) && x > 0));
    onlyIds = queueSet ? new Set([...clean].filter((id) => queueSet.has(id))) : clean;
  }
  const snapshot = await snapshotRoot(root.path);
  return planOrganize({
    root: { id: root.id, path: root.path, mode: root.mode }, files, versionGroups: store.listVersionGroups(), rules: config.namingRules,
    requiredFields, snapshot, onlyIds,
  });
}

const INBOX_REASONS = /^(缺少字段|必填字段未填|类别未确认)/;

/** After a preview: files that cannot be organised because information is missing go back to the inbox. */
export function markPlanSkips(store: Store, plan: Plan) {
  for (const s of plan.skipped) if (INBOX_REASONS.test(s.reason)) store.sendToInbox(s.fileId, s.reason);
}

export async function runPlan(store: Store, plan: Plan, opts: ExecOptions & { logDir?: string; whoLocks?: typeof annotateLockedSkips } = {}): Promise<OpLog> {
  const root = store.getRoot(plan.rootId);
  if (!root || root.mode !== 'managed') throw new Error('只能整理托管文件夹');
  const persist = (log: OpLog) => {
    store.saveBatch(log);
    if (opts.logDir) {
      fs.mkdirSync(opts.logDir, { recursive: true });
      fs.writeFileSync(path.join(opts.logDir, `${log.batchId}.json`), JSON.stringify(log, null, 2));
    }
    store.save();
  };
  const walPath = opts.logDir ? path.join(opts.logDir, `${plan.id}.wal.jsonl`) : null;
  if (walPath) {
    fs.mkdirSync(opts.logDir!, { recursive: true });
    fs.writeFileSync(
      walPath,
      JSON.stringify({
        t: 'start',
        batchId: plan.id,
        rootId: plan.rootId,
        rootPath: plan.rootPath,
        createdAt: Date.now(),
        preSkipped: plan.skipped,
      }) + '\n',
      'utf8',
    );
  }
  const appendWal = async (rec: unknown) => {
    if (!walPath) return;
    await fsp.appendFile(walPath, JSON.stringify(rec) + '\n', 'utf8');
  };
  const delayMs = opts.delayMs ?? (root.cloud ? store.getConfig().cloudDelayMs : 0);
  const log = await executePlan(plan, {
    ...opts,
    delayMs,
    batchSize: root.cloud ? 20 : undefined,
    batchPauseMs: root.cloud ? 2000 : undefined,
    persist,
    onDir: async (dir) => {
      await opts.onDir?.(dir);
      await appendWal({ t: 'dir', dir });
    },
    onEntry: async (entry) => {
      await opts.onEntry?.(entry);
      await appendWal({ t: 'entry', entry });
    },
    onSkip: async (skip) => {
      await opts.onSkip?.(skip);
      await appendWal({ t: 'skip', skip });
    },
  });
  store.applyMoves(root.path, log.entries.map((e) => ({ fileId: e.fileId, to: e.to })));
  markPlanSkips(store, { ...plan, skipped: log.skipped });
  // Files that are open in another program: say which one (Windows Restart Manager).
  log.skipped = await (opts.whoLocks ?? annotateLockedSkips)(log.skipped);
  // Rule-queued files that are now in place leave the queue; skipped ones stay for the next run.
  clearQueue(store, [...log.entries.map((e) => e.fileId), ...(plan.unchangedIds ?? [])]);
  persist(log);
  if (walPath) fs.rmSync(walPath, { force: true });
  return log;
}

/**
 * Recover organize batches interrupted mid-flight (e.g. power loss / crash) from `.wal.jsonl` journals.
 * Tolerates truncated trailing lines and reconciles moved file paths into the SQLite index cleanly.
 */
export function recoverInterruptedBatches(store: Store, logDir: string): OpLog[] {
  if (!logDir || !fs.existsSync(logDir)) return [];
  const files = fs.readdirSync(logDir).filter((f) => f.endsWith('.wal.jsonl'));
  const recovered: OpLog[] = [];
  for (const name of files) {
    const walPath = path.join(logDir, name);
    let raw = '';
    try {
      raw = fs.readFileSync(walPath, 'utf8');
    } catch {
      continue;
    }
    let start: { batchId: string; rootId: number; rootPath: string; createdAt: number; preSkipped?: PlanSkip[] } | null = null;
    const createdDirs: string[] = [];
    const entries: OpEntry[] = [];
    const skipped: PlanSkip[] = [];
    for (const line of raw.split(/\r?\n/)) {
      const s = line.trim();
      if (!s) continue;
      try {
        const rec = JSON.parse(s) as { t?: string; [k: string]: any };
        if (rec.t === 'start' && rec.batchId && rec.rootPath) {
          start = {
            batchId: String(rec.batchId),
            rootId: Number(rec.rootId),
            rootPath: String(rec.rootPath),
            createdAt: Number(rec.createdAt) || Date.now(),
            preSkipped: Array.isArray(rec.preSkipped) ? rec.preSkipped : [],
          };
          if (start.preSkipped?.length) skipped.push(...start.preSkipped);
        } else if (rec.t === 'dir' && typeof rec.dir === 'string') {
          createdDirs.push(rec.dir);
        } else if (rec.t === 'entry' && rec.entry?.to && rec.entry?.from) {
          entries.push(rec.entry as OpEntry);
        } else if (rec.t === 'skip' && rec.skip?.path) {
          skipped.push(rec.skip as PlanSkip);
        }
      } catch {
        // Incomplete trailing JSON line from sudden termination — ignore safely.
      }
    }
    if (!start) {
      fs.rmSync(walPath, { force: true });
      continue;
    }
    const existingMoves = entries.filter((e) => fs.existsSync(e.to));
    const log: OpLog = {
      batchId: start.batchId,
      rootId: start.rootId,
      rootPath: start.rootPath,
      createdAt: start.createdAt,
      status: 'running',
      createdDirs,
      entries,
      skipped,
    };
    if (existingMoves.length) {
      store.applyMoves(start.rootPath, existingMoves.map((e) => ({ fileId: e.fileId, to: e.to })));
    }
    store.saveBatch(log);
    fs.writeFileSync(path.join(logDir, `${log.batchId}.json`), JSON.stringify(log, null, 2));
    store.save();
    fs.rmSync(walPath, { force: true });
    recovered.push(log);
  }
  return recovered;
}

export async function undoBatch(store: Store, batchId: string, opts: { logDir?: string; delayMs?: number } = {}): Promise<OpLog> {
  const log = store.getBatch(batchId);
  if (!log) throw new Error('找不到这次整理的记录');
  if (log.status === 'undone') throw new Error('这次整理已经撤销过了');
  const root = store.getRoot(log.rootId);
  const persist = (l: OpLog) => {
    store.saveBatch(l);
    if (opts.logDir) fs.writeFileSync(path.join(opts.logDir, `${l.batchId}.json`), JSON.stringify(l, null, 2));
    store.save();
  };
  const before = new Set(log.undo?.skipped.map((s) => s.path) ?? []);
  void before;
  const res = await undoLog(log, { persist, delayMs: opts.delayMs ?? (root?.cloud ? store.getConfig().cloudDelayMs : 0) });
  const failed = new Set(res.undo!.skipped.map((s) => s.path));
  store.applyMoves(log.rootPath, log.entries.filter((e) => !failed.has(e.to)).map((e) => ({ fileId: e.fileId, to: e.from })));
  return res;
}
