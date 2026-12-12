import type { Lens, Material } from './lattice';

const generic = new Set(['思维模型', '进行分析', '核对资料', '检查资料', '核查资料', '分析方法', '根据资料',
  '根据材料', '模型', '核对', '分析', '资料', '材料', '进行', '项目', '方法', '检查', '核查', '情况',
  'the', 'with', 'from', 'this', 'that', 'model', 'analysis', 'check', 'data']);

function terms(raw: string) {
  const result = new Set<string>();
  const text = raw.normalize('NFKC').toLowerCase();
  for (const token of text.match(/[\p{Script=Han}]+|[a-z]{3,}/gu) ?? []) {
    if (generic.has(token)) continue;
    if (/^[a-z]/.test(token)) result.add(token);
    else for (let width = 2; width <= Math.min(token.length, 6); width++) {
      for (let i = 0; i <= token.length - width; i++) {
        const term = token.slice(i, i + width);
        if (!generic.has(term)) result.add(term);
      }
    }
  }
  return result;
}

function overlaps(a: string, b: string) {
  if (a.includes(b)) return true;
  if (/^[a-z]/.test(a)) return false;
  for (let size = 2; size < Math.min(a.length, b.length); size++) {
    if (a.endsWith(b.slice(0, size)) || b.endsWith(a.slice(0, size))) return true;
  }
  return false;
}

export const lensCost = (m: Lens) => m.name.length + m.method.length + m.limit.length;

// Match only approved names and methods. Proofs, historical versions and usage limits are not signals.
export function matchLenses(models: Lens[], sources: Material[]) {
  const candidates = models.filter((m) => m.source && !m.warning);
  if (!candidates.length || !sources.some((s) => s.layer === '选中')) return [];
  const index = new Map<string, string>();
  for (const m of candidates) {
    for (const term of terms(m.name + ' ' + m.method)) index.set(term, '');
  }
  for (const s of sources) {
    for (const term of terms(s.text)) if (index.get(term) === '') index.set(term, s.id);
  }
  const ranked = candidates.flatMap((model) => {
    const name = terms(model.name);
    const signals = [...terms(model.name + ' ' + model.method)].filter((t) => index.get(t))
      .sort((a, b) => b.length - a.length || Number(name.has(b)) - Number(name.has(a)));
    const hits: string[] = [];
    for (const t of signals) {
      // Several overlapping slices of one phrase provide only one reason.
      if (hits.some((h) => overlaps(h, t))) continue;
      hits.push(t);
      if (hits.length === 3) break;
    }
    if (!hits.length || (hits.length === 1 && hits[0].length < 3)) return [];
    const score = hits.reduce((sum, t) => sum + Math.min(6, t.length) + Number(name.has(t)), 0);
    const strong = hits.some((t) => t.length >= 4 && !/^[a-z]/.test(t)) || hits.length >= 2;
    return [{ model, score, strong, reasons: hits.map((term) => ({ term, ref: index.get(term)! })) }];
  }).sort((a, b) => Number(b.strong) - Number(a.strong) || b.score - a.score);

  const distinct: typeof ranked = [];
  const methods: Set<string>[] = [];
  for (const match of ranked) {
    const method = terms(match.model.method);
    if (methods.some((other) => method.size && [...method].filter((t) => other.has(t)).length >=
      0.8 * Math.max(method.size, other.size))) continue;
    distinct.push(match);
    methods.push(method);
    if (distinct.length === 4) break;
  }
  return distinct;
}

export function selectLenses(models: Lens[], matches: ReturnType<typeof matchLenses>, local: boolean,
  budget: number, choices: ReadonlyMap<string, boolean>) {
  const selected = models.filter((m) => m.source && !m.warning && choices.get(m.id));
  let remaining = budget - selected.reduce((sum, m) => sum + lensCost(m), 0);
  const automatic: string[] = [];
  const skipped: string[] = [];
  for (const { model, strong } of matches) {
    if (!local || !strong || !model.proofs?.length || choices.has(model.id) || automatic.length >= 2) continue;
    if (lensCost(model) > remaining) {
      skipped.push(model.id);
      continue;
    }
    automatic.push(model.id);
    remaining -= lensCost(model);
  }
  return { ids: [...selected.map((m) => m.id), ...automatic], automatic, skipped, remaining };
}
