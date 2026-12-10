import { clueFingerprint, object, text } from './clue-types';
import { findDecisionTemplate, type DecisionTemplateId } from './decision-templates';
import type { Board, BoardEdge, BoardItem } from './projects';
import type { FileRow } from './store';

export interface DecisionCriterion {
  id: string;
  name: string;
  weight: number;
  minimum?: number;
}

export interface DecisionScore {
  score: number;
  evidenceEdgeIds: string[];
  gut: boolean;
}

export interface Decision {
  question: string;
  owner: string;
  reviewDate?: string;
  baselineItemId: string;
  criteria: DecisionCriterion[];
  templateId?: DecisionTemplateId;
  peerReviews?: PeerReviewRound[];
  scores: Record<string, Record<string, DecisionScore>>;
  blindVote?: { optionItemId: string; at: number };
  preMortem: string[];
  stopLoss: string[];
  verdict?: DecisionVerdict;
  retrospective?: DecisionRetrospective;
}

export interface DecisionFollowUp { id: string; title: string; assignee: string; dueDate: string }
export interface PeerReviewRound {
  key: string;
  ballots: Record<string, number[]>;
}
export const MAX_REVIEW_OPTIONS = 60;
export const MAX_REVIEW_BALLOTS = 100;
export const MAX_REVIEW_ROUNDS = 20;
export const validReviewKey = (value: unknown): value is string => typeof value === 'string' && /^r-[a-f0-9]{64}$/.test(value);
export const validBallotId = (value: unknown): value is string => typeof value === 'string' && /^b-[a-f0-9]{32}$/.test(value);

export interface DecisionVerdict {
  optionItemId: string;
  at: number;
  by: string;
  rationale: string;
  dissent: string[];
  evidenceItemIds: string[];
  evidenceEdgeIds: string[];
  followUps: DecisionFollowUp[];
  optionNames: Record<string, string>;
  fileNames: Record<number, string>;
  peerReviewKey?: string;
}
export interface DecisionRetrospective {
  result: string;
  decisionQuality: number;
  outcome: number;
  lessons: string;
  at: number;
}
export interface SealDecisionInput {
  optionItemId: string;
  by: string;
  rationale: string;
  dissent: string[];
  reviewDate?: string;
  followUps: Omit<DecisionFollowUp, 'id'>[];
}

export interface DecisionPremise {
  expiresAt?: string;
  sourceFileId?: number;
  sourceFingerprint?: string;
}

export interface ConflictTask {
  title: string;
  dueDate: string;
}

export type DecisionAction =
  | { kind: 'start'; templateId?: DecisionTemplateId; english?: boolean }
  | { kind: 'template'; templateId: DecisionTemplateId; english?: boolean }
  | { kind: 'details'; question: string; owner: string; reviewDate?: string; preMortem: string[]; stopLoss: string[] }
  | { kind: 'criteria'; criteria: DecisionCriterion[] }
  | { kind: 'vote'; optionItemId: string }
  | { kind: 'score'; optionItemId: string; criterionId: string; value: number | null; evidenceEdgeIds: string[] }
  | { kind: 'seal'; input: SealDecisionInput }
  | { kind: 'retrospective'; input: Omit<DecisionRetrospective, 'at'> };

const idPattern = /^[A-Za-z0-9_-]{1,40}$/;
const forbiddenKeys = new Set(Object.getOwnPropertyNames(Object.prototype));
export const validDecisionId = (value: unknown): value is string =>
  typeof value === 'string' && idPattern.test(value) && !forbiddenKeys.has(value);

export const isRating = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10;

export function decisionDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  const day = new Date(`${value}T00:00:00Z`);
  if (!Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value) return value;
}

