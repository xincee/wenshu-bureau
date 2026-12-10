import { describe, expect, it } from 'vitest';
import { analyzePairRelation } from '../src/core/boardai';
import { clueFingerprint } from '../src/core/clue-types';
import { blindClash, flipThreshold, gutRatio, openConflicts, premiseAlerts, weightedTotals, type Decision } from '../src/core/decision';
import { changeDecision, getDecision } from '../src/core/decision-project';
import { listReminders } from '../src/core/reminders';
import { scanRoot } from '../src/core/indexer';
import { addFilesToProject, createProject, getBoard, saveBoard, updateProject, type BoardItem } from '../src/core/projects';
import { Store } from '../src/core/store';
import { listing, makeTree, tmpDir, WASM } from './helpers';

const score = (value: number, evidenceEdgeIds: string[] = []) => ({ score: value, evidenceEdgeIds, gut: !evidenceEdgeIds.length });
const sample = (): Decision => ({
  question: '选择供货方案', owner: '负责人', baselineItemId: 'baseline',
  criteria: [{ id: 'price', name: '价格', weight: 50 }, { id: 'quality', name: '质量', weight: 50, minimum: 4 }],
  scores: { a: { price: score(9, ['price-a']), quality: score(5) }, b: { price: score(7), quality: score(6) } },
  blindVote: { optionItemId: 'b', at: 1 }, preMortem: [], stopLoss: [],
});

describe('decision diagnostics', () => {
  it('scores only complete options, excludes a failed minimum and reports tied leaders correctly', () => {
    const decision = sample();
    decision.scores.c = { price: score(10), quality: score(3) };
    decision.scores.d = { price: score(9) };
    expect(weightedTotals(decision)).toEqual([
      { optionItemId: 'a', total: 7, vetoes: [], missing: [] },
      { optionItemId: 'b', total: 6.5, vetoes: [], missing: [] },
      { optionItemId: 'c', total: 6.5, vetoes: ['quality'], missing: [] },
      { optionItemId: 'd', total: null, vetoes: [], missing: ['quality'] },
    ]);
    expect(blindClash(decision)).toBeNull();
    expect(blindClash(decision, ['a', 'b', 'c'])).toEqual({ voted: 'b', leaders: ['a'] });
    decision.scores.b.quality = score(7);
    expect(blindClash(decision, ['a', 'b', 'c'])).toBeNull();
  });

  it('finds the first single-criterion weight where the ranking can change', () => {
    const result = flipThreshold(sample());
    expect(result).toMatchObject({ criterionId: 'price', leader: 'a', challenger: 'b', from: 50 });
    expect(result?.to).toBeCloseTo(100 / 3);
    expect(result?.change).toBeCloseTo(-100 / 6);
    const decision = sample();
    decision.scores.b = { price: score(7), quality: score(3) };
    expect(flipThreshold(decision)).toBeNull();
  });

  it('updates the unsupported score ratio when evidence is removed', () => {
    expect(gutRatio(sample())).toEqual({ total: 4, gut: 3, ratio: .75 });
    const options = ['a', 'b'].map((id) => ({ id, type: 'note', meta: { role: 'option' } }) as BoardItem);
    expect(gutRatio(sample(), { items: options, edges: [], files: [] })).toEqual({ total: 4, gut: 4, ratio: 1 });
  });

  it('detects unresolved conflicts and distinguishes expired, missing and changed assumptions', () => {
    const conflict = (id: string, status: 'suggested' | 'todo' | 'confirmed' | 'rejected') =>
      ({ id, from: 'a', to: 'b', label: '', arrow: 'none' as const, color: '', meta: { status, relationType: '矛盾冲突' } });
    expect(openConflicts({ edges: [conflict('one', 'suggested'), conflict('two', 'todo'), conflict('three', 'confirmed'), conflict('four', 'rejected')] })
      .map((edge) => edge.id)).toEqual(['one', 'two']);
    const file = { id: 1, size: 10, mtime: 10, hashPartial: 'a' } as ReturnType<Store['getFile']> & {};
    const premise = (id: string, expiresAt: string, sourceFileId: number, sourceFingerprint: string) =>
      ({ id, type: 'note', meta: { role: 'premise', premise: { expiresAt, sourceFileId, sourceFingerprint } } }) as BoardItem;
    const items = [premise('valid', '2030-01-02', 1, clueFingerprint(file)), premise('expired', '2030-01-01', 1, clueFingerprint(file)),
      premise('changed', '2030-01-02', 1, 'old'), premise('missing', '2030-01-02', 2, 'old')];
    expect(premiseAlerts({ items }, new Map([[1, file]]), '2030-01-02')).toEqual([
      { itemId: 'expired', expired: true, changed: false, missing: false },
      { itemId: 'changed', expired: false, changed: true, missing: false },
      { itemId: 'missing', expired: false, changed: false, missing: true },
    ]);
  });
});

