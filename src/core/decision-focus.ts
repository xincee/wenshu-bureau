import {verifyCitations} from './lattice-evidence';
import {lenses,type Report} from './lattice';
import type {FindingReview} from './projects';
import {sumYuan} from './budget-ledger';

export function decisionFocus(report:Report,entries:FindingReview[]=[],affected:number[]=[]){
  return report.rows.flatMap((row,index)=>{
    const entry=entries.find(e=>e.index===index);
    if(entry?.action==='驳回') return [];
    const saved=report.models.find(m=>m.id===row.model);
    const lens=saved?.limit?saved:lenses.find(m=>m.id===saved?.id && m.version===saved.version)??saved;
    const valid=(c:typeof row.citations[number])=>verifyCitations(c.ref,c.quote,report.sources).citations.length>0;
    const opposing=row.counterCitations?.find(valid);
    const support=row.citations.find(valid);
    const changed=affected.includes(index);
    const priority=changed?0:opposing?1:!support?2:row.counter.trim() && row.counter!=='未提供解释'?3:4;
    return [{index,row,lens,priority,changed,opposing,support,entry,
      claim:entry?.action==='修改'?entry.text:row.judgment}];
  }).sort((a,b)=>a.priority-b.priority||a.index-b.index);
}

// Keep assumptions outside the ledger. Sum decimal strings without binary rounding.
export function costScenario(base:string,annual:string,years:string){
  if(!/^\d{1,15}(?:\.\d{1,2})?$/.test(annual)||!/^(?:[1-9]|[1-9]\d|100)$/.test(years)) return;
  const extra=sumYuan(Array(Number(years)).fill(annual));
  return {extra,total:sumYuan([base,extra])};
}
