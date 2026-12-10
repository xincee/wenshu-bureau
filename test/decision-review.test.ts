import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { csvCell } from '../src/core/admin';
import { parseSpreadsheetPreview } from '../src/core/content';
import { changeDecision, decisionReviewContext, decisionView, getDecision, importDecisionReviews, reopenDecision, similarDecisions } from '../src/core/decision-project';
import { collectReviewSheets, createReviewSheet, readReviewSheet, reviewPacket, summarizeReview } from '../src/core/decision-review';
import { DECISION_TEMPLATES } from '../src/core/decision-templates';
import type { Decision } from '../src/core/decision';
import { exportDecisionDocx } from '../src/core/exportDocx';
import { createProject, getBoard, getProject, saveBoard, setArchived, updateProject, type BoardItem } from '../src/core/projects';
import { Store } from '../src/core/store';
import { WASM } from './helpers';

const decision: Decision = {
  question: '比较供方', owner: '', baselineItemId: 'baseline', scores: {}, preMortem: [], stopLoss: [],
  criteria: [{ id: 'cost', name: '成本', weight: 70 }, { id: 'time', name: '交期', weight: 30, minimum: 6 }],
};
const option = (id: string, text: string): BoardItem => ({
  id, text, type: 'note', fileId: null, fileName: '', filePath: '', kbId: null, color: '', x: 0, y: 0, w: 240, h: 120, z: 0,
  meta: { role: 'option' },
});
const options = [option('a', '=供方 A, 报价单'), option('baseline', '维持现状')];
const encode = (text: string) => new TextEncoder().encode(text);
const unpack = (csv: string) => parseSpreadsheetPreview(encode(csv), 'csv').sheets[0].rows;
const repack = (rows: string[][]) => encode(rows.map((row) => row.map(csvCell).join(',')).join('\r\n'));
function fill(csv: string, scores: number[]) {
  const rows = unpack(csv);
  for (const [index, score] of scores.entries()) rows[index + 4][5] = String(score);
  return repack(rows);
}
const createCase = (db: Store, title: string) => {
  const project = createProject(db, title);
  updateProject(db, project.id, { boardSkin: 'clue' });
  return project.id;
};

