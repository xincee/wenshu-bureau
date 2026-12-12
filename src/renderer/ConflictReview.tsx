import {BudgetReview} from './BudgetReview';
import type {budgetConflicts} from '../core/budget-conflicts';
import {budgetPriority,type LimitSignal} from '../core/schedule-priority';
import React,{useRef,useState} from 'react';
import {ScheduleDecision} from './ScheduleDecision';
import {ProjectLimit} from './ProjectLimit';
import {deadlineScope} from '../core/budget-limit';
import type {scheduleConflicts} from '../core/schedule-conflicts';
import {reviewPriority,type ReviewSignal} from '../core/schedule-priority';
import type {MetricLocation} from '../core/analysis-metrics';

export function ConflictReview({projectId,label,jump,conflicts,budgets}:{
  budgets:ReturnType<typeof budgetConflicts>;projectId:number;label:string;conflicts:ReturnType<typeof scheduleConflicts>;
  jump:(id:string,trigger:HTMLButtonElement,location:MetricLocation)=>void;
}) {
  const nodes=useRef(new Map<string,HTMLElement>());
  const [signals,setSignals]=useState<Record<string,Record<number,ReviewSignal>>>({});
  function update(key:string,file:number,value:ReviewSignal) {
    setSignals(prev=>prev[key]?.[file]===value ? prev :
      {...prev,[key]:{...prev[key],[file]:value}});
  }
  // Only reorder shortcuts. The controls and evidence stay in their original DOM order.
  const schedules=conflicts.map(({key,evidence})=>{
    const first=evidence[0];
    const group=signals[key] ?? {};
    const ready=group[0] && evidence.every(e=>group[e.file]);
    const unavailable=evidence.some(e=>group[e.file]==='unknown');
    const priority=ready ? reviewPriority(Object.values(group).includes('late'),unavailable?'unknown':group[0]) :
      {rank:100,reason:evidence.every(e=>e.card)?'正在核对…':'缺少来源卡'};
    return {key,name:first.project+' · '+first.subject+first.kind,...priority};
  });
  const [limits,setLimits]=useState<Record<string,Record<string,LimitSignal>>>({});
  const amounts=budgets.map(({key,project,subject,evidence})=>{
    const values=limits[key] ?? {};
    const ready=evidence.every(e=>!e.card || values[e.ref]);
    const priority=ready ? budgetPriority(evidence.map(e=>values[e.ref]??'unknown')) :
      {rank:100,reason:'正在核对…'};
    return {key,name:project+' · '+subject+'预算',...priority};
  });
  const ranked=[...schedules,...amounts].sort((a,b)=>a.rank-b.rank);
  const register=(key:string,el:HTMLElement|null)=>{
    if (el) nodes.current.set(key,el);
    else nodes.current.delete(key);
  };
  return <>

    {ranked.length>1 && <nav className="lg-review-order" aria-label="建议复核顺序">
      <strong>建议复核顺序</strong>
      {ranked.map(({key,name,reason},i)=><button className="lg-link" type="button" key={key}
        onClick={()=>{
          const target=nodes.current.get(key);
          const panel=target?.closest('details');
          if (panel) panel.open=true;
          target?.focus({preventScroll:true});
          target?.scrollIntoView({block:'center'});
        }}>
        {i+1}. {name} · {reason}
      </button>)}
    </nav>}
    {budgets.length>0 && <BudgetReview projectId={projectId} conflicts={budgets} jump={jump} label={label}
      register={register} onLimit={(key,ref,value)=>{
        setLimits(prev=>prev[key]?.[ref]===value ? prev : {...prev,[key]:{...prev[key],[ref]:value}});
      }}/>}
    {conflicts.length>0 && <details open className="lg-conflicts" data-testid="schedule-conflicts">
    <summary>排期不一致 · {conflicts.length} 项</summary>
    <p>{label}中，同一事项有不同日期。各来源按本项目当前设置的最晚日期核对，请确认有效版本。</p>
    {conflicts.map(({key,gap,evidence})=>{
      const first=evidence[0];
      return <section key={key} className="lg-conflict-group" tabIndex={-1}
        ref={el=>register(key,el)}>
        <strong>{first.project} · {first.subject}{first.kind} · 相差 {gap} 天</strong>
        <b className="lg-priority">优先复核</b>
        {evidence.map(row=>{
          const scope=row.card && deadlineScope(row.card,row.text);
          return <div key={row.ref} className="lg-plan">
            <div className="lg-event">
              <button type="button" className="lg-link" aria-label={'排期来源 '+row.ref+' '+row.text}
                onClick={event=>jump(row.ref,event.currentTarget,{start:row.start,text:row.text})}>{row.ref}</button>
              <span>{row.text}</span>
            </div>
            {scope && <ProjectLimit key={projectId+scope} projectId={projectId} scope={scope} date={row.date}
              onLimit={value=>update(key,row.file,value==='unknown'?'unknown':value?'late':'open')}/>}
          </div>;
        })}
        {evidence.every(e=>e.card) && <ScheduleDecision projectId={projectId} issue={key} evidence={evidence}
          onSignal={signal=>update(key,0,signal)}
          locate={(row,trigger)=>jump(row.ref,trigger,{start:row.start,text:row.text})}
          key={JSON.stringify([projectId,key,evidence.map(e=>[e.file,e.revision,e.card,e.day])])}/>}
      </section>;
    })}
    </details>}
  </>;
}