export function cleanPremise(value: unknown): DecisionPremise | undefined {
  const o = object(value);
  const expiresAt = decisionDate(o?.expiresAt);
  const source = o?.sourceFileId;
  const signature = text(o?.sourceFingerprint, 160);
  const hasSource = typeof source === 'number' && Number.isSafeInteger(source) && source > 0 && signature;
  if (expiresAt || hasSource) return {
    ...(expiresAt && { expiresAt }),
    ...(hasSource && { sourceFileId: source, sourceFingerprint: signature }),
  };
}

export function cleanConflictTask(value: unknown): ConflictTask | undefined {
  const o = object(value);
  const title = text(o?.title, 180);
  const dueDate = decisionDate(o?.dueDate);
  if (title && dueDate) return { title, dueDate };
}

export function parseDecision(value: unknown): Decision | null {
  const o = object(value);
  if (!o || !validDecisionId(o.baselineItemId)) return null;
  const criteria: DecisionCriterion[] = [];
  const criterionIds = new Set<string>();
  for (const raw of Array.isArray(o.criteria) ? o.criteria.slice(0, 20) : []) {
    const row = object(raw);
    const name = text(row?.name, 80);
    if (!row || !validDecisionId(row.id) || criterionIds.has(row.id) || !name ||
      typeof row.weight !== 'number' || row.weight < 0 || row.weight > 100 || !Number.isFinite(row.weight) ||
      (row.minimum !== undefined && !isRating(row.minimum))) continue;
    criterionIds.add(row.id);
    criteria.push({ id: row.id, name, weight: row.weight, minimum: row.minimum });
  }
  const scores: Decision['scores'] = {};
  for (const [option, values] of Object.entries(object(o.scores) ?? {})) {
    if (!validDecisionId(option)) continue;
    const row: Record<string, DecisionScore> = {};
    for (const [criterion, raw] of Object.entries(object(values) ?? {})) {
      const value = object(raw);
      if (!criterionIds.has(criterion) || !value || !isRating(value.score)) continue;
      const evidenceEdgeIds = Array.isArray(value.evidenceEdgeIds)
        ? [...new Set(value.evidenceEdgeIds.filter(validDecisionId))].slice(0, 30) : [];
      row[criterion] = { score: value.score, evidenceEdgeIds, gut: evidenceEdgeIds.length === 0 };
    }
    if (Object.keys(row).length) scores[option] = row;
  }
  const vote = object(o.blindVote);
  const notes = (list: unknown) => (Array.isArray(list) ? list.slice(0, 30).map((entry) => text(entry, 300)).filter(Boolean) : []);
  const rawVerdict = object(o.verdict);
  const stamp = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  const by = text(rawVerdict?.by, 80);
  let verdict: DecisionVerdict | undefined;
  if (rawVerdict && validDecisionId(rawVerdict.optionItemId) && stamp(rawVerdict.at) && by) {
    const followUps = (Array.isArray(rawVerdict.followUps) ? rawVerdict.followUps.slice(0, 30) : []).flatMap((value) => {
      const row = object(value);
      const title = text(row?.title, 180);
      const assignee = text(row?.assignee, 80);
      const dueDate = decisionDate(row?.dueDate);
      return validDecisionId(row?.id) && title && assignee && dueDate ? [{ id: row.id, title, assignee, dueDate }] : [];
    });
    verdict = {
      optionItemId: rawVerdict.optionItemId, by, at: rawVerdict.at, rationale: text(rawVerdict.rationale, 1800),
      dissent: notes(rawVerdict.dissent), followUps,
      evidenceItemIds: Array.isArray(rawVerdict.evidenceItemIds) ? rawVerdict.evidenceItemIds.filter(validDecisionId).slice(0, 300) : [],
      evidenceEdgeIds: Array.isArray(rawVerdict.evidenceEdgeIds) ? rawVerdict.evidenceEdgeIds.filter(validDecisionId).slice(0, 12000) : [],
      optionNames: Object.fromEntries(Object.entries(object(rawVerdict.optionNames) ?? {}).filter(([id]) => validDecisionId(id))
        .map(([id, name]) => [id, text(name, 300)])),
      fileNames: Object.fromEntries(Object.entries(object(rawVerdict.fileNames) ?? {}).filter(([id]) => /^\d+$/.test(id))
        .map(([id, name]) => [id, text(name, 300)])),
      ...(validReviewKey(rawVerdict.peerReviewKey) && { peerReviewKey: rawVerdict.peerReviewKey }),
    };
  }
  const review = object(o.retrospective);
  const retrospective = verdict && review && isRating(review.decisionQuality) && isRating(review.outcome) && stamp(review.at) ? {
    result: text(review.result, 3000), decisionQuality: review.decisionQuality, outcome: review.outcome,
    lessons: text(review.lessons, 1800), at: review.at,
  } : undefined;
  const templateId = findDecisionTemplate(o.templateId)?.id;
  const peerReviews: PeerReviewRound[] = [];
  for (const raw of Array.isArray(o.peerReviews) ? o.peerReviews.slice(0, MAX_REVIEW_ROUNDS) : []) {
    const round = object(raw);
    if (!validReviewKey(round?.key) || peerReviews.some((entry) => entry.key === round.key)) continue;
    const ballots = Object.fromEntries(Object.entries(object(round.ballots) ?? {}).slice(0, MAX_REVIEW_BALLOTS)
      .filter(([id, scores]) => validBallotId(id) && Array.isArray(scores) && scores.length > 0 &&
        scores.length <= MAX_REVIEW_OPTIONS * 20 && scores.every(isRating))) as PeerReviewRound['ballots'];
    if (Object.keys(ballots).length) peerReviews.push({ key: round.key, ballots });
  }
  return {
    question: text(o.question, 600), owner: text(o.owner, 80), reviewDate: decisionDate(o.reviewDate),
    baselineItemId: o.baselineItemId, criteria, scores, preMortem: notes(o.preMortem), stopLoss: notes(o.stopLoss),
    ...(templateId && { templateId }), ...(peerReviews.length && { peerReviews }),
    blindVote: vote && validDecisionId(vote.optionItemId) && typeof vote.at === 'number' && Number.isFinite(vote.at)
      ? { optionItemId: vote.optionItemId, at: vote.at } : undefined,
    ...(verdict && { verdict }),
    ...(retrospective && { retrospective }),
  };
}