describe('decision collaboration', () => {
  it('starts from any template, keeps an existing question, and preserves the singular baseline', async () => {
    const db = await Store.open(null, WASM);
    try {
      for (const template of DECISION_TEMPLATES) {
        const id = createCase(db, `模板 ${template.id}`);
        const result = changeDecision(db, id, { kind: 'start', templateId: template.id, english: template.id === 'hiring' });
        expect(result.criteria).toHaveLength(5);
        expect(result.criteria.reduce((sum, row) => sum + row.weight, 0)).toBe(100);
        expect(result.criteria.every((row) => row.minimum === undefined)).toBe(true);
        expect(getDecision(db, id)?.templateId).toBe(template.id);
        expect(changeDecision(db, id, { kind: 'start' }).baselineItemId).toBe(result.baselineItemId);
        expect(getBoard(db, id).items).toHaveLength(1);
        if (template.id === 'hiring') expect(result.criteria[0].name).toBe('Required skills');
      }
      const id = createCase(db, '现有决策');
      const initial = changeDecision(db, id, { kind: 'start' });
      changeDecision(db, id, { kind: 'details', question: '用哪家工厂交付首批订单？', owner: '', preMortem: ['交期变动'], stopLoss: [] });
      const result = changeDecision(db, id, { kind: 'template', templateId: 'supplier' });
      expect(result).toMatchObject({ question: '用哪家工厂交付首批订单？', baselineItemId: initial.baselineItemId, preMortem: ['交期变动'] });
      expect(() => changeDecision(db, id, { kind: 'template', templateId: 'budget' })).toThrow('已有评分标准');
    } finally { db.close(); }
  });

  it('uses one anonymous submission ID per sheet and isolates stale and invalid sheets', () => {
    const packet = reviewPacket(17, decision, options);
    const first = createReviewSheet(packet);
    const second = createReviewSheet(packet);
    expect(first.ballotId).not.toBe(second.ballotId);
    expect(first.csv).toContain(`"'=供方 A, 报价单"`);
    const one = fill(first.csv, [0, 9, 6, 7]);
    const two = fill(second.csv, [10, 5, 8, 4]);
    const result = collectReviewSheets(decision, packet, [one, two, one]);
    expect(result).toMatchObject({ imported: 2, duplicates: 1 });
    expect(readReviewSheet(packet, one).scores).toEqual([0, 9, 6, 7]);
    const summary = summarizeReview({ ...decision, peerReviews: result.peerReviews }, packet);
    expect(summary.received).toBe(2);
    expect(summary.rows.find((row) => row.optionId === 'a')).toMatchObject({ mean: 5.6, min: 2.7, max: 8.5, belowMinimum: 1 });
    expect(reviewPacket(17, decision, options.map((item) => ({ ...item, x: 200 }))).key).toBe(packet.key);
    expect(() => readReviewSheet(reviewPacket(18, decision, options), one)).toThrow('其他项目');
    const changed = reviewPacket(17, { ...decision, criteria: decision.criteria.map((entry) => ({ ...entry, weight: 50 })) }, options);
    expect(() => readReviewSheet(changed, one)).toThrow('较早的评分标准');
    expect(() => readReviewSheet(packet, fill(first.csv, [0, 11, 6, 7]))).toThrow('0–10');
    const altered = unpack(first.csv);
    altered[4][3] = '1';
    altered[4][5] = '5';
    expect(() => readReviewSheet(packet, repack(altered))).toThrow('标准已修改');
    expect(() => readReviewSheet(packet, fill(first.csv, [0, 5, 6]))).toThrow('每行需填写');
  });

  it('keeps anonymous imports atomic, includes the summary in Word, and finds matching closed cases', async () => {
    const db = await Store.open(null, WASM);
    try {
      const id = createCase(db, '轮毂采购第一批');
      const active = changeDecision(db, id, { kind: 'start', templateId: 'supplier' });
      const board = getBoard(db, id);
      saveBoard(db, id, { items: [...board.items, option('supplier-a', '候选供方')], edges: [] });
      const packet = decisionReviewContext(db, id).packet;
      const csv = createReviewSheet(packet).csv;
      const valid = fill(csv, Array(10).fill(8));
      expect(() => importDecisionReviews(db, id, [valid, encode('wrong')])).toThrow('匿名评分表 CSV');
      expect(getDecision(db, id)?.peerReviews).toBeUndefined();
      expect(importDecisionReviews(db, id, [valid]).summary.received).toBe(1);
      const state = getDecision(db, id)!;
      expect(decisionView(state).peerReviews).toBeUndefined();
      expect(state.scores).toEqual({});
      expect(state.blindVote).toBeUndefined();
      const closed = changeDecision(db, id, { kind: 'seal', input: {
        optionItemId: 'supplier-a', by: '负责人', rationale: '证物支持继续推进。', dissent: [], followUps: [],
      } });
      expect(closed.verdict?.peerReviewKey).toBe(packet.key);
      expect(() => importDecisionReviews(db, id, [valid])).toThrow('只读');
      const xml = new TextDecoder().decode(unzipSync(await exportDecisionDocx(getProject(db, id)!, closed, []))['word/document.xml']);
      expect(xml).toContain('匿名评分汇总');
      expect(xml).toContain('平均加权分 8.00');
      expect(xml).not.toContain(csv.slice(csv.indexOf('b-'), csv.indexOf('b-') + 34));
      setArchived(db, id, true);
      const other = createCase(db, '预算');
      const otherDecision = changeDecision(db, other, { kind: 'start', templateId: 'budget' });
      changeDecision(db, other, { kind: 'seal', input: {
        optionItemId: otherDecision.baselineItemId, by: '负责人', rationale: '继续。', dissent: [], followUps: [],
      } });
      const reopened = reopenDecision(db, id);
      expect(getDecision(db, reopened.id)).toMatchObject({ templateId: 'supplier', baselineItemId: active.baselineItemId });
      expect(getDecision(db, reopened.id)?.peerReviews).toBeUndefined();
      expect(similarDecisions(db, reopened.id)).toEqual([expect.objectContaining({ id, sameTemplate: true, option: '候选供方' })]);
    } finally { db.close(); }
  });
});
