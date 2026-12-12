import React from 'react';
import type {budgetConflicts} from '../core/budget-conflicts';
import type {MetricLocation} from '../core/analysis-metrics';

export function BudgetReview({conflicts,jump,label}:{
  conflicts:ReturnType<typeof budgetConflicts>;label:string;
  jump:(id:string,trigger:HTMLButtonElement,location:MetricLocation)=>void;
}) {
  return <details open className="lg-conflicts" data-testid="budget-conflicts">
    <summary>预算不一致 · {conflicts.length} 项</summary>
    <p>{label}中，同一事项有不同预算。图条统一按元比较，差额为最高和最低预算之差。</p>
    {conflicts.map(({key,project,subject,gap,evidence})=><section className="lg-conflict-group" key={key}>
      <strong>{project} · {subject}预算 · 相差 <span className="metric-amount">{gap}</span></strong>
      {evidence.map(row=><div className="lg-plan" key={row.ref}>
        <div className="lg-event">
          <button type="button" className="lg-link" aria-label={'预算来源 '+row.ref+' '+row.text}
            onClick={event=>jump(row.ref,event.currentTarget,{start:row.start,text:row.text})}>{row.ref}</button>
          <span>{row.text}</span>
        </div>
        <div className="lg-budget-track" aria-hidden="true"><div style={{width:row.percent+'%'}}/></div>
      </div>)}
    </section>)}
  </details>;
}