export function decisionOptions(items: BoardItem[]): BoardItem[] {
  return items.filter((item) => item.meta?.role === 'option' && item.type !== 'frame');
}

export function weightedTotals(decision: Decision, ids = Object.keys(decision.scores)) {
  const required = decision.criteria.filter((c) => c.weight > 0 || c.minimum !== undefined);
  const weight = required.reduce((sum, c) => sum + c.weight, 0);
  return ids.map((optionItemId) => {
    const scores = decision.scores[optionItemId] ?? {};
    const vetoes = required.filter((c) => c.minimum !== undefined && scores[c.id] && scores[c.id].score < c.minimum).map((c) => c.id);
    const missing = required.filter((c) => !scores[c.id]).map((c) => c.id);
    const total = missing.length || !weight ? null
      : required.reduce((sum, c) => sum + scores[c.id].score * c.weight, 0) / weight;
    return { optionItemId, total, vetoes, missing };
  });
}

export function blindClash(decision: Decision, ids = Object.keys(decision.scores)) {
  const rows = weightedTotals(decision, ids).filter((row) => !row.vetoes.length);
  const vote = decision.blindVote;
  if (!vote || !ids.includes(vote.optionItemId) || rows.some((row) => row.total === null)) return null;
  const highest = Math.max(-Infinity, ...rows.map((row) => row.total!));
  const leaders = rows.filter((row) => Math.abs(row.total! - highest) < 1e-8).map((row) => row.optionItemId);
  return leaders.length && !leaders.includes(vote.optionItemId) ? { voted: vote.optionItemId, leaders } : null;
}

