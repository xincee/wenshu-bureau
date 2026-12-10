import { scoreEvidence, decisionDate, decisionOptions, isRating, parseDecision, type Decision, type DecisionAction } from './decision';
import { getBoard, getProject, MAX_ITEMS, newItemId } from './projects';
import type { Store } from './store';

export function getDecision(store: Store, projectId: number): Decision | null {
  const row = store.get<{ decision_json: string }>('SELECT decision_json FROM projects WHERE id = ?', [projectId]);
  try { return parseDecision(JSON.parse(row?.decision_json || 'null')); } catch { return null; }
}

/** One user action per request, so a stale renderer cannot overwrite an earlier vote or score. */
export function changeDecision(store: Store, projectId: number, action: DecisionAction): Decision {
  const project = getProject(store, projectId);
  if (project?.boardSkin !== 'clue' || project.status !== 'active') throw new Error('请在使用中的线索墙项目里编辑决策');
  const current = getDecision(store, projectId);
  if (action.kind === 'start') {
    if (current) return current;
    const { items } = getBoard(store, projectId);
    if (items.length >= MAX_ITEMS) throw new Error('画布已满');
    const now = Date.now();
    const x = Math.min(0, ...items.map((item) => item.x));
    const y = items.length ? Math.min(...items.map((item) => item.y)) - 165 : 0;
    const z = Math.max(0, ...items.map((item) => item.z)) + 1;
    const baselineItemId = newItemId('opt');
    const decision: Decision = {
      question: project.clueSettings.decisionQuestion, owner: '', baselineItemId, criteria: [], scores: {}, preMortem: [], stopLoss: [],
    };
    store.transaction(() => {
      store.db.run(
        "INSERT INTO project_items (id, project_id, type, x, y, w, h, z, color, text, meta_json, created_at, updated_at) VALUES (?, ?, 'note', ?, ?, 246, 132, ?, 'gray', ?, ?, ?, ?)",
        [baselineItemId, projectId, x, y, z, '维持现状', JSON.stringify({ role: 'option', userFixed: true }), now, now],
      );
      store.db.run('UPDATE projects SET decision_json = ?, updated_at = ? WHERE id = ?', [JSON.stringify(decision), now, projectId]);
    });
    store.touch();
    return decision;
  }
  if (!current) throw new Error('请先开启决策评分');
  const board = getBoard(store, projectId);
  const next = structuredClone(current);
  switch (action.kind) {
    case 'details':
      if (action.reviewDate && !decisionDate(action.reviewDate)) throw new Error('复盘日期无效');
      Object.assign(next, {
        question: action.question, owner: action.owner, reviewDate: action.reviewDate, preMortem: action.preMortem, stopLoss: action.stopLoss,
      });
      break;
    case 'criteria':
      next.criteria = parseDecision({ ...next, criteria: action.criteria })!.criteria;
      if (next.criteria.length !== action.criteria.length) throw new Error('请核对标准名称、权重和最低分');
      break;
    case 'vote':
      if (next.blindVote || Object.values(next.scores).some((row) => Object.keys(row).length)) throw new Error('盲投已经锁定');
      if (!decisionOptions(board.items).some((option) => option.id === action.optionItemId)) throw new Error('该选项不在决策中');
      next.blindVote = { optionItemId: action.optionItemId, at: Date.now() };
      break;
    case 'score': {
      if (!next.blindVote) throw new Error('请先完成盲投');
      if (!decisionOptions(board.items).some((option) => option.id === action.optionItemId) ||
        !next.criteria.some((criterion) => criterion.id === action.criterionId)) throw new Error('该选项或标准不在决策中');
      if (action.value === null) {
        if (next.scores[action.optionItemId]) delete next.scores[action.optionItemId][action.criterionId];
        break;
      }
      if (!isRating(action.value)) throw new Error('分数应在 0 到 10 之间');
      const available = new Set(scoreEvidence(board, action.optionItemId).map((edge) => edge.id));
      const evidenceEdgeIds = [...new Set(action.evidenceEdgeIds)].slice(0, 30);
      if (evidenceEdgeIds.some((id) => !available.has(id))) throw new Error('选中的证物已变更，请重新选择');
      const row = next.scores[action.optionItemId] ??= {};
      row[action.criterionId] = { score: action.value, evidenceEdgeIds, gut: evidenceEdgeIds.length === 0 };
      break;
    }
    default:
      throw new Error('未知的决策操作');
  }
  const valid = parseDecision(next)!;
  store.run('UPDATE projects SET decision_json = ?, updated_at = ? WHERE id = ?', [JSON.stringify(valid), Date.now(), projectId]);
  return valid;
}
