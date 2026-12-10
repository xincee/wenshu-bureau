import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { analyzePairRelation } from '../src/core/boardai';
import { clueFingerprint } from '../src/core/clue-types';
import { blindClash, flipThreshold, gutRatio, openConflicts, premiseAlerts, weightedTotals, type Decision } from '../src/core/decision';
import { changeDecision, getDecision, reopenDecision } from '../src/core/decision-project';
import { exportDecisionDocx } from '../src/core/exportDocx';
import { listReminders } from '../src/core/reminders';
import { scanRoot } from '../src/core/indexer';
import { addFilesToProject, createProject, getBoard, getProject, saveBoard, updateBoardItemMeta, updateProject, type BoardItem } from '../src/core/projects';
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
    makeTree(rootPath, { 'quote.txt': '订单号：PO-701\n报价已包含运费。', 'draft.txt': '订单号：PO-701\n报价未包含运费。' });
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
      const reader = (file: typeof files[number]) => ({ text: `订单号：PO-701\n${texts.get(file.id)!}` });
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

it('seals a case, exports the decision record, preserves it in a new case, and keeps review scores distinct', async () => {
  const store = await Store.open(null, WASM);
  try {
    const project = createProject(store, '年度方案');
    updateProject(store, project.id, { boardSkin: 'clue' });
    const { baselineItemId } = changeDecision(store, project.id, { kind: 'start' });
    changeDecision(store, project.id, { kind: 'details', question: '比较采购合同', owner: '林经理',
      preMortem: ['到货延期'], stopLoss: ['退货率持续偏高'] });
    changeDecision(store, project.id, { kind: 'criteria', criteria: [{ id: 'risk', name: '风险控制', weight: 50, minimum: 6 }] });
    changeDecision(store, project.id, { kind: 'vote', optionItemId: baselineItemId });
    const scoreRequest = { kind: 'score' as const, optionItemId: baselineItemId, criterionId: 'risk', evidenceEdgeIds: [] };
    changeDecision(store, project.id, { ...scoreRequest, value: 5 });
    const seal = { kind: 'seal' as const, input: { optionItemId: baselineItemId, by: '林经理', rationale: '履约风险可控',
      dissent: ['应多比较一家供方'], reviewDate: '2030-01-10',
      followUps: [{ title: '跟进交货进度', assignee: '采购同事', dueDate: '2030-01-08' }] } };
    expect(() => changeDecision(store, project.id, seal)).toThrow('未达到底线');
    changeDecision(store, project.id, { ...scoreRequest, value: 7 });
    const before = getBoard(store, project.id);
    saveBoard(store, project.id, { ...before, items: [...before.items, {
      id: 'term', type: 'note', text: '旧报价有效期', meta: { role: 'premise', premise: { expiresAt: '2030-01-02' } },
    }] });
    const closed = changeDecision(store, project.id, seal);
    const frozen = getBoard(store, project.id);
    expect(getProject(store, project.id)?.decisionClosedAt).toBe(closed.verdict?.at);
    expect(frozen.items.some((item) => item.meta?.role === 'case')).toBe(true);
    expect(() => saveBoard(store, project.id, { items: [], edges: [] })).toThrow('只读');
    expect(() => updateBoardItemMeta(store, project.id, baselineItemId, { role: 'premise' })).toThrow('只读');
    expect(() => changeDecision(store, project.id, { ...scoreRequest, value: 9 })).toThrow('只读');
    expect(listReminders(store, '2030-01-03').map((reminder) => reminder.title)).toEqual(expect.arrayContaining([
      '前提变了：旧报价有效期', '跟进交货进度', '复盘 · 年度方案',
    ]));
    const rendered = unzipSync(await exportDecisionDocx(getProject(store, project.id)!, closed, frozen.edges));
    const xml = new TextDecoder().decode(rendered['word/document.xml']);
    for (const heading of ['决策记录', '风险控制', '7.00', '林经理', '反对意见', '到货延期', '退货率持续偏高', '跟进交货进度']) expect(xml).toContain(heading);
    const copy = reopenDecision(store, project.id);
    expect(copy.name).toBe('年度方案 · 重新立案');
    const reopened = getDecision(store, copy.id);
    expect(reopened).toMatchObject({ question: closed.question, scores: {} });
    expect(reopened?.verdict).toBeUndefined();
    expect(getBoard(store, copy.id).items).toEqual(frozen.items);
    expect(getBoard(store, project.id)).toEqual(frozen);
    const reviewed = changeDecision(store, project.id, { kind: 'retrospective', input: { result: '交付按期完成', decisionQuality: 6, outcome: 9, lessons: '提前确认口径' } });
    expect(reviewed.retrospective).toMatchObject({ decisionQuality: 6, outcome: 9 });
    expect(reviewed.scores).toEqual(closed.scores);
    expect(listReminders(store, '2030-01-03').filter((reminder) => reminder.title === '跟进交货进度')).toHaveLength(1);
    expect(listReminders(store, '2030-01-03').some((reminder) => reminder.title === '复盘 · 年度方案')).toBe(false);
  } finally { store.close(); }
});
