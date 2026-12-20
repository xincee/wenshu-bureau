import {fileGroups,fileCountLabel,usableMaterial} from './material-scope';
import type { Material, Finding, Report } from './lattice';

export interface Citation {
  /** UTF-16 offset in the retained source, never supplied by a model. */
  start?: number;
  ref: string;
  quote: string;
}
// Preserve word and number boundaries while allowing wrapped Chinese and card labels.
export const citationKey = (s: string) => s.trim().replace(/\s+/gu, ' ')
  .replace(/([\p{Script=Han}\]]) (?=\p{Script=Han})/gu, '$1');
function boundaryWarning(key:string,before:string,after:string){
    const splitNumber =
      (/^\p{Nd}/u.test(key) && /(?:\p{Nd}[.,，．]?|[+＋−－-])$/u.test(before)) ||
      (/\p{Nd}$/u.test(key) && /^(?:[.,，．]?\p{Nd}|[%％‰])/u.test(after));
    const negated = /(?:未|不|没有|并非|禁止|拒绝|取消|无法|不得|尚未|未能|未予|未获|未曾|未被|否认|不再|无需|不能|不可|未正式|尚未正式)\s*$/u.test(before);
    return splitNumber ? '数值可能被截断' : negated ? '前文含否定或限制词' : '';
}

export function citationStart(text:string, citation:Pick<Citation,'quote'|'start'>){
  const {quote,start}=citation;
  if (!quote) return;
  if(start===undefined){
    const first=text.indexOf(quote);
    return first>=0 && first===text.lastIndexOf(quote) ? first : undefined;
  }
  if(!Number.isSafeInteger(start) || start<0 || !text.startsWith(quote,start)) return;
  return start;
}

export function unsafeBoundary(text:string,start:number,quote:string){
  const before=text.slice(0,start);
  const after=text.slice(start+quote.length);
  // Preserve spaces between numbers while matching wrapped Chinese negations.
  const prefix=citationKey(before).slice(-32)+(/\s$/u.test(before)?' ':'');
  const suffix=(/^\s/u.test(after)?' ':'')+citationKey(after).slice(0,32);
  return boundaryWarning(citationKey(quote),prefix,suffix);
}

// Inspect only the authorized text retained in the report, never the underlying file.
export function citationContexts(text: string, quote: string) {
  const source = citationKey(text);
  const key = citationKey(quote);
  const matches: { before: string; excerpt: string; after: string; warning: string }[] = [];
  if (!key) return matches;
  for (let at = source.indexOf(key); at !== -1; at = source.indexOf(key, at + 1)) {
    const end = at + key.length;
    const before = source.slice(Math.max(0, at - 32), at);
    const after = source.slice(end, end + 32);
    matches.push({
      before, excerpt: key, after,
      warning: boundaryWarning(key,before,after),
    });
  }
  return matches;
}

export function verifyCitations(ref: unknown, quote: unknown, sources: Material[]): { citations: Citation[]; invalid: number } {
  const citations: Citation[] = [];
  if (typeof ref !== 'string' || typeof quote !== 'string' || quote.length > 2400) return { citations, invalid: 1 };
  const refs = ref.split(/[,、，]/).map((x) => x.trim());
  if (refs.length > 8) return { citations, invalid: 1 };
  // Some providers list several IDs for one excerpt (including a card label on its own line).
  // Recover only an unambiguous match inside the claimed sources, preserving partial status.
  if (refs.length > 1 && quote.length <= 300 && refs.every((id) => /^S[0-9]+$/.test(id))) {
    const single = [...new Set(refs)].flatMap((id) => verifyCitations(id, quote, sources).citations);
    if (single.length === 1) return { citations: single, invalid: refs.length - 1 };
    if (single.length > 1) return { citations, invalid: refs.length };
  }
  const parts = refs.length === 1 ? [quote] : quote.split(/\r?\n/);
  if (parts.length !== refs.length) return { citations, invalid: 1 };
  let invalid = 0;
  for (const [i, id] of refs.entries()) {
    const source = sources.find((s) => s.id === id && s.layer !== '问题');
    const q = parts[i].trim().replace(/^\[(.+)\]$/, '$1');
    const key = citationKey(q);
    if (
      !source || !usableMaterial(source) ||
      (source.text.includes('【中间省略】') && !source.text.split('【中间省略】').some(part => citationKey(part).includes(key))) ||
      key.replace(/\s/g, '').length < 4 ||
      q.length > 300 ||
      !citationContexts(source.text, q).some((m) => !m.warning) ||
      /^\[(便签|文件卡|知识卡|文字|邮箱|号码|密钥|凭据)\]$/.test(key)
    ) {
      invalid++;
      continue;
    }
    if (!citations.some((c) => c.ref === id && citationKey(c.quote) === key)) citations.push({ ref: id, quote: q });
  }
  return { citations, invalid };
}

