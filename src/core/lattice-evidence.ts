import type { Material, Finding } from './lattice';

export interface Citation {
  ref: string;
  quote: string;
}
const compact = (s: string) => s.replace(/\s+/gu, '');
export function verifyCitations(ref: unknown, quote: unknown, sources: Material[]) {
  const citations: Citation[] = [];
  if (typeof ref !== 'string' || typeof quote !== 'string' || quote.length > 2400) return { citations, invalid: 1 };
  const refs = ref.split(/[,、，]/).map((x) => x.trim());
  const parts = refs.length === 1 ? [quote] : quote.split(/\r?\n/);
  if (parts.length !== refs.length || refs.length > 8) return { citations, invalid: 1 };
  let invalid = 0;
  for (const [i, id] of refs.entries()) {
    const source = sources.find((s) => s.id === id && s.layer !== '问题');
    const q = parts[i].trim().replace(/^\[(.+)\]$/, '$1');
    const key = compact(q);
    if (
      !source ||
      key.length < 4 ||
      q.length > 300 ||
      !compact(source.text).includes(key) ||
      /^\[(便签|文件卡|知识卡|文字|邮箱|号码|密钥|凭据)\]$/.test(key)
    ) {
      invalid++;
      continue;
    }
    if (!citations.some((c) => c.ref === id && compact(c.quote) === key)) citations.push({ ref: id, quote: q });
  }
  return { citations, invalid };
}

export function citationOverview(rows: Finding[]) {
  const refs = new Map<string, Set<string>>();
  for (const row of rows)
    for (const { ref } of row.citations) {
      const models = refs.get(ref) ?? new Set<string>();
      models.add(row.model);
      refs.set(ref, models);
    }
  const shared = [...refs].filter(([, ids]) => ids.size > 1).map(([ref]) => ref);
  return (
    '引文匹配 ' +
    refs.size +
    ' 个资料编号' +
    (shared.length ? ' · 多个视角共用 ' + shared.join('、') + '，不重复计为独立证据' : '')
  );
}

export function datedSources(sources: Material[]) {
  const rows: { date: string; ref: string; context: string; year: number; month: number; day: number }[] = [];
  for (const source of sources) {
    if (source.layer === '问题') continue;
    for (const m of source.text.matchAll(
      /(?<![\d./-])(?:(\d{4})年(\d{1,2})月(\d{1,2})日|(\d{4})-(\d{2})-(\d{2})|(\d{1,2})月(\d{1,2})日)(?!\d)/gu,
    )) {
      const year = Number(m[1] || m[4] || 0),
        month = Number(m[2] || m[5] || m[7]),
        day = Number(m[3] || m[6] || m[8]);
      const t = new Date(Date.UTC(year || 2000, month - 1, day));
      if (t.getUTCMonth() + 1 !== month || t.getUTCDate() !== day || (year && year < 1000)) continue;
      const at = m.index!;
      rows.push({
        date: m[0],
        ref: source.id,
        year,
        month,
        day,
        context: source.text.slice(Math.max(0, at - 16), at + m[0].length + 16).replace(/\s+/g, ' '),
      });
    }
  }
  return rows.sort((a, b) => a.year - b.year || a.month - b.month || a.day - b.day);
}
