import {citationStart,unsafeBoundary} from './lattice-evidence';
import type { Material, Report } from './lattice';

export type MetricLocation = { start: number; text: string };
export type MetricCaption = { before:string; amount:string; after:string };
export type MetricPoint = { caption:MetricCaption; location: MetricLocation; indices: number[]; ref: string; label: string; value: number; quote: string };
type Note = { location?: MetricLocation; ref: string; quote: string; reason: string };

const metric = /(销售额|营收|销量|利润|成本|预算|报价|单价|库存|交付量|完成率|增长率|毛利率)\s*(?:为|是|[:：])?\s*(\d+(?:\.\d+)?)\s*(万元|亿元|元|件|台|吨|箱|%|％)/gu;
export function hasMetricQuote(quote:string) {
  return !!quote.match(metric);
}
const qualifier = /(?:\d{2,4}年)?(?:\d{1,2}月(?:\d{1,2}日)?|第?[一二三四1-4]季度|[上下]半年)|\d{4}年|\d{4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?|(?:本|上|下|去|今|明)(?:月|季|周|年)|未含税|不含税|含税|未税|税前|税后|人民币|港币|港元|新台币|台币|美元|欧元|CNY|RMB|HKD|USD|EUR|实际|预计|目标|计划|累计|[净毛总](?=利润|成本|销量|营收|销售额|预算)/gi;
export function metricGroup(name:string,unit:string,prefix:string) {
  const scope=[...new Set(prefix.match(qualifier) ?? [])].sort();
  return [name,unit,...scope].join(' · ');
}
const boundary = /[，,。；;！？\n]/u;

// Use the source clause, not just the quote. A model may stop at 元 in 元/件.
function context(text: string, start: number, end: number) {
  const prefix = text.slice(0, start).split(boundary).pop() ?? '';
  const suffix = text.slice(end).split(boundary)[0];
  const quote = (prefix + text.slice(start, end) + suffix).trim();
  const scope = [...new Set(quote.match(qualifier) ?? [])].sort().join(' · ');
  if (Array.from(quote.matchAll(metric)).length > 1) {
    return { quote, scope, reason: '同一分句有多个数值，需核对归属', clause: start - prefix.length };
  }
  const reason = /^\s*(?:至|到|约|以上|以下|左右|以内|起|多|上下|余|或以上|或以下|[~～—–－-])/u.test(suffix)
    ? '区间或非精确值'
    : /^\s*(?:[\/／每]|按|一[件台箱吨])/u.test(suffix) ? '含计价基准'
    : /未达|不满|不超过|至少|至多|低于|高于|超过|少于|大于|约|预估|暂估|不低于|不高于|不得|并非|不是|否认|取消|尚未|不再|[<>≤≥]/u.test(quote)
      ? '含限制条件'
    : /\d+\s*(?:至|到|[~～—–－-])\s*\d+|同比|环比|折合|折算|换算/u.test(quote) ? '统计口径需核对'
    : '';
  return { quote, scope, reason };
}

// Only omit the file-card wrapper on the first body line. Never edit the cited
// clause or infer an offset by searching for a potentially repeated amount.
function metricCaption(source:Report['sources'][number], location:MetricLocation, quote:string):MetricCaption {
  const lead = source.text.slice(0,location.start).split(boundary).pop()!.trimStart();
  const start = location.start - lead.length;
  const header = source.text.slice(0,start);
  const wrapped = source.fileScope && /^\[文件卡\] [^\n]+\n(?:(?:类别|标签|备注):[^\n]*\n)?$/u.test(header);
  const before = wrapped ? lead.replace(/^正文摘要：/u,'') : lead;
  return { before, amount:location.text, after:quote.slice(lead.length+location.text.length) };
}

export function metricOverview(report: Report) {
  const groups = new Map<string, Map<string, MetricPoint>>();
  const notes = new Map<string, Note>();
  for (const [index, row] of report.rows.entries()) {
    for (const citation of [...row.citations, ...(row.counterCitations ?? [])]) {
      const {ref,quote}=citation;
      const source = report.sources.find(s => s.id === ref && s.layer !== '问题');
      if (!source || !quote) continue;
      const offset = citationStart(source.text,citation);
      if(offset===undefined || (citation.start!==undefined && unsafeBoundary(source.text,offset,quote))){
        const reason=citation.start!==undefined ? '编号位置未通过复核' : '原文有多处匹配';
        if(hasMetricQuote(quote) && (citation.start!==undefined || source.text.includes(quote)))
          notes.set(JSON.stringify([ref,quote,citation.start]),{ref,quote,reason});
        continue;
      }
      for (const m of quote.matchAll(metric)) {
        const start = offset + m.index;
        const end = start + m[0].length;
        const valueStart = start + m[0].indexOf(m[2]);
        const location = { start: valueStart, text: source.text.slice(valueStart, end) };
        const id = JSON.stringify([ref, start]);
        const ctx = context(source.text, start, end);
        const focused = source.fileScope === 'focused';
        const lead = source.text.slice(Math.max(0, start - 45), end).split(/[。！？\n]/u).pop()!;
        const revision = focused && /修订|原报价|更正|改为|调整后|更新后|作废|草案|撤回|拟定|暂定/.test(lead + ctx.quote);
        const cut = source.truncated && (end === source.text.length ||
          (focused && /^(?:…$|\n【中间省略】)/u.test(source.text.slice(end))));
        const reason = ctx.reason || (revision ? '涉及修订，请核对生效时间' : cut ? '片段末尾可能截断' : '');
        if (reason || !Number.isSafeInteger(Math.trunc(Number(m[2])))) {
          notes.set(ctx.clause === undefined ? id : JSON.stringify([ref, ctx.clause]), {
            ref, quote: ctx.quote, reason: reason || '数值超出精度',
            ...(ctx.clause === undefined ? { location: { start, text: m[0] } } : {}),
          });
          continue;
        }
        const key = [m[1], m[3].replace('％','%'), ctx.scope].filter(Boolean).join(' · ');
        const group = groups.get(key) ?? new Map<string, MetricPoint>();
        const previous = group.get(id);
        if (previous) {
          if (!previous.indices.includes(index)) previous.indices.push(index);
        } else {
          group.set(id, { caption:metricCaption(source,location,ctx.quote), location, indices: [index], ref, label: m[2] + m[3], value: Number(m[2]), quote: ctx.quote });
        }
        groups.set(key, group);
      }
    }
  }
  const charts: [string, MetricPoint[]][] = [];
  for (const [key, group] of groups) {
    const points = [...group.values()];
    if (points.length > 1) charts.push([key, points]);
    else {
      const { ref, quote, location } = points[0];
      notes.set([...group.keys()][0], { ref, quote, location, reason: '无同口径对照项' });
    }
  }
  return { charts, notes: [...notes.values()] };
}

export const quotedMetrics = (report: Report) => metricOverview(report).charts;

// Use the clicked occurrence, even if another sentence contains the same number.
// Keep comma-separated qualifications, but never join separate excerpt lines.
export function metricExcerpt(report:Report, point:MetricPoint) {
  const matches = report.sources.filter(source=>source.id === point.ref && source.layer !== '问题');
  if (matches.length !== 1) return;
  const [source] = matches;
  const {start,text} = point.location;
  if (!text || !Number.isSafeInteger(start) || start < 0 || !source.text.startsWith(text,start)) return;
  const sentenceBreak = /【中间省略】|[。！？；;\r\n]/u;
  const before = source.text.slice(0,start).split(sentenceBreak).pop()!;
  const after = source.text.slice(start+text.length).split(sentenceBreak)[0];
  const left = before.split(/[，,、]/u);
  const right = after.split(/[，,、]/u);
  const local = left.pop()! + text + right.shift()!;
  const terms = new Set<string>();
  const pendingTerms = new Set<string>();
  const multiple = (local.match(quantity) ?? []).length > 1;
  for (const term of conditionWords(local)) (multiple ? pendingTerms : terms).add(term);
  for (const clause of [...left,...right]) {
    // Clauses with their own quantities remain visible in the original sentence.
    // A free-standing condition may qualify one, several, or none of the figures.
    if (!clause.match(quantity)) for (const term of conditionWords(clause)) pendingTerms.add(term);
  }
  const partial = !!source.truncated || !!source.focusAt || /【中间省略】/u.test(source.text);
  return {source,before,after,terms:[...terms].sort(),pendingTerms:[...pendingTerms].sort(),partial};
}

const quantity = /\d+(?:\.\d+)?\s*(?:亿元|万元|元|台|箱|吨|件|[%％])/gu;
const fees = /(?:不包含|未包含|不包括|未包括|包含|包括|不含|未含|含|免|另计|另收)(?:安装费|服务费|运输费|配送费|手续费|运费|税费|税)|(?:安装费|服务费|运输费|配送费|手续费|运费|税费)(?:另计|另付|另收|自理)/gu;

function conditionWords(clause:string) {
  // Consume complete fee phrases first so 不含税费 cannot also yield 含税.
  return [...(clause.match(fees) ?? []), ...(clause.replace(fees,' ').match(qualifier) ?? [])];
}

// Keep identical warnings together without hiding which rows they apply to.
export function metricHints(excerpts: ReturnType<typeof metricExcerpt>[]) {
  const rows = excerpts.map(excerpt => excerpt ? [
    excerpt.pendingTerms.length && '条件归属待核对',
    excerpt.partial && '资料节选',
  ].filter(Boolean).join(' · ') : '原文位置待核对');
  const common = rows.length > 1 && rows.every(hint=>hint===rows[0]) ? rows[0] : '';
  return {rows,common};
}

// Fixed-point subtraction preserves decimal precision, including inputs such as 0.30 − 0.10.
export function metricDifference(before:string, after:string, unit:string) {
  const digits = Math.max(...[before,after].map(v=>v.split('.')[1]?.length ?? 0));
  const scaled = (v:string)=>{
    const [integer,fraction=''] = v.split('.');
    return BigInt(integer+fraction.padEnd(digits,'0'));
  };
  const delta = scaled(after)-scaled(before);
  if (delta===0n) return;
  const magnitude = (delta<0n ? -delta : delta).toString().padStart(digits+1,'0');
  const number = digits ? (magnitude.slice(0,-digits)+'.'+magnitude.slice(-digits)).replace(/\.?0+$/,'') : magnitude;
  return (delta<0n ? '−' : '+')+number+(/[%％]/.test(unit) ? '个百分点' : unit);
}

// Keep every non-metric character fixed across the two versions, including
// headings and conditions on neighbouring lines. Only compare standalone facts.
export function noteMetricChange(source:{text:string;truncated?:boolean}, current:string, quote:string) {
  const header = source.text.match(/^\[(?:便签|文字)\]\n/);
  if (!header || source.truncated || !quote || /\[(?:凭据|密钥|邮箱|号码)\]|…|【中间省略】/.test(source.text)) return;
  return bodyMetricChange(source.text.slice(header[0].length),current,quote);
}

export function indexedMetricBody(source:Material) {
  if (source.fileScope!=='indexed' || source.truncated || source.focusAt || source.compareAt ||
      !source.fileVersion?.revision || !source.text.startsWith('[文件卡] ') ||
      /\[(?:凭据|密钥|邮箱|号码)\]|…|【中间省略】/.test(source.text)) return;
  const parts = source.text.split('\n正文摘要：');
  if (parts.length===2 && parts[1].trim()) return parts[1];
}

export function fileMetricChange(source:Material, indexed:string, quote:string) {
  const previous = indexedMetricBody(source);
  if (!previous || !quote || indexed.length>2400 || !previous.includes(quote)) return;
  return bodyMetricChange(previous,indexed,quote);
}

function bodyMetricChange(old:string,current:string,quote:string) {
  const now = current.replace(/\r\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
  const offset = old.indexOf(quote);
  if (offset<0 || offset!==old.lastIndexOf(quote) || now.includes(quote)) return;
  const hits = [...quote.matchAll(metric)];
  if (hits.length!==1) return;
  const start = offset+hits[0].index;
  const oldMetrics = [...old.matchAll(metric)];
  const index = oldMetrics.findIndex(m=>m.index===start && m[0]===hits[0][0]);
  if (index<0) return;
  const currentMetrics = [...now.matchAll(metric)];
  if (currentMetrics.length!==oldMetrics.length) return;
  const template = (s:string)=>s.replace(metric,(full,_,amount)=>full.replace(amount,'#'));
  if (template(old)!==template(now)) return;
  const prev = oldMetrics[index], next = currentMetrics[index];
  const prefix = old.slice(0,start).split(/[。；;！？\n]/u).pop()!.trim();
  if (!quote.slice(0,hits[0].index).trimEnd().endsWith(prefix) ||
    !/^[\p{L}\d_ -]{1,60}$/u.test(prefix) || !/\p{L}/u.test(prefix) ||
    /^(?:总|净|毛|原|旧|新|含税|未税|实际|预计|目标|计划|本月|上月|当前)$/.test(prefix) ||
    /不|未报价|未达|并非|并无|无效|取消|否认|作废|撤回|约|估|拟|超过|至少|至多|低于|高于|区间|暂定|修订|调整|原报价/u.test(prefix+prev[1])) return;
  if (!/^\s*(?:[。；;！？\n]|$)/u.test(old.slice(start+prev[0].length))) return;
  const sameSubject = oldMetrics.filter(m=>m[1]===prev[1] &&
    old.slice(0,m.index).split(/[。；;！？\n，,、]/u).pop()!.trim()===prefix);
  if (sameSubject.length!==1 || prev[3]!==next[3] || prev[1]!==next[1] ||
    prev[2].length>24 || next[2].length>24) return;
  const difference = metricDifference(prev[2],next[2],prev[3]);
  if (!difference) return;
  const budget = prev[1]==='预算' && ['元','万元','亿元'].includes(prev[3]) &&
    /\p{L}/u.test(prefix.replace(qualifier,'').replace(/^(?:总|净|毛|旧|新|原|当前)$/u,'')) ?
    {subject:prefix,unit:prev[3]} : undefined;
  return {budget,start,group:metricGroup(prev[1],prev[3],prefix),oldValue:Number(prev[2]),newValue:Number(next[2]),
    before:prev[0].slice(prev[0].indexOf(prev[2])),after:next[0].slice(next[0].indexOf(next[2])),difference};
}

export type MetricChange = NonNullable<ReturnType<typeof noteMetricChange>>;

// Build one chart per source position, retaining all judgments that cite it.
// Only values in the same metric, unit and scope share a zero-based scale.
export function changeCharts(entries: {row:number; change:MetricChange}[]) {
  const charts = new Map<number,{change:MetricChange; rows:Set<number>; max:number}>();
  const scales = new Map<string,number>();
  for (const {row,change} of entries) {
    const {start,group,oldValue,newValue} = change;
    const existing = charts.get(start);
    if (existing) {
      existing.rows.add(row);
      continue;
    }
    charts.set(start,{change,rows:new Set([row]),max:0});
    scales.set(group,Math.max(scales.get(group) ?? 0,oldValue,newValue));
  }
  for (const chart of charts.values()) chart.max = scales.get(chart.change.group)!;
  return charts;
}
