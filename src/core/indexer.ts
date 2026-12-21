import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { classify } from './categories';
import { extractFieldSuggestions } from './fields';
import { extOf, isExcludedDir, isExcludedFile, kindOf } from './kinds';
import { imageSize, partialHash, walkRoot, type WalkEntry } from './scanner';
import type { RootRec, Store } from './store';

export interface ScanResult {
  rootId: number;
  online: boolean;
  added: number;
  updated: number;
  moved: number;
  removed: number;
  total: number;
  newIds: number[];
  /** v0.2: files whose content changed (size or modification time). */
  updatedIds: number[];
}

async function isOnline(p: string): Promise<boolean> {
  try {
    return (await fsp.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

interface Existing {
  id: number;
  path: string;
  size: number;
  mtime: number;
  hash: string | null;
}

/**
 * Reconcile the index of one root with the disk. With `paths` only those paths are checked
 * (watcher events); otherwise the whole folder is walked.
 */
export async function scanRoot(store: Store, root: RootRec, opts: { paths?: string[]; onProgress?: (n: number, phase: string) => void } = {}): Promise<ScanResult> {
  const res: ScanResult = { rootId: root.id, online: true, added: 0, updated: 0, moved: 0, removed: 0, total: 0, newIds: [], updatedIds: [] };
  if (!(await isOnline(root.path))) {
    // Removable drive unplugged / network share gone: keep the index, mark offline.
    store.updateRoot(root.id, { online: false });
    res.online = false;
    return res;
  }
  if (!root.online) store.updateRoot(root.id, { online: true });

  let seen: WalkEntry[];
  let scope: Existing[];
  const allExisting = store
    .all<{ id: number; path: string; size: number; mtime: number; hash_partial: string | null }>('SELECT id, path, size, mtime, hash_partial FROM files WHERE root_id = ?', [root.id])
    .map((r) => ({ id: Number(r.id), path: String(r.path), size: Number(r.size), mtime: Number(r.mtime), hash: r.hash_partial as string | null }));

  if (opts.paths) {
    seen = [];
    const set = new Set(opts.paths.map((p) => path.resolve(p)));
    for (const p of set) {
      const parts = path.relative(root.path, p).split(path.sep);
      if (parts.some((seg, i) => (i < parts.length - 1 ? isExcludedDir(seg) : false))) continue;
      try {
        const st = await fsp.stat(p);
        if (st.isFile() && !isExcludedFile(path.basename(p))) seen.push({ path: p, size: st.size, mtime: Math.round(st.mtimeMs) });
        if (st.isDirectory()) {
          seen.push(...(await walkRoot(p)));
          for (const e of allExisting) if (e.path.startsWith(p + path.sep)) set.add(e.path);
        }
      } catch {
        /* gone: handled below */
        for (const e of allExisting) if (e.path.startsWith(p + path.sep)) set.add(e.path);
      }
    }
    scope = allExisting.filter((e) => set.has(e.path));
  } else {
    seen = await walkRoot(root.path, (n) => opts.onProgress?.(n, 'walk'));
    scope = allExisting;
  }

  const byPath = new Map(scope.map((e) => [e.path, e]));
  const seenPaths = new Set(seen.map((s) => s.path));
  const vanished = scope.filter((e) => !seenPaths.has(e.path) && !fs.existsSync(e.path));
  const config = store.getConfig();
  const fields = store.listFields();
  const now = Date.now();

  const fresh: { entry: WalkEntry; hash: string | null }[] = [];
  const pendingUpdates: { ex: Existing; entry: WalkEntry; hash: string | null }[] = [];
  let done = 0;
  for (const s of seen) {
    done++;
    if (done % 100 === 0) opts.onProgress?.(done, 'index');
    const ex = byPath.get(s.path);
    if (ex) {
      if (ex.size !== s.size || Math.abs(ex.mtime - s.mtime) > 1000) {
        let hash: string | null = null;
        try {
          hash = await partialHash(s.path, s.size);
        } catch {
          /* locked */
        }
        pendingUpdates.push({ ex, entry: s, hash });
      }
      continue;
    }
    let hash: string | null = null;
    try {
      hash = await partialHash(s.path, s.size);
    } catch {
      /* unreadable now; fingerprint later */
    }
    fresh.push({ entry: s, hash });
  }

  // Build O(1) lookup map so moved/renamed files across large folders don't degrade to O(N^2).
  const vanishedByKey = new Map<string, Existing[]>();
  const vanishedUnmatched = new Set<Existing>(vanished);
  for (const v of vanished) {
    if (!v.hash) continue;
    const key = `${v.hash}::${v.size}`;
    const bucket = vanishedByKey.get(key) ?? [];
    bucket.push(v);
    vanishedByKey.set(key, bucket);
  }

  const moves: { entry: WalkEntry; rel: string; targetId: number }[] = [];
  const inserts: { entry: WalkEntry; rel: string; name: string; kind: string; category: string | null; hash: string | null; dims: { width: number; height: number } | null; sugg: ReturnType<typeof extractFieldSuggestions> }[] = [];

  for (const f of fresh) {
    const rel = path.relative(root.path, f.entry.path);
    if (f.hash) {
      const bucket = vanishedByKey.get(`${f.hash}::${f.entry.size}`);
      const matched = bucket?.shift();
      if (matched) {
        vanishedUnmatched.delete(matched);
        moves.push({ entry: f.entry, rel, targetId: matched.id });
        continue;
      }
    }
    const name = path.basename(f.entry.path);
    const kind = kindOf(name);
    const cls = classify(rel, config.categoryRules);
    let dims: { width: number; height: number } | null = null;
    if (kind === 'image') dims = await imageSize(f.entry.path);
    const sugg = extractFieldSuggestions(rel, fields);
    inserts.push({ entry: f.entry, rel, name, kind, category: cls.category, hash: f.hash, dims, sugg });
  }

  const removedIds = [...vanishedUnmatched].map((v) => v.id);
  const newIds: number[] = [];

  // Execute all index mutations in a single SQLite transaction.
  store.transaction(() => {
    for (const u of pendingUpdates) {
      invalidateChangedFile(store, u.ex.id, u.entry, u.hash);
      res.updated++;
      res.updatedIds.push(u.ex.id);
    }
    for (const m of moves) {
      store.run('UPDATE files SET path = ?, rel_path = ?, name = ?, mtime = ? WHERE id = ?', [
        m.entry.path,
        m.rel,
        path.basename(m.entry.path),
        m.entry.mtime,
        m.targetId,
      ]);
      res.moved++;
    }
    for (const ins of inserts) {
      store.run(
        `INSERT INTO files (root_id, path, rel_path, name, ext, kind, size, mtime, hash_partial, width, height, suggested_category, status, inbox_reason, original_name, added_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'inbox', '待确认类别', ?, ?)`,
        [
          root.id,
          ins.entry.path,
          ins.rel,
          ins.name,
          extOf(ins.name),
          ins.kind,
          ins.entry.size,
          ins.entry.mtime,
          ins.hash,
          ins.dims?.width ?? null,
          ins.dims?.height ?? null,
          ins.category,
          ins.name,
          now,
        ],
      );
      const id = store.lastId();
      newIds.push(id);
      if (ins.sugg.length) store.setSuggestions(id, ins.sugg);
      res.added++;
    }
    if (removedIds.length) {
      store.deleteFileRecords(removedIds);
      res.removed = removedIds.length;
    }
    if (!opts.paths) store.updateRoot(root.id, { lastScan: now });
  });

  res.total = Number(store.get<{ n: number }>('SELECT COUNT(*) AS n FROM files WHERE root_id = ?', [root.id])!.n);
  res.newIds = newIds;
  return res;
}

// Keep the normal scanner and targeted file review in sync on cache invalidation.
export function invalidateChangedFile(store: Store, id:number, s:Pick<WalkEntry,'size'|'mtime'>, hash:string|null) {
  store.run("UPDATE files SET size = ?, mtime = ?, hash_partial = ?, hash_full = NULL, thumb = 'none', thumb_frames = 0, text_status = NULL WHERE id = ?", [s.size, s.mtime, hash, id]);
  store.content?.remove([id]);
}
