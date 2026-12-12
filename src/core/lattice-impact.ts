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

export function sourceImpacts(report:Report, board:Pick<Board,'items'|'files'|'kb'>, warnings:string[] = []) {
  return report.sources.flatMap(source=>{
    const ref = source.id;
    const digest = source.card && Object.prototype.hasOwnProperty.call(report.sourceVersions ?? {},source.card) ? report.sourceVersions?.[source.card] : undefined;
    const reason = source.entry && warnings.some(w=>w.startsWith(ref+' · 知识 #'+source.entry+' · ')) ? '知识条目需复核' :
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
      const quotes = [...new Set([...support,...counter].map(c=>c.quote))];
      return [{index,quotes,judgment:row.judgment,tags,direction:counter.length ? support.length ? '正反引文' : '反向引文' : '支持引文'}];
    });
    return [{ref,reason,rows,comparison}];
  });
}