export function reviewFinding(row: Finding,sources?:Material[]): string[] {
  const warnings: string[] = [];
  const opposing = row.counterCitations ?? [];
  if (!row.citations.length) warnings.push('缺少支持引文，判断待确认。');
  if (opposing.length) {
    warnings.push(row.citations.length ? '正反引文并存，请核对时间和适用条件。' : '存在反向引文，请重新评估判断。');
    if (opposing.some((c) => row.citations.some((s) => s.ref === c.ref)))
      warnings.push('正反引文来自同一资料，需检查上下文。');
  }
  if(sources){
    const support=new Set(row.citations.map(c=>c.ref));
    const counter=new Set(opposing.map(c=>c.ref));
    for(const group of fileGroups(sources.filter(s=>support.has(s.id)||counter.has(s.id)))){
      if(group.length<2) continue;
      const refs=group.map(s=>s.id);
      if(refs.some(ref=>support.has(ref)) && refs.some(ref=>counter.has(ref)))
        warnings.push('正反引文来自同一文件（'+refs.join('、')+'），请核对版本和适用条件。');
      else warnings.push(refs.join('、')+' 来自同一文件，不能算作多份独立依据。');
    }
  }
  const quotes = row.citations.map((c) => c.quote).join(' ');
  if (/资金(?:流向|流动)?异常|异常转账|款项被挪用/.test(row.judgment) &&
      /(?:尚无|没有|缺少|未见|暂无|缺失).{0,12}(?:到账|交易|银行).{0,6}记录/.test(quotes) &&
      !/资金(?:流向|流动)?异常|异常转账|款项被挪用/.test(quotes))
    warnings.push('缺少到账或交易记录不能证明资金异常，请核对实际流水。');
  if (/已(?:经)?(?:正式)?(?:上线|发布|延期|推迟|完成)/.test(row.judgment) &&
      /计划|预计|预订|拟于|原定/.test(quotes) && !/已(?:经)?(?:正式)?(?:上线|发布|延期|推迟|完成)/.test(quotes))
    warnings.push('引文涉及计划，请补充实际执行记录。');
  if (/同日|同一天|当天/.test(row.judgment) && /导致|造成|冲突/.test(row.judgment))
    warnings.push('同日发生不足以确认冲突或因果，请核对依赖关系。');
  return warnings;
}

export function citationOverview(rows: Finding[],sources?:Material[]) {
  const refs = new Map<string, Set<string>>();
  const excerpts = new Map<string, Set<string>>();
  for (const row of rows)
    for (const { ref, quote } of [...row.citations, ...(row.counterCitations ?? [])]) {
      if(sources && !verifyCitations(ref,quote,sources).citations.length) continue;
      const key = citationKey(quote);
      const ids = excerpts.get(key) ?? new Set<string>();
      ids.add(ref);
      excerpts.set(key, ids);
      const models = refs.get(ref) ?? new Set<string>();
      models.add(row.model);
      refs.set(ref, models);
    }
  const duplicates = [...new Set([...excerpts.values()].filter((ids) => ids.size > 1)
    .map((ids) => [...ids].sort().join('、')))];
  const shared = [...refs].filter(([, ids]) => ids.size > 1).map(([ref]) => ref);
  const cited=sources?.filter(s=>refs.has(s.id))??[];
  const files=fileCountLabel(cited);
  const sharedFiles=fileGroups(cited).filter(g=>g.length>1);
  return (
    (files?files+' · ':'')+
    '引文匹配 ' +
    refs.size +
    ' 个资料编号 · ' + excerpts.size + ' 段不同引文' +
    (sharedFiles.length?' · '+sharedFiles.slice(0,3).map(g=>g.map(s=>s.id).join('、')+' 来自同一文件').join('；')+'，不重复计为独立证据':'')+
    (duplicates.length ? ' · ' + duplicates.slice(0, 3).join('；') +
      (duplicates.length > 3 ? '等' : '') + ' 存在相同引文，需核对原始出处' : '') +
    (shared.length ? ' · 多个视角共用 ' + shared.join('、') + '，不重复计为独立证据' : '')
  );
}

