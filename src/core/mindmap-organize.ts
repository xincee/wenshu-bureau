import fs from 'node:fs';
import path from 'node:path';
import { MAX_PATH, resolveCollision, sanitizeSegment } from './naming';
import { newBatchId, snapshotRoot, type Plan } from './organize';
import { isInside } from './protect';
import { getMindmap, type MindmapOrganizePreview, type MindmapOrganizeRootPlan } from './mindmap';
import type { FileRow, Store } from './store';

export async function buildMindmapOrganizePlans(store: Store, mindmapId: number): Promise<MindmapOrganizePreview> {
  const rec = getMindmap(store, mindmapId);
  if (!rec) throw new Error('思维导图不存在');

  const nodeMap = new Map(rec.data.nodes.map((n) => [n.id, n]));
  const branchSegmentsForNode = (nodeId: string): string[] => {
    const rawSegs: string[] = [];
    let cur = nodeMap.get(nodeId)?.parentId ?? null;
    const seen = new Set<string>([nodeId]);
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const p = nodeMap.get(cur);
      if (!p || p.id === rec.data.rootId) break;
      // Top-level multi-root container branches only group roots in the map; never nest <rootLabel> inside itself on disk.
      if (!(p.rootId !== undefined && p.rootId > 0) && !p.fileId && !p.fileName) {
        const clean = sanitizeSegment(p.title);
        if (clean) rawSegs.unshift(clean);
      }
      cur = p.parentId;
    }
    if (rawSegs.length === 1 && rawSegs[0] === '根目录') return [];
    return rawSegs;
  };

  const targetByFile = new Map<number, { segs: string[]; key: string }>();
  const ambiguousFiles = new Set<number>();
  for (const n of rec.data.nodes) {
    if (typeof n.fileId !== 'number' || n.fileId <= 0) continue;
    const segs = branchSegmentsForNode(n.id);
    const branchKey = segs.join('/');
    const prev = targetByFile.get(n.fileId);
    if (!prev) {
      targetByFile.set(n.fileId, { segs, key: branchKey });
    } else if (prev.key !== branchKey) {
      ambiguousFiles.add(n.fileId);
    }
  }

  const allFileIds = [...targetByFile.keys()];
  const files = allFileIds.length ? store.query({ ids: allFileIds, allVersions: true, content: false }) : [];
  const filesByRoot = new Map<number, FileRow[]>();
  for (const f of files) {
    const arr = filesByRoot.get(f.rootId) ?? [];
    arr.push(f);
    filesByRoot.set(f.rootId, arr);
  }

  const rootsById = new Map(store.listRoots().map((r) => [r.id, r]));
  const ci = process.platform === 'win32';
  const normKey = (p: string) => (ci ? path.normalize(p).toLowerCase() : path.normalize(p));

  const rootPlans: MindmapOrganizeRootPlan[] = [];
  let totalMoves = 0;
  let totalSkipped = 0;
  let totalUnchanged = 0;

  for (const [rootId, rootFiles] of filesByRoot.entries()) {
    const root = rootsById.get(rootId);
    if (!root) continue;
    const rootPath = path.resolve(root.path);
    const plan: Plan = {
      id: newBatchId(),
      rootId,
      rootPath,
      createdAt: Date.now(),
      dirsToCreate: [],
      moves: [],
      skipped: [],
      unchanged: 0,
      unchangedIds: [],
    };

    if (root.mode !== 'managed') {
      for (const f of rootFiles) {
        plan.skipped.push({ fileId: f.id, path: f.path, reason: '只读文件夹，仅逻辑整理不移动原文件' });
      }
    } else if (!fs.existsSync(rootPath)) {
      for (const f of rootFiles) {
        plan.skipped.push({ fileId: f.id, path: f.path, reason: '文件夹当前离线，无法移动' });
      }
    } else {
      const snapshot = await snapshotRoot(rootPath);
      const occupied = new Set(snapshot.files.map(normKey));
      const existingDirs = new Set(snapshot.dirs.map(normKey));
      const locked = new Set(snapshot.officeLocked.map(normKey));
      const dirsSet = new Set<string>();

      for (const f of rootFiles) {
        if (ambiguousFiles.has(f.id)) {
          plan.skipped.push({ fileId: f.id, path: f.path, reason: '该文件同时挂在多个不同分支下，请保留唯一目标分支' });
          continue;
        }
        if (!fs.existsSync(f.path)) {
          plan.skipped.push({ fileId: f.id, path: f.path, reason: '原文件已不存在或已被外部移动' });
          continue;
        }
        const prot = snapshot.protectedDirs.find((pd) => isInside(pd.dir, f.path));
        if (prot) {
          plan.skipped.push({ fileId: f.id, path: f.path, reason: `工程目录保护（含 ${prot.marker}），跳过移动` });
          continue;
        }
        if (locked.has(normKey(f.path))) {
          plan.skipped.push({ fileId: f.id, path: f.path, reason: '文件正在其他程序中打开，跳过移动' });
          continue;
        }

        const segs = targetByFile.get(f.id)?.segs ?? [];
        const targetDir = segs.length ? path.join(rootPath, ...segs) : rootPath;
        const ext = path.extname(f.name);
        const stem = path.basename(f.name, ext) || 'file';
        const rawTarget = path.join(targetDir, f.name);

        if (normKey(f.path) === normKey(rawTarget)) {
          plan.unchanged++;
          plan.unchangedIds!.push(f.id);
          continue;
        }

        const srcKey = normKey(f.path);
        occupied.delete(srcKey);
        const target = resolveCollision(targetDir, stem, ext, (cand) => occupied.has(normKey(cand)));
        if (target.length > MAX_PATH) {
          occupied.add(srcKey);
          plan.skipped.push({ fileId: f.id, path: f.path, reason: '目标路径过长，跳过移动' });
          continue;
        }

        occupied.add(normKey(target));
        if (segs.length && !existingDirs.has(normKey(targetDir))) dirsSet.add(targetDir);
        plan.moves.push({
          fileId: f.id,
          from: f.path,
          to: target,
          size: f.size,
          mtime: f.mtime,
          role: 'file',
        });
      }
      plan.dirsToCreate = [...dirsSet];
    }

    totalMoves += plan.moves.length;
    totalSkipped += plan.skipped.length;
    totalUnchanged += plan.unchanged;
    rootPlans.push({
      rootId: root.id,
      rootLabel: root.label,
      rootMode: root.mode,
      plan,
    });
  }

  return {
    planId: newBatchId(),
    mindmapId: rec.id,
    mindmapName: rec.name,
    totalMoves,
    totalSkipped,
    totalUnchanged,
    rootPlans,
  };
}