describe('project decision persistence', () => {
  it('migrates an existing project, owns a single baseline and requires a locked initial vote before scoring', async () => {
    const old = await Store.open(null, WASM);
    const project = createProject(old, '新旧兼容');
    updateProject(old, project.id, { boardSkin: 'clue' });
    old.db.run('ALTER TABLE projects DROP COLUMN decision_json');
    const db = await Store.open(null, WASM, old.export());
    old.close();
    try {
      expect(getDecision(db, project.id)).toBeNull();
      const decision = changeDecision(db, project.id, { kind: 'start' });
      expect(changeDecision(db, project.id, { kind: 'start' })).toEqual(decision);
      expect(getBoard(db, project.id).items).toHaveLength(1);
      expect(getBoard(db, project.id).items[0]).toMatchObject({ id: decision.baselineItemId, text: '维持现状', meta: { role: 'option' } });
      changeDecision(db, project.id, { kind: 'criteria', criteria: [{ id: 'price', name: '价格', weight: 45 }] });
      const value = { kind: 'score' as const, optionItemId: decision.baselineItemId, criterionId: 'price', value: 8, evidenceEdgeIds: [] };
      expect(() => changeDecision(db, project.id, value)).toThrow('先完成盲投');
      changeDecision(db, project.id, { kind: 'vote', optionItemId: decision.baselineItemId });
      expect(() => changeDecision(db, project.id, { ...value, evidenceEdgeIds: ['fabricated'] })).toThrow('重新选择');
      const updated = changeDecision(db, project.id, value);
      expect(updated.scores[decision.baselineItemId].price).toEqual({ score: 8, evidenceEdgeIds: [], gut: true });
      expect(() => changeDecision(db, project.id, { kind: 'vote', optionItemId: decision.baselineItemId })).toThrow('已经锁定');
      const reopened = await Store.open(null, WASM, db.export());
      expect(getDecision(reopened, project.id)).toEqual(updated);
      reopened.close();
    } finally { db.close(); }
  });

  it('keeps decision scores intact through real AI pair analysis and creates reminders from the undoable board state', async () => {
    const rootPath = tmpDir();
    makeTree(rootPath, { 'quote.txt': '报价已包含运费。', 'draft.txt': '报价未包含运费。' });
    const before = listing(rootPath);
    const store = await Store.open(null, WASM);
    try {
      const root = store.addRoot(rootPath, 'readonly');
      await scanRoot(store, root);
      const files = store.query({ rootId: root.id, allVersions: true });
      const texts = new Map(files.map((file) => [file.id, file.name === 'quote.txt' ? '报价已包含运费。' : '报价未包含运费。']));
      const project = createProject(store, '冲突分析');
      updateProject(store, project.id, { boardSkin: 'clue' });
      const { itemIds: [from, to] } = addFilesToProject(store, project.id, files.map((f) => f.id));
      const decision = changeDecision(store, project.id, { kind: 'start' });
      changeDecision(store, project.id, { kind: 'criteria', criteria: [{ id: 'price', name: '价格', weight: 50 }] });
      changeDecision(store, project.id, { kind: 'vote', optionItemId: decision.baselineItemId });
      const original = changeDecision(store, project.id, { kind: 'score', optionItemId: decision.baselineItemId, criterionId: 'price', value: 8, evidenceEdgeIds: [] });
      const beforeAi = getBoard(store, project.id);
      const raw = beforeAi.items.find((item) => item.id === from)!;
      const other = beforeAi.items.find((item) => item.id === to)!;
      const reply = { relationType: '矛盾冲突', conclusion: '两份报价的运费口径不同', fromQuote: texts.get(raw.fileId!), toQuote: texts.get(other.fileId!),
        impact: '统一运费口径后再比较单价', scores: { [decision.baselineItemId]: { price: { score: 0 } } }, status: 'confirmed' };
      const reader = (file: typeof files[number]) => ({ text: texts.get(file.id)! });
      await expect(analyzePairRelation(store, null, project.id, from, to, {},
        async () => JSON.stringify({ ...reply, fromQuote: '虚构的签名' }), reader)).rejects.toThrow('无法在两端原文');
      expect(getBoard(store, project.id).edges).toHaveLength(0);
      const { edge } = await analyzePairRelation(store, null, project.id, from, to, {}, async () => JSON.stringify(reply), reader);
      expect(edge.meta).toMatchObject({ status: 'suggested', impact: reply.impact, quotes: [{ fileId: raw.fileId }, { fileId: other.fileId }] });
      expect(getDecision(store, project.id)).toEqual(original);
      const suggested = getBoard(store, project.id);
      saveBoard(store, project.id, { ...suggested, edges: [{ ...edge, meta: { ...edge.meta, status: 'todo',
        conflictTask: { title: '确认运费报价', dueDate: '2030-01-05' } } }] });
      expect(listReminders(store, '2030-01-04').some((reminder) => reminder.title === '确认运费报价')).toBe(true);
      saveBoard(store, project.id, suggested);
      expect(listReminders(store, '2030-01-04').some((reminder) => reminder.title === '确认运费报价')).toBe(false);
      expect(getDecision(store, project.id)).toEqual(original);
      expect(listing(rootPath)).toEqual(before);
    } finally { store.close(); }
  });
});
