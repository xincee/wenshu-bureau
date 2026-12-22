import { createHash, randomUUID } from 'node:crypto';
import { csvCell } from './admin';
import { text } from './clue-types';
import { parseSpreadsheetPreview } from './content';
import {
  decisionOptions, isRating, MAX_REVIEW_BALLOTS, MAX_REVIEW_OPTIONS, MAX_REVIEW_ROUNDS, validBallotId,
  type Decision, type DecisionCriterion, type PeerReviewRound,
} from './decision';
import type { BoardItem } from './projects';

interface PeerOption { id: string; name: string }
export interface ReviewPacket {
  key: string;
  question: string;
  options: PeerOption[];
  criteria: DecisionCriterion[];
}
export interface PeerReviewSummary {
  ready: boolean;
  optionCount: number;
  received: number;
  hasPastRounds: boolean;
  rows: { optionId: string; name: string; mean: number; min: number; max: number; belowMinimum: number }[];
}

const SHEET_LABEL = 'Vektor 匿名评分表';
const FORMAT = 'Bureau-review-v1';
const HEADINGS = ['项目行号', '方案', '评分标准', '权重', '底线分', '评分（0–10）'];
export const MAX_REVIEW_BYTES = 2 * 1024 * 1024;

/** Pin the question, option labels and scoring scale, and ignore viewport and card placement. */
export function reviewPacket(projectId: number, decision: Decision, items: BoardItem[]): ReviewPacket {
  const options = decision.verdict
    ? Object.entries(decision.verdict.optionNames).map(([id, name]) => ({ id, name }))
    : decisionOptions(items).map((item) => ({ id: item.id, name: text(item.text || item.fileName, 300) || '未命名选项' }));
  options.sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const { question, criteria } = decision;
  const hash = createHash('sha256').update(JSON.stringify([
    projectId, decision.baselineItemId, question, options, criteria.map(({ id, name, weight, minimum }) => [id, name, weight, minimum]),
  ])).digest('hex');
  return { key: decision.verdict?.peerReviewKey ?? `r-${hash}`, question, options, criteria };
}

function reviewReady(packet: ReviewPacket) {
  return packet.options.length >= 2 && packet.options.length <= MAX_REVIEW_OPTIONS && packet.criteria.some((entry) => entry.weight > 0);
}

function checkPacket(packet: ReviewPacket) {
  if (!reviewReady(packet)) throw new Error(`匿名评分需要 2 至 ${MAX_REVIEW_OPTIONS} 个方案和至少一项有权重的标准`);
}

function scoreRows(packet: ReviewPacket) {
  return packet.options.flatMap((option, i) => packet.criteria.map((criterion, j) => ({
    rowId: `R-${i * packet.criteria.length + j + 1}`, option, criterion,
  })));
}

// Keep spreadsheet software from evaluating formulas or converting labels such as 001.
const plainCell = (value: string) => /^[\s\uFEFF]*(?:[=+@\d-]|(?:true|false)\s*$)/iu.test(value) || /^[\t\r\n]/.test(value)
  ? `'${value}` : value;
const sameLabel = (cell: string, label: string) => {
  const normalized = cell.replaceAll('\r\n', '\n');
  const expected = label.replaceAll('\r\n', '\n');
  return normalized === expected || normalized === plainCell(expected);
};

export function createReviewSheet(packet: ReviewPacket) {
  checkPacket(packet);
  const ballotId = `b-${randomUUID().replaceAll('-', '')}`;
  const rows = [
    [SHEET_LABEL, FORMAT, packet.key, ballotId],
    ['决策问题', plainCell(packet.question)],
    ['填写说明', '逐行填写最后一列 0–10 分，保存为 CSV。请保留表头及第 1 列。每位评审使用一份单独导出的表。'],
    HEADINGS,
    ...scoreRows(packet).map(({ rowId, option, criterion }) =>
      [rowId, plainCell(option.name), plainCell(criterion.name), criterion.weight, criterion.minimum ?? '', '']),
  ];
  return { ballotId, csv: `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n` };
}

