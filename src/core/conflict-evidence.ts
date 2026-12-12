import type {Material,Report} from './lattice';
import type {Passage} from './lattice-passages';
import {budgetConflicts} from './budget-conflicts';
import {scheduleConflicts} from './schedule-conflicts';
import {citationKey} from './lattice-evidence';

function groups(sources:Material[]) {
  return [
    ...budgetConflicts(sources).map(g=>({kind:'预算',title:g.project+' · '+g.subject+'预算',evidence:g.evidence})),
    ...scheduleConflicts(sources).map(g=>({kind:'排期',title:g.evidence[0].project+' · '+g.evidence[0].subject+g.evidence[0].kind,evidence:g.evidence})),
  ];
}

// Only reference material IDs already present in this request. Do not transmit
// internal rule IDs, thresholds, card IDs or historical choices.
export function crossChecks(sources:Material[],passages:Passage[]|null) {
  return groups(sources).flatMap(({kind,evidence})=>{
    const refs=evidence.map(e=>passages?
      passages.find(p=>p.ref===e.ref && p.quote.includes(e.text))?.id:e.ref);
    if (refs.some(ref=>!ref)) return [];
    return [{kind,refs}];
  }).slice(0,12);
}

export function conflictCoverage(report:Report) {
  if (report.mode==='ordinary') return [];
  return groups(report.sources).map(({kind,title,evidence})=>{
    const missing=evidence.filter(e=>!report.rows.some(row=>row.evidence==='原文匹配' &&
      [...row.citations,...(row.counterCitations??[])].some(c=>c.ref===e.ref &&
        citationKey(c.quote).includes(citationKey(e.text)) &&
        report.sources.some(s=>s.id===c.ref && citationKey(s.text).includes(citationKey(c.quote))))));
    return {kind,title,total:evidence.length,missing:missing.map(e=>e.ref)};
  });
}