/** Vary one weight (percentage points), allocating the rest in proportion to their current weights. */
export function flipThreshold(decision: Decision, ids = Object.keys(decision.scores)) {
  const rows = weightedTotals(decision, ids).filter((row) => !row.vetoes.length);
  if (rows.length < 2 || rows.some((row) => row.total === null)) return null;
  rows.sort((a, b) => b.total! - a.total!);
  const [leader, ...others] = rows;
  const totalWeight = decision.criteria.reduce((sum, criterion) => sum + criterion.weight, 0);
  if (!totalWeight) return null;
  let nearest: { criterionId: string; leader: string; challenger: string; change: number; from: number; to: number } | null = null;
  for (const criterion of decision.criteria) {
    const from = criterion.weight / totalWeight;
    if (from >= 1) continue;
    for (const other of others) {
      const own = decision.scores[leader.optionItemId]?.[criterion.id];
      const theirs = decision.scores[other.optionItemId]?.[criterion.id];
      if (!own || !theirs) continue;
      const currentGap = leader.total! - other.total!;
      const criterionGap = own.score - theirs.score;
      const otherGap = (currentGap - from * criterionGap) / (1 - from);
      const slope = criterionGap - otherGap;
      if (Math.abs(slope) < 1e-8) continue;
      const limit = slope < 0 ? 1 : 0;
      if (currentGap + slope * (limit - from) >= -1e-8) continue;
      const to = from - currentGap / slope;
      const change = (to - from) * 100;
      if (!nearest || Math.abs(change) < Math.abs(nearest.change)) {
        nearest = { criterionId: criterion.id, leader: leader.optionItemId, challenger: other.optionItemId, change, from: from * 100, to: to * 100 };
      }
    }
  }
  return nearest;
}

export function scoreEvidence(board: Pick<Board, 'items' | 'edges' | 'files'>, optionItemId: string): BoardEdge[] {
  const files = new Set(board.files.map((f) => f.id));
  return board.edges.filter((edge) => (edge.from === optionItemId || edge.to === optionItemId) &&
    edge.meta?.status === 'confirmed' && !edge.meta.suggested && edge.meta.relationType !== '矛盾冲突' &&
    edge.meta.quotes?.some((quote) => files.has(quote.fileId)));
}

export function gutRatio(decision: Decision, board?: Pick<Board, 'items' | 'edges' | 'files'>) {
  let gut = 0;
  let total = 0;
  const ids = board ? decisionOptions(board.items).map((item) => item.id) : Object.keys(decision.scores);
  for (const id of ids) {
    const qualified = board && new Set(scoreEvidence(board, id).map((edge) => edge.id));
    for (const score of Object.values(decision.scores[id] ?? {})) {
      total++;
      if (qualified ? !score.evidenceEdgeIds.some((edgeId) => qualified.has(edgeId)) : score.gut) gut++;
    }
  }
  return { gut, total, ratio: total ? gut / total : 0 };
}

export function openConflicts(board: Pick<Board, 'edges'>): BoardEdge[] {
  return board.edges.filter((edge) => edge.meta?.relationType === '矛盾冲突' &&
    edge.meta.status !== 'confirmed' && edge.meta.status !== 'rejected');
}

export function premiseAlerts(board: Pick<Board, 'items'>, files: ReadonlyMap<number, FileRow>, today: string) {
  return board.items.flatMap((item) => {
    const p = item.meta?.premise;
    if (item.meta?.role !== 'premise' || !p) return [];
    const source = p.sourceFileId ? files.get(p.sourceFileId) : undefined;
    const changed = !!source && !!p.sourceFingerprint && clueFingerprint(source) !== p.sourceFingerprint;
    const missing = !!p.sourceFileId && !source;
    const expired = !!p.expiresAt && p.expiresAt < today;
    return expired || changed || missing ? [{ itemId: item.id, expired, changed, missing }] : [];
  });
}