export function readReviewSheet(packet: ReviewPacket, bytes: Uint8Array) {
  checkPacket(packet);
  if (bytes.length > MAX_REVIEW_BYTES) throw new Error('评分表文件过大');
  const expected = scoreRows(packet);
  const parsed = parseSpreadsheetPreview(bytes, 'csv', expected.length + 12, HEADINGS.length + 1);
  const rows = parsed.sheets[0].rows;
  const [header, , , columns] = rows;
  if ((header?.[0] !== SHEET_LABEL && header?.[0] !== '文枢匿名评分表') || header[1] !== FORMAT || !validBallotId(header[3]) ||
    columns?.[0] !== HEADINGS[0] || columns[5] !== HEADINGS[5]) throw new Error('请导入 Vektor 导出的匿名评分表 CSV');
  if (header[2] !== packet.key) throw new Error('这份评分表对应其他项目或较早的评分标准，请重新导出');
  const rowById = new Map(expected.map((row) => [row.rowId, row]));
  const scores = new Map<string, number>();
  for (const row of rows.slice(4)) {
    if (row.every((cell) => !cell.trim())) continue;
    const value = row[5]?.trim() ?? '';
    const score = Number(value.replace(',', '.'));
    const target = rowById.get(row[0]);
    if (!target || scores.has(row[0]) || !/^\d+(?:[.,]\d+)?$/.test(value) || !isRating(score)) {
      throw new Error(`请核对 ${row[0] || '评分表'} 的行号和分数，每行需填写 0–10 分`);
    }
    const { criterion, option } = target;
    if (!sameLabel(row[1], option.name) || !sameLabel(row[2], criterion.name) ||
      !row[3]?.trim() || Number(row[3]) !== criterion.weight ||
      (criterion.minimum === undefined ? row[4] !== '' : !row[4]?.trim() || Number(row[4]) !== criterion.minimum)) {
      throw new Error(`${row[0]} 的方案或评分标准已修改，请用原表填写最后一列`);
    }
    scores.set(row[0], score);
  }
  if (parsed.truncated || scores.size !== expected.length) {
    throw new Error('评分表有缺失或多出的行，请使用完整的评分表');
  }
  return { id: header[3], scores: expected.map(({ rowId }) => scores.get(rowId)!) };
}

export function collectReviewSheets(decision: Decision, packet: ReviewPacket, sheets: Uint8Array[]) {
  const reviews = decision.peerReviews ?? [];
  const current = reviews.find((entry) => entry.key === packet.key);
  const ballots: PeerReviewRound['ballots'] = { ...current?.ballots };
  let imported = 0;
  let duplicates = 0;
  for (const bytes of sheets) {
    const ballot = readReviewSheet(packet, bytes);
    if (Object.hasOwn(ballots, ballot.id)) {
      duplicates++;
      continue;
    }
    if (Object.keys(ballots).length >= MAX_REVIEW_BALLOTS) throw new Error('本轮已达到 100 份匿名评分表');
    ballots[ballot.id] = ballot.scores;
    imported++;
  }
  if (imported && !current && reviews.length >= MAX_REVIEW_ROUNDS) throw new Error('本案已保存 20 轮匿名评分');
  const peerReviews = imported ? [{ key: packet.key, ballots }, ...reviews.filter((entry) => entry.key !== packet.key)] : reviews;
  return { imported, duplicates, peerReviews };
}

export function summarizeReview(decision: Decision, packet: ReviewPacket): PeerReviewSummary {
  const ready = reviewReady(packet);
  const reviews = decision.peerReviews ?? [];
  const ballots = Object.values(reviews.find((entry) => entry.key === packet.key)?.ballots ?? {})
    .filter((scores) => scores.length === packet.options.length * packet.criteria.length);
  const weight = packet.criteria.reduce((sum, entry) => sum + entry.weight, 0);
  const rows = !ready || !ballots.length ? [] : packet.options.map((option, i) => {
    let belowMinimum = 0;
    const totals = ballots.map((scores) => {
      const values = scores.slice(i * packet.criteria.length, (i + 1) * packet.criteria.length);
      const missesMinimum = packet.criteria.some((entry, j) => entry.minimum !== undefined && values[j] < entry.minimum);
      if (missesMinimum) belowMinimum++;
      return packet.criteria.reduce((sum, entry, j) => sum + values[j] * entry.weight, 0) / weight;
    });
    return { optionId: option.id, name: option.name, mean: totals.reduce((sum, value) => sum + value, 0) / totals.length,
      min: Math.min(...totals), max: Math.max(...totals), belowMinimum };
  });
  return { ready, optionCount: packet.options.length, received: rows.length ? ballots.length : 0,
    hasPastRounds: reviews.some((entry) => entry.key !== packet.key), rows };
}
