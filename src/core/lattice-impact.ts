import { computeSourceHash, type Board } from './projects';
import { verifyCitations } from './lattice-evidence';
import type { Report } from './lattice';

export const priorities = ['预算与费用','交期与期限','反向证据'] as const;
export type Priority = typeof priorities[number];

export function sourceImpacts(report:Report, board:Pick<Board,'items'|'files'|'kb'>, warnings:string[] = []) {
  return report.sources.flatMap(source=>{
    const ref = source.id;
    const digest = source.card && Object.prototype.hasOwnProperty.call(report.sourceVersions ?? {},source.card) ? report.sourceVersions?.[source.card] : undefined;
    const reason = source.entry && warnings.some(w=>w.startsWith(ref+' · 知识 #'+source.entry+' · ')) ? '知识条目需复核' :
      !source.card ? '' : !board.items.some(item=>item.id===source.card) ? '来源卡已移除' :
      !digest ? '缺少单项版本' : digest!==computeSourceHash(board,[source.card]) ? '来源卡或文件已变化' : '';
    if (!reason) return [];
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
      return [{index,judgment:row.judgment,tags,direction:counter.length ? support.length ? '正反引文' : '反向引文' : '支持引文'}];
    });
    return [{ref,reason,rows}];
  });
}
