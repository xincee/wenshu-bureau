import {planLimitScope} from '../core/budget-limit';
import {ProjectLimit} from './ProjectLimit';
import type {LimitSignal} from '../core/schedule-priority';
import React from 'react';
import type {budgetConflicts} from '../core/budget-conflicts';
import type {MetricLocation} from '../core/analysis-metrics';

export function BudgetReview({projectId,conflicts,jump,label,register,onLimit}:{
  register:(key:string,el:HTMLElement|null)=>void;
  onLimit:(key:string,ref:string,value:LimitSignal)=>void;
  projectId:number;
  conflicts:ReturnType<typeof budgetConflicts>;label:string;
  jump:(id:string,trigger:HTMLButtonElement,location:MetricLocation)=>void;
}) {
  return <details open className="lg-conflicts" data-testid="budget-conflicts">
    <summary>预算不一致 · {conflicts.length} 项</summary>
    <p>{label}中，同一事项有不同预算。图条按元比较，差额为最高和最低预算之差。每份文件按原单位设置上限。</p>
    {conflicts.map(({key,project,subject,gap,evidence})=><section className="lg-conflict-group" key={key} tabIndex={-1} ref={el=>register(key,el)}>
      <strong>{project} · {subject}预算 · 相差 <span className="metric-amount">{gap}</span></strong>
      <b className="lg-priority">优先复核</b>
      {evidence.map(row=>{
        const scope=row.card && planLimitScope(row.card,row);
        return <div className="lg-plan" key={row.ref}>
        <div className="lg-event">
          <button type="button" className="lg-link" aria-label={'预算来源 '+row.ref+' '+row.text}
            onClick={event=>jump(row.ref,event.currentTarget,{start:row.start,text:row.text})}>{row.ref}</button>
          <span>{row.text}</span>
        </div>
        <div className="lg-budget-track" aria-hidden="true"><div style={{width:row.percent+'%'}}/></div>
        {scope && <ProjectLimit key={projectId+scope} projectId={projectId} scope={scope} change={row}
          onLimit={v=>onLimit(key,row.ref,v==='unknown'?'unknown':v?'over':'within')}/>}
        </div>;
      })}
    </section>)}
  </details>;
}