function eventKind(clause: string) {
  if (/未|没有|尚无|否认|并非|能否|是否|可能|或将|预计会|不再|不会|不予|无需|不得|暂不|不延期|不取消|[?？]/u.test(clause)) return '待辨别';
  const plan = /计划|拟于|预计|预定|原定|预订|预期|定于|暂定|截止|最迟/u.test(clause);
  const actual = /已于|实际|已(?:经|正式)?(?:交付|完成|上线|发布|收到|验收|发出|签署|开售)/u.test(clause);
  const cancel = /取消|撤销/u.test(clause);
  const delay = /延期|延至|推迟|顺延/u.test(clause);
  if (cancel || delay) {
    if (plan || actual || (cancel && delay) || /拟|待定|建议|申请|考虑|若|如果|或许|希望/u.test(clause)) return '待辨别';
    return cancel ? '取消' : '延期';
  }
  return plan === actual ? '待辨别' : plan ? '计划' : '实际';
}

export function datedSources(sources: Material[]) {
  const rows: {
    date: string; ref: string; context: string; kind: string; start: number; clause: string;
    year: number; month: number; day: number;
  }[] = [];
  for (const source of sources) {
    if (source.layer === '问题') continue;
    const matches = [...source.text.matchAll(
      /(?<![\d./-])(?:(\d{4})年(\d{1,2})月(\d{1,2})日|(\d{4})-(\d{2})-(\d{2})|(\d{1,2})月(\d{1,2})日)(?!\d)/gu,
    )];
    for (const [i, m] of matches.entries()) {
      const year = Number(m[1] || m[4] || 0),
        month = Number(m[2] || m[5] || m[7]),
        day = Number(m[3] || m[6] || m[8]);
      const t = new Date(Date.UTC(year || 2000, month - 1, day));
      if (t.getUTCMonth() + 1 !== month || t.getUTCDate() !== day || ((m[1] || m[4]) && year < 1000)) continue;
      const at = m.index!;
      const prev = matches[i - 1];
      const left = source.text.slice(Math.max(prev ? prev.index! + prev[0].length : 0, at - 24), at)
        .split(/[，,。；;！!？?\n]/u).at(-1) ?? '';
      const right = source.text.slice(at + m[0].length, Math.min(matches[i + 1]?.index ?? Infinity, at + m[0].length + 24))
        .split(/[，,。；;！!\n]/u)[0];
      rows.push({
        start: at,
        clause: (left + right).replace(/^\s*\[(便签|文件卡|文字|知识卡)\]\s*/u, '').trim(),
        kind: eventKind(left + m[0] + right),
        date: m[0],
        ref: source.id,
        year,
        month,
        day,
        context: (at > 24 ? '…' : '') +
          source.text.slice(Math.max(0, at - 24), at + m[0].length + 24).replace(/\s+/g, ' ') +
          (at + m[0].length + 24 < source.text.length ? '…' : ''),
      });
    }
  }
  return rows.sort((a, b) => a.year - b.year || a.month - b.month || a.day - b.day);
}

// A card displays only uniquely located, verified dates in quoted text. The full
// report retains every date in the authorized material for further inspection.
export function citedDates(report: Pick<Report, 'rows' | 'sources'>) {
  const spans = new Map<string, { start: number; end: number; index: number }[]>();
  for (const [index, row] of report.rows.entries()) {
    for (const { ref, quote } of [...row.citations, ...(row.counterCitations ?? [])]) {
      const source = report.sources.find(s => s.id === ref && s.layer !== '问题');
      if (!source || !quote) continue;
      const start = source.text.indexOf(quote);
      if (start < 0 || start !== source.text.lastIndexOf(quote) || !verifyCitations(ref, quote, [source]).citations.length) continue;
      const list = spans.get(ref) ?? [];
      list.push({ start, end: start + quote.length, index });
      spans.set(ref, list);
    }
  }
  return timelineGroups(datedSources(report.sources)).flatMap(group => group.days.flatMap(day =>
    day.events.flatMap(event => {
      const rows = spans.get(event.ref)?.filter(span =>
        event.start >= span.start && event.start + event.date.length <= span.end);
      return rows?.length ? [{ ...event, indices: [...new Set(rows.map(span => span.index))] }] : [];
    })));
}

