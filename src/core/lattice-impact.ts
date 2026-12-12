import { hasScheduleQuote, noteDateChange } from './date-change';
import { hasMetricQuote, indexedMetricBody, noteMetricChange } from './analysis-metrics';
import { computeSourceHash, type Board } from './projects';
import { verifyCitations } from './lattice-evidence';
import { protect, type Report } from './lattice';

export const priorities = ['预算与费用','交期与期限','反向证据'] as const;
export type Priority = typeof priorities[number];

// Compare literal text only. A match says nothing about the surrounding claim.
export function noteQuoteStatus(previous:string, current:string, quote:string) {
  const header = previous.match(/^\[(?:便签|文字)\]\n/);
  if (!header || !quote.trim() || /\[(?:凭据|密钥|邮箱|号码)\]|…/.test(quote)) return '原文需人工核对';
  const old = previous.slice(header[0].length);
  const from = old.indexOf(quote);
  if (from<0 || from!==old.lastIndexOf(quote)) return '历史位置不唯一或无法定位';
  const now = current.replace(/\r\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
  const to = now.indexOf(quote);
  if (to<0) return '当前未找到原句';
  if (to!==now.lastIndexOf(quote)) return '当前有多处相同引文';
  return to===from ? '原位置仍有引文' : '引文位置已变';
}

export function sourceImpacts(report:Report, board:Pick<Board,'items'|'files'|'kb'>, warnings:string[] = [], info:IndexInfo = {}, states:Record<number,string> = {}) {
  return report.sources.flatMap(source=>{
    const ref = source.id;
    const digest = source.card && Object.prototype.hasOwnProperty.call(report.sourceVersions ?? {},source.card) ? report.sourceVersions?.[source.card] : undefined;
    const file = source.fileVersion;
    const revision = file && info[file.id]?.revision;
    const reason = file && (revision ?? 0)!==file.revision ? '正文索引已变化' : source.entry && warnings.some(w=>w.startsWith(ref+' · 知识 #'+source.entry+' · ')) ? '知识条目需复核' :
      !source.card ? '' : !board.items.some(item=>item.id===source.card) ? '来源卡已移除' :
      !digest ? '缺少单项版本' : digest!==computeSourceHash(board,[source.card]) ? '来源卡或文件已变化' : '';
    if (!reason) return [];
    const card = board.items.find(item=>item.id===source.card);
    const note = card && (card.type==='note' || card.type==='text') && !card.meta?.derivedKind &&
      !source.fileScope && !source.entry && digest ? card : undefined;
    const comparison = note && {
      version: computeSourceHash(board,[note.id]),
      sensitive: source.sensitive || protect(note.text,true).sensitive,
      check: (quote:string)=>noteQuoteStatus(source.text,note.text,quote),
      change: (quote:string)=>noteMetricChange(source,note.text,quote),
      dateChange: (quote:string)=>noteDateChange(source,note.text,quote),
    };
    const rows = report.rows.flatMap((row,index)=>{
      const matches = (c: {ref:string;quote:string})=>c.ref===ref && verifyCitations(ref,c.quote,[source]).citations.length>0;
      const support = row.citations.filter(matches);
      const counter = (row.counterCitations??[]).filter(matches);
      if (!support.length && !counter.length) return [];
      const text = [row.judgment,...support.concat(counter).map(c=>c.quote)].join(' ');
      const tags:Priority[] = [];
      if (/预算|报价|金额|费用|成本|付款|回款|价格|\d\s*(?:万|亿)?元/.test(text)) tags.push(priorities[0]);
      if (/交期|交付|交货|截止|期限|延期|排期|到期|逾期|发货/.test(text)) tags.push(priorities[1]);
      if (counter.length) tags.push(priorities[2]);
      const evidence = [...new Set([...support,...counter].map(c=>c.quote))].map(quote=>({
        quote,
        direction: support.some(c=>c.quote===quote)
          ? (counter.some(c=>c.quote===quote) ? '正反均引用' : '支持引文') : '反向引文',
      }));
      return [{index,evidence,judgment:row.judgment,tags}];
    });
    const body = file && indexedMetricBody(source);
    const fileReview = file && card?.type==='file' && card.fileId===file.id ? {
      canCompareValues: !!body && rows.some(row=>row.evidence.some(e=>body.includes(e.quote) && hasMetricQuote(e.quote))),
      canCompareDates: !!body && rows.some(row=>row.evidence.some(e=>hasScheduleQuote(body,e.quote))),
      revision, unavailable: states[file.id]!=='ok' ? '原件不可访问，请检查文件位置和连接' :
        !revision ? '正文索引未就绪，暂不能比对' : '',
    } : undefined;
    return [{ref,cardId:source.card,reason,rows,comparison,fileReview}];
  });
}

type IndexInfo = Record<number,{revision?:number}>;
export function indexChanged(report:Report|null, info:IndexInfo) {
  return !!report?.sources.some(s=>s.fileVersion && (info[s.fileVersion.id]?.revision ?? 0)!==s.fileVersion.revision);
}

export function fileQuoteStatus(previous:string, indexed:string, quote:string) {
  const separator = '\n正文摘要：';
  const start = previous.indexOf(separator);
  if (start<0 || previous.lastIndexOf(separator)!==start || !quote.trim() ||
    /\[(?:凭据|密钥|邮箱|号码)\]|…|【中间省略】/.test(quote) ||
    !previous.slice(start+separator.length).split('【中间省略】').some(part=>part.includes(quote)))
    return '历史正文无法准确定位';
  const pos = indexed.indexOf(quote);
  if (pos<0) return '索引中未找到，需核对原件';
  return indexed.lastIndexOf(quote)===pos ? '索引中找到一处' : '索引中有多处相同引文';
}
