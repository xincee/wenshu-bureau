import { withdrawalIssues } from './lattice-withdrawal';
import { consistencyIssues } from './lattice-consistency';
import type { Finding, Lens, Material, Report } from './lattice';

// Preserve internal punctuation, numerical signs and word boundaries.
function judgmentKey(text: string) {
  return text.normalize('NFKC').trim().replace(/\s+/gu, ' ')
    .replace(/(\p{Script=Han}) (?=\p{Script=Han})/gu, '$1')
    .replace(/[。.!！]+$/u, '').trim().toLowerCase();
}

export function usableJudgment(text: string) {
  const key = judgmentKey(text);
  return /[\p{L}\p{N}]/u.test(key) &&
    !/^(假设|事实|判断|待核对|推断|推测|不确定|未知|证据不足|暂无|无|模型未返回判断|模型重复返回该视角|null|n\/a|undefined|针对该视角写一条具体、可验证的完整判断,至少十字)$/u.test(key);
}

export function analysisCoverage(models: Lens[], rows: Finding[]) {
  const missing: Lens[] = [], repeated: Lens[] = [], unsupported: Lens[] = [], partial: Lens[] = [];
  const groups = new Map<string, Lens[]>();
  let answered = 0, supported = 0;
  for (const model of models) {
    const matches = rows.filter((r) => r.model === model.id);
    const row = matches[0];
    if (matches.length > 1 || row?.judgment === '模型重复返回该视角') {
      repeated.push(model);
      continue;
    }
    if (!row || !usableJudgment(row.judgment)) {
      missing.push(model);
      continue;
    }
    answered++;
    const key = judgmentKey(row.judgment);
    const names = groups.get(key) ?? [];
    names.push(model);
    groups.set(key, names);
    if (!row.citations.length) unsupported.push(model);
    else {
      supported++;
      if (row.evidence !== '原文匹配') partial.push(model);
    }
  }
  const duplicates = [...groups.values()].filter((group) => group.length > 1);
  const issue = (label: string, group: Lens[]) => ({
    note: label + ' · ' + group.map((model) => model.name).join('、'),
    indices: rows.flatMap((row, i) => group.some((model) => model.id === row.model) ? [i] : []),
  });
  const issues = [
    ...(missing.length ? [issue('未返回有效判断', missing)] : []),
    ...(repeated.length ? [issue('同一视角多次返回，已排除', repeated)] : []),
    ...duplicates.map((group) => issue('判断文字重复', group)),
    ...(unsupported.length ? [issue('缺少支持引文', unsupported)] : []),
    ...(partial.length ? [issue('部分引文未匹配', partial)] : []),
  ];
  const notes = issues.map((item) => item.note);
  const distinct = groups.size;
  const complete = models.length >= 2 && !notes.length;
  const line = '请求 ' + models.length + ' 个视角 · 有效返回 ' + answered +
    ' · 不同判断 ' + distinct + ' · 有支持引文 ' + supported;
  return { requested: models.length, answered, distinct, supported, notes, issues, complete, line };
}

export const pendingSynthesis = '已单独更新视角，尚未重新综合。请对照各项判断。';

export function reviewedSummary(models: Lens[], rows: Finding[], summary: string, disagreement: string,
  savedWarnings: string[] = [], mode?: string, sources: Material[] = []) {
  const coverage = analysisCoverage(models, rows);
  if (mode === 'ordinary') {
    coverage.complete = coverage.supported > 0 && !coverage.notes.length;
    coverage.line = '重要信息 ' + rows.length + ' 条 · 有匹配引文 ' + coverage.supported + ' 条';
  }
  const withdrawals = withdrawalIssues(sources);
  const conflicts = consistencyIssues(rows, summary, [...savedWarnings, ...withdrawals.map(w => w.note)]);
  const warnings = conflicts.map((item) => item.note);
  const accepted = coverage.complete && !warnings.length;
  const reason = warnings.includes(pendingSynthesis) ? '单个视角已更新' : withdrawals.length ? '撤回对象需核对' : mode === 'ordinary' ? '摘要或引文需核对' : coverage.complete ? '综合判断与逐项判断不一致' : '分析覆盖不完整';
  return {
    coverage, warnings, withdrawals, accepted, issues: [...coverage.issues, ...conflicts],
    summary: accepted ? summary : reason + '，暂不采纳综合判断。请逐项核对下方结果。',
    disagreement: accepted ? disagreement : [...coverage.notes, ...warnings].join('；') || '有效视角不足两个',
  };
}

// A single regenerated row cannot certify the previous cross-model summary.
export function replaceFinding(report: Report, candidate: Finding): Report {
  const matches = report.rows.filter(row => row.model === candidate.model);
  if (report.mode === 'ordinary' || matches.length !== 1 || !usableJudgment(candidate.judgment) ||
    !candidate.citations.length || candidate.evidence !== '原文匹配')
    throw Error('新判断缺少完整匹配的引文，保留原结果');
  if (report.rows.some(row => row.model !== candidate.model &&
    judgmentKey(row.judgment) === judgmentKey(candidate.judgment)))
    throw Error('新判断与其他视角重复，保留原结果');
  return {...report, resynthesized:undefined, rows: report.rows.map(row => row.model === candidate.model ? candidate : row),
    consistencyWarnings: [...new Set([...(report.consistencyWarnings ?? []).filter(note =>
      !/^待复核 · .+，摘要却给出(肯定|否定)结论$/.test(note)), pendingSynthesis])],
    summary:pendingSynthesis, disagreement:'请核对更新后的依据与其他视角是否一致。'};
}