type DatedEvent = ReturnType<typeof datedSources>[number];
export function timelineGroups(events: DatedEvent[]) {
  return [true, false].map((known) => {
    const days: { label: string; gap: number | null; events: DatedEvent[] }[] = [];
    let previous: number | undefined;
    for (const event of events) {
      if (Boolean(event.year) !== known) continue;
      // A leap year is only a sorting key for undated years. Never infer elapsed time there.
      const time = Date.UTC(event.year || 2000, event.month - 1, event.day);
      if (time !== previous) {
        days.push({
          label: (known ? event.year + '年' : '') + event.month + '月' + event.day + '日',
          gap: known && previous !== undefined ? (time - previous) / 86400000 : null,
          events: [],
        });
        previous = time;
      }
      days[days.length - 1].events.push(event);
    }
    return { known, days };
  }).filter((group) => group.days.length);
}

// Keep direction relative to each judgment. Different perspectives can ask different questions.
export function evidenceGrid(rows: Finding[], sources: Material[]) {
  const materials = sources.filter(s=>s.layer!=='问题' && s.layer!=='自定义模型').map(source => {
    const id=source.id;
    const cells = rows.map((row) => {
      let invalid=0;
      const collect = (quotes: Citation[]) => [...new Set(quotes.flatMap(q=>{
        if(q.ref!==id) return [];
        const match=verifyCitations(id,q.quote,[source]).citations[0];
        if(!match){invalid++;return [];}
        return [match.quote];
      }))];
      const support = collect(row.citations);
      const counter = collect(row.counterCitations ?? []);
      const label = support.length ? (counter.length ? '正反并存' : '支持') : counter.length ? '反向' : invalid?'需复核':'未引用';
      return {model:row.model,support,counter,label,invalid};
    });
    const used=cells.filter(c=>c.support.length||c.counter.length).length;
    const support=cells.some(c=>c.support.length);
    const counter=cells.some(c=>c.counter.length);
    const invalid=cells.some(c=>c.invalid);
    const role=!usableMaterial(source)?'无可用正文':invalid?'需复核':support?(counter?'正反均有':'仅支持'):counter?'仅反向':'未引用';
    return {id,cells,used,role,invalid};
  });
  const groups=['未引用','需复核','无可用正文','正反均有','仅反向','仅支持'].map(role=>({
    role,refs:materials.filter(m=>m.role===role).map(m=>m.id)
  })).filter(g=>g.refs.length);
  return {
    materials,groups,
    shared: materials.filter((m) => m.used > 1).length,
    unused: materials.filter((m) => m.role==='未引用').length,
    unsupported: rows.filter((_, i) => !materials.some((m) => m.cells[i].support.length)).map((r) => r.model),
  };
}

export function findingQuotes(row: Pick<Finding, "citations" | "counterCitations">, source: Material) {
  const choices = (list: Citation[], direction: string) => {
    const seen = new Set<string>();
    return list.flatMap(c => {
      if (c.ref !== source.id) return [];
      const quote = verifyCitations(c.ref, c.quote, [source]).citations[0]?.quote;
      const key = citationKey(quote ?? c.quote);
      if (seen.has(key)) return [];
      seen.add(key);
      const matches = quote ? citationContexts(source.text, quote).length : 0;
      const start = quote ? citationStart(source.text,{quote,start:c.start}) ?? -1 : -1;
      const anchored = c.start!==undefined && start>=0 && quote && !unsafeBoundary(source.text,start,quote);
      const reason = !quote ? '引文未通过复核' : c.start!==undefined ? (anchored ? '' : '编号位置未通过复核') : matches > 1 ? '原文有 ' + matches + ' 处匹配' :
        start < 0 ? '原文换行或空格不同' : '';
      return [{ ref: source.id, direction, quote: quote ?? c.quote, reason,
        location: quote && !reason ? { start, text: quote } : undefined }];
    });
  };
  return [...choices(row.citations, '支持'), ...choices(row.counterCitations ?? [], '反向')];
}
export type FindingQuote = ReturnType<typeof findingQuotes>[number];
