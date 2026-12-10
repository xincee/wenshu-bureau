import { scoreEvidence, decisionDate, decisionOptions, isRating, parseDecision, weightedTotals, type Decision, type DecisionAction } from './decision';
import { collectReviewSheets, reviewPacket, summarizeReview } from './decision-review';
import { applyDecisionTemplate } from './decision-templates';
import { queryTerms } from './kbsearch';
import { createProject, getBoard, getProject, listProjects, parseEdgeMeta, MAX_ITEMS, newItemId } from './projects';
import type { Store } from './store';

export function getDecision(store: Store, projectId: number): Decision | null {
  const row = store.get<{ decision_json: string }>('SELECT decision_json FROM projects WHERE id = ?', [projectId]);
  try { return parseDecision(JSON.parse(row?.decision_json || 'null')); } catch { return null; }
}

export function decisionView(decision: Decision): Decision {
  const { peerReviews: _reviews, ...view } = decision;
  return view;
}

export function decisionReviewContext(store: Store, projectId: number, editable = false) {
  const project = getProject(store, projectId);
  const decision = getDecision(store, projectId);
  if (!project || !decision) throw new Error('请先开启决策评分');
  if (editable && (project.boardSkin !== 'clue' || project.status !== 'active' || decision.verdict)) {
    throw new Error('当前决策为只读');
  }
  const packet = reviewPacket(projectId, decision, getBoard(store, projectId).items);
  return { project, decision, packet };
}

export function importDecisionReviews(store: Store, projectId: number, sheets: Uint8Array[]) {
  const { decision, packet } = decisionReviewContext(store, projectId, true);
  const { imported, duplicates, peerReviews } = collectReviewSheets(decision, packet, sheets);
  const next = { ...decision, peerReviews };
  if (imported) store.run('UPDATE projects SET decision_json = ?, updated_at = ? WHERE id = ?', [JSON.stringify(next), Date.now(), projectId]);
  return { imported, duplicates, summary: summarizeReview(next, packet) };
}

export interface SimilarDecision {
  id: number;
  name: string;
  question: string;
  option: string;
  closedAt: number;
  sameTemplate: boolean;
  similarQuestion: boolean;
  lessons?: string;
}

export function similarDecisions(store: Store, projectId: number): SimilarDecision[] {
  const project = getProject(store, projectId);
  if (!project) throw new Error('项目不存在');
  const decision = getDecision(store, projectId);
  const question = decision?.question || project.clueSettings.decisionQuestion || project.name;
  const terms = new Set(queryTerms(question));
  return store.all<{ id: number; name: string; decision_json: string }>(
    "SELECT id, name, decision_json FROM projects WHERE id <> ? AND decision_json <> ''", [projectId],
  ).flatMap((row) => {
    let past: Decision | null;
    try { past = parseDecision(JSON.parse(row.decision_json)); } catch { return []; }
    const verdict = past?.verdict;
    if (!past || !verdict) return [];
    const otherTerms = queryTerms(past.question || row.name);
    const overlap = otherTerms.filter((term) => terms.has(term)).length;
    const similarity = overlap / (terms.size + otherTerms.length - overlap || 1);
    const similarQuestion = overlap >= 2 && similarity >= 0.21;
    const sameTemplate = !!decision?.templateId && decision.templateId === past.templateId;
    if (!similarQuestion && !sameTemplate) return [];
    return [{
      id: row.id, name: row.name, question: past.question, option: verdict.optionNames[verdict.optionItemId] ?? '',
      closedAt: verdict.at, sameTemplate, similarQuestion, lessons: past.retrospective?.lessons, rank: similarity + (sameTemplate ? .25 : 0),
    }];
  }).sort((a, b) => b.rank - a.rank || b.closedAt - a.closedAt || b.id - a.id)
    .slice(0, 4).map(({ rank: _rank, ...entry }) => entry);
}

