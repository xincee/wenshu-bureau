import type { Report } from './lattice';

// Only compare explicitly named, same-unit values in quoted source text.
export function quotedMetrics(report: Report) {
  const groups = new Map<string, { index: number; ref: string; label: string; value: number; quote: string }[]>();
  const seen = new Set<string>();
  for (const [index, row] of report.rows.entries()) {
    for (const { ref, quote } of [...row.citations, ...(row.counterCitations ?? [])]) {
      const source = report.sources.find(s => s.id === ref && s.layer !== '问题');
      if (!source?.text.includes(quote)) continue;
      const pattern = /(销售额|营收|销量|利润|成本|预算|报价|单价|库存|交付量|完成率|增长率|毛利率)\s*(?:为|是|[:：])?\s*(\d+(?:\.\d+)?)\s*(万元|亿元|元|件|台|吨|箱|%|％)(?![\d/／每至到~～—-])/gu;
      for (const m of quote.matchAll(pattern)) {
        const label = m[2] + m[3];
        const key = m[1] + ' · ' + m[3].replace('％','%');
        const id = JSON.stringify([key,ref,quote,m.index]);
        if (seen.has(id) || !Number.isSafeInteger(Math.trunc(Number(m[2])))) continue;
        seen.add(id);
        const group = groups.get(key) ?? [];
        group.push({ index, ref, label, value: Number(m[2]), quote });
        groups.set(key, group);
      }
    }
  }
  return [...groups].filter(([, points]) => points.length > 1);
}
