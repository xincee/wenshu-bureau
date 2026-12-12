import { summaryWarnings } from './lattice-consistency';
import type { Finding, Lens } from './lattice';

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
  const missing: string[] = [], repeated: string[] = [], unsupported: string[] = [], partial: string[] = [];
  const groups = new Map<string, string[]>();
  let answered = 0, supported = 0;
  for (const model of models) {
    const matches = rows.filter((r) => r.model === model.id);
    const row = matches[0];
    if (matches.length > 1 || row?.judgment === '模型重复返回该视角') {
      repeated.push(model.name);
      continue;
    }
    if (!row || !usableJudgment(row.judgment)) {
      missing.push(model.name);
      continue;
    }
    answered++;
    const key = judgmentKey(row.judgment);
    const names = groups.get(key) ?? [];
    names.push(model.name);
    groups.set(key, names);
    if (!row.citations.length) unsupported.push(model.name);
    else {
      supported++;
      if (row.evidence !== '原文匹配') partial.push(model.name);
    }
  }
  const duplicates = [...groups.values()].filter((group) => group.length > 1);
  const notes = [
    missing.length && '未返回有效判断 · ' + missing.join('、'),
    repeated.length && '同一视角多次返回，已排除 · ' + repeated.join('、'),
    ...duplicates.map((group) => '判断文字重复 · ' + group.join('、')),
    unsupported.length && '缺少支持引文 · ' + unsupported.join('、'),
    partial.length && '部分引文未匹配 · ' + partial.join('、'),
  ].filter((s): s is string => typeof s === 'string');
  const distinct = groups.size;
  const complete = models.length >= 2 && !notes.length;
  const line = '请求 ' + models.length + ' 个视角 · 有效返回 ' + answered +
    ' · 不同判断 ' + distinct + ' · 有支持引文 ' + supported;
  return { requested: models.length, answered, distinct, supported, notes, complete, line };
}

export function reviewedSummary(models: Lens[], rows: Finding[], summary: string, disagreement: string,
  savedWarnings: string[] = []) {
  const coverage = analysisCoverage(models, rows);
  const warnings = [...new Set([...savedWarnings, ...summaryWarnings(rows, summary)])];
  const accepted = coverage.complete && !warnings.length;
  const reason = coverage.complete ? '综合判断与逐项判断不一致' : '分析覆盖不完整';
  return {
    coverage, warnings, accepted,
    summary: accepted ? summary : reason + '，暂不采纳综合判断。请逐项核对下方结果。',
    disagreement: accepted ? disagreement : [...coverage.notes, ...warnings].join('；') || '有效视角不足两个',
  };
}