/** One user action per request, so a stale renderer cannot overwrite an earlier vote or score. */
export function changeDecision(store: Store, projectId: number, action: DecisionAction): Decision {
  const project = getProject(store, projectId);
  if (!project || project.boardSkin !== 'clue' && action.kind !== 'retrospective' || project.status !== 'active' && action.kind !== 'retrospective') {
    throw new Error('请在使用中的线索墙项目里编辑决策');
  }
  const current = getDecision(store, projectId);
  if (current?.verdict && action.kind !== 'retrospective') throw new Error('该决策已结案，记录为只读');
  if (action.kind === 'start') {
    if (current) return current;
    const template = action.templateId === undefined ? undefined : applyDecisionTemplate(action.templateId, action.english);
    const { items } = getBoard(store, projectId);
    if (items.length >= MAX_ITEMS) throw new Error('画布已满');
    const now = Date.now();
    const x = Math.min(0, ...items.map((item) => item.x));
    const y = items.length ? Math.min(...items.map((item) => item.y)) - 165 : 0;
    const z = Math.max(0, ...items.map((item) => item.z)) + 1;
    const baselineItemId = newItemId('opt');
    const decision: Decision = {
      question: project.clueSettings.decisionQuestion || template?.question || '', owner: '', baselineItemId,
      criteria: template?.criteria ?? [], templateId: template?.templateId, scores: {}, preMortem: [], stopLoss: [],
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
    case 'template': {
      if (next.criteria.length) throw new Error('已有评分标准，请在空白方案中使用模板');
      const template = applyDecisionTemplate(action.templateId, action.english);
      Object.assign(next, template, { question: next.question || template.question });
      break;
    }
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
    case 'seal': {
      const input = action.input;
      const options = decisionOptions(board.items);
      if (!options.some((item) => item.id === input.optionItemId)) throw new Error('请选一个有效方案');
      if (!input.by.trim() || !input.rationale.trim()) throw new Error('请填写拍板人和决策理由');
      if (input.reviewDate && !decisionDate(input.reviewDate)) throw new Error('复盘日期无效');
      if (input.followUps.length > 30 || input.followUps.some((task) => !task.title.trim() || !task.assignee.trim() || !decisionDate(task.dueDate))) {
        throw new Error('请填写每条执行事项的内容、负责人和截止日期');
      }
      if (weightedTotals(next, [input.optionItemId])[0].vetoes.length) throw new Error('选中的方案未达到底线标准');
      const links = new Set(Object.values(next.scores[input.optionItemId] ?? {}).flatMap((entry) => entry.evidenceEdgeIds));
      const evidenceItemIds = [...new Set(scoreEvidence(board, input.optionItemId).filter((edge) => links.has(edge.id))
        .flatMap((edge) => edge.meta?.quotes?.map((quote) => quote.itemId) ?? []))];
      const evidenceEdgeIds = [...new Set(options.flatMap((option) => {
        const referenced = new Set(Object.values(next.scores[option.id] ?? {}).flatMap((entry) => entry.evidenceEdgeIds));
        return scoreEvidence(board, option.id).filter((edge) => referenced.has(edge.id)).map((edge) => edge.id);
      }))];
      next.reviewDate = input.reviewDate;
      next.owner = input.by;
      next.verdict = {
        optionItemId: input.optionItemId, by: input.by, at: Date.now(), rationale: input.rationale, dissent: input.dissent,
        evidenceItemIds, evidenceEdgeIds, followUps: input.followUps.map((task) => ({ ...task, id: newItemId('task') })),
        optionNames: Object.fromEntries(options.map((item) => [item.id, item.text || item.fileName || '未命名选项'])),
        fileNames: Object.fromEntries(board.files.map((file) => [file.id, file.name])),
        ...(next.peerReviews?.length && { peerReviewKey: reviewPacket(projectId, next, board.items).key }),
      };
      break;
    }
    case 'retrospective': {
      if (!next.verdict) throw new Error('结案后才可记录复盘');
      const input = action.input;
      if (!input.result.trim() || !isRating(input.decisionQuality) || !isRating(input.outcome)) {
        throw new Error('请填写实际结果，并分别给决策质量和结果打 0 到 10 分');
      }
      next.retrospective = { ...input, at: Date.now() };
      break;
    }
    default:
      throw new Error('未知的决策操作');
  }
  const valid = parseDecision(next)!;
  const now = Date.now();
  const write = () => store.run('UPDATE projects SET decision_json = ?, updated_at = ? WHERE id = ?', [JSON.stringify(valid), now, projectId]);
  if (action.kind === 'seal' && board.items.length < MAX_ITEMS && !board.items.some((item) => item.type === 'frame')) {
    store.transaction(() => {
      const x = Math.max(0, ...board.items.map((item) => item.x + item.w)) + 35;
      const y = Math.min(0, ...board.items.map((item) => item.y));
      store.db.run(
        "INSERT INTO project_items (id, project_id, type, x, y, w, h, z, color, text, meta_json, created_at, updated_at) VALUES (?, ?, 'frame', ?, ?, 235, 106, 0, 'gray', ?, ?, ?, ?)",
        [newItemId('case'), projectId, x, y, project.name, JSON.stringify({ role: 'case', userFixed: true }), now, now],
      );
      write();
    });
  } else write();
  return valid;
}

export function reopenDecision(store: Store, projectId: number) {
  const prior = getDecision(store, projectId);
  const project = getProject(store, projectId);
  if (!project || !prior?.verdict) throw new Error('请先完成原案结案');
  const names = new Set(listProjects(store).map((item) => item.name.toLowerCase()));
  const prefix = project.name.slice(0, 64);
  let suffix = 1;
  while (names.has(`${prefix} · 重新立案${suffix === 1 ? '' : ` ${suffix}`}`.toLowerCase())) suffix++;
  const name = `${prefix} · 重新立案${suffix === 1 ? '' : ` ${suffix}`}`;
  return store.transaction(() => {
    const copy = createProject(store, name, project.description);
    const draft: Decision = { ...prior, scores: {}, blindVote: undefined, verdict: undefined,
      retrospective: undefined, reviewDate: undefined, peerReviews: undefined };
    store.db.run("UPDATE projects SET board_skin = 'clue', decision_json = ?, clue_settings = ?, color = ?, viewport = (SELECT viewport FROM projects WHERE id = ?) WHERE id = ?", [
      JSON.stringify(draft), JSON.stringify({ ...project.clueSettings, cloudHost: '', autoNew: false, folders: [], decisionQuestion: draft.question }),
      project.color, projectId, copy.id,
    ]);
    store.db.run(`INSERT INTO project_items (id, project_id, type, file_id, file_name, file_path, x, y, w, h, z, color, text, kb_id, meta_json, created_at, updated_at)
      SELECT id, ?, type, file_id, file_name, file_path, x, y, w, h, z, color, text, kb_id, meta_json, created_at, updated_at FROM project_items WHERE project_id = ? ORDER BY rowid`,
      [copy.id, projectId]);
    store.db.run(`INSERT INTO project_edges (id, project_id, from_id, to_id, label, arrow, color, kind, meta_json)
      SELECT id, ?, from_id, to_id, label, arrow, color, kind, meta_json FROM project_edges WHERE project_id = ? ORDER BY rowid`, [copy.id, projectId]);
    for (const row of store.all<{ id: string; meta_json: string }>('SELECT id, meta_json FROM project_edges WHERE project_id = ?', [copy.id])) {
      const meta = parseEdgeMeta(row.meta_json);
      if (meta?.status === 'todo') store.db.run('UPDATE project_edges SET meta_json = ? WHERE project_id = ? AND id = ?',
        [JSON.stringify({ ...meta, status: 'suggested', suggested: true, conflictTask: undefined }), copy.id, row.id]);
    }
    store.db.run("UPDATE project_notes SET body = COALESCE((SELECT body FROM project_notes WHERE project_id = ?), '') WHERE project_id = ?", [projectId, copy.id]);
    return getProject(store, copy.id)!;
  });
}
