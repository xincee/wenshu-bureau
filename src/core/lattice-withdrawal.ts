import type { Material } from './lattice';
import { datedSources } from './lattice-evidence';

type Span = { start: number; text: string };
export type WithdrawalIssue = { ref: string; note: string; spans: Span[] };

function statements(text: string, base: number): Span[] {
  return Array.from(text.matchAll(/[^。！？!?\n]+[?？]?/gu), m => ({ start: base + m.index!, text: m[0] }));
}

function fields(span: Span, source: Material) {
  const text = span.text.normalize('NFKC');
  // Only associate identifiers explicitly labelled as a quote, not the notice's own number.
  const ids = [...text.matchAll(/(?:报价单|报价|原单|被撤回单据)(?:编号|单号|号|ID)?\s*[:#]?\s*([A-Z0-9][A-Z0-9_-]{0,39})(?![A-Z0-9_-]|[.\d]|元|万|亿|年|月|日|%)/giu)]
    .filter(m => /编号|单号|号|ID|[:#]/iu.test(m[0]) || /[A-Z]/iu.test(m[1]))
    .map(m => m[1].toUpperCase());
  const parties = [...text.matchAll(/([甲乙丙丁戊己庚辛壬癸]方)|(?:客户|供应商|报价方|对象)\s*:\s*([\p{L}\d_-]{1,32})/gu)]
    .map(m => m[1] ?? m[2]);
  const dates = datedSources([{ ...source, text }]);
  const date = dates.length === 1 && dates[0].year ? dates[0] : undefined;
  return {
    ids: [...new Set(ids)], parties: [...new Set(parties)],
    day: date ? Date.UTC(date.year, date.month - 1, date.day) : undefined,
  };
}

// Reproduce checks from the two authorized windows, never from live file data.
export function withdrawalIssues(sources: Material[]): WithdrawalIssue[] {
  const issues: WithdrawalIssue[] = [];
  for (const source of sources) {
    if (!source.compareAt || source.layer === '问题') continue;
    const marker = '【中间省略】';
    const parts = source.text.split(marker);
    if (parts.length !== 3) continue;
    const first = parts[0].length + marker.length;
    const groups = [statements(parts[1], first), statements(parts[2], first + parts[1].length + marker.length)];
    const notices = groups.map(group => group.filter(s => /撤回|撤销|作废/u.test(s.text)));
    const index = notices[0].length ? 0 : 1;
    if (!notices[index].length) continue;
    const quotes = groups[1 - index].filter(s => /报价/u.test(s.text));
    if (!quotes.length) continue;
    const spans = [quotes[0], notices[index][0]];
    const reasons: string[] = [];
    if (quotes.length !== 1 || notices.flat().length !== 1) {
      reasons.push('存在多条报价或撤回记录');
    } else {
      const [quote, notice] = spans.map(s => fields(s, source));
      if (/未撤|未曾撤|没有撤|尚未|拟撤|计划撤|未作废|不撤|可能撤|暂缓撤|拟作废|是否|如需|不得|不予|草案|待审批|[?？]/u.test(spans[1].text))
        reasons.push('撤回状态需确认');
      if (quote.ids.length !== 1 || notice.ids.length !== 1) reasons.push('报价编号不明确');
      else if (quote.ids[0] !== notice.ids[0]) reasons.push('报价编号不同');
      if (quote.parties.length !== 1 || notice.parties.length !== 1) reasons.push('对象信息不足');
      else if (quote.parties[0] !== notice.parties[0]) reasons.push('报价对象不同');
      if (quote.day === undefined || notice.day === undefined) reasons.push('日期缺失或不唯一');
      else if (notice.day < quote.day) reasons.push('撤回记录日期早于报价日期');
    }
    if (reasons.length) issues.push({ ref: source.id, note: source.id + ' 撤回对象待核对 · ' + reasons.join('、'), spans });
  }
  return issues;
}
