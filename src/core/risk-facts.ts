import type {Report} from './lattice';
import {sha256Hex} from './projects';
import {budgetConflicts} from './budget-conflicts';
import {scheduleConflicts} from './schedule-conflicts';
import {deadlineScope,planLimitScope,planBudgetStatus} from './budget-limit';
import {planStatus} from './date-change';

export type RiskFact=ReturnType<typeof riskFacts>[number];
export type RiskCheck=RiskFact & {over:boolean;breaches:(string|null)[];breach:string};
type RuleReader=(kind:'budget'|'schedule',scope:string)=>Promise<{limit:string|null}>;

// Keep amounts, dates and source names in the authorized snapshot only.
export function riskFacts(report:Report) {
  const amounts=budgetConflicts(report.sources).map(group=>({
    key:group.key,kind:'budget' as const,title:group.project+' · '+group.subject+'预算',
    rows:group.evidence.map(e=>({card:e.card,ref:e.ref,quote:e.text,value:e.yuan,
      scope:e.card && planLimitScope(e.card,e),over:(limit:string)=>!!planBudgetStatus(e,limit)?.over}))
  }));
  const dates=scheduleConflicts(report.sources).map(group=>({
    key:group.key,kind:'schedule' as const,title:group.evidence[0].project+' · '+group.evidence[0].subject+group.evidence[0].kind,
    rows:group.evidence.map(e=>({card:e.card,ref:e.ref,quote:e.text,value:String(e.day),
      scope:e.card && deadlineScope(e.card,e.text),over:(limit:string)=>!!planStatus(e.date,limit)?.over}))
  }));
  return [...amounts,...dates].flatMap(({key,kind,title,rows})=>{
    if (rows.some(r=>!r.card) || new Set(rows.map(r=>r.card)).size!==rows.length) return [];
    const sorted=[...rows].sort((a,b)=>a.card!<b.card!?-1:1);
    const issue=sha256Hex(JSON.stringify([kind,key,sorted.map(r=>r.card)]));
    const facts=sha256Hex(JSON.stringify(sorted.map(r=>r.value)));
    return [{issue,facts,title,kind,identity:sha256Hex(JSON.stringify([kind,key])),rows:sorted}];
  });
}

export async function checkRisks(report:Report,read:RuleReader):Promise<RiskCheck[]> {
  const rules=new Map<string,Promise<{limit:string|null}>>();
  return Promise.all(riskFacts(report).map(async fact=>{
    const hits=await Promise.all(fact.rows.map(async row=>{
      if (!row.scope) return false;
      const key=fact.kind+row.scope;
      if (!rules.has(key)) rules.set(key,read(fact.kind,row.scope));
      const {limit}=await rules.get(key)!;
      return !!limit && row.over(limit);
    }));
    const breaches=hits.map((hit,i)=>hit?fact.rows[i].value:null);
    return {...fact,over:hits.some(Boolean),breaches,breach:sha256Hex(JSON.stringify(breaches))};
  }));
}

// Only extend a known issue when all its original cards are still present.
export function extendsRisk(before:RiskFact,after:RiskFact) {
  return before.identity===after.identity && before.rows.length<after.rows.length &&
    before.rows.every(a=>after.rows.some(b=>a.card===b.card));
}
