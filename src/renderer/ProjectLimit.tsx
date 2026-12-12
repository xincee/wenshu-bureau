import React,{useEffect,useRef,useState} from 'react';
import {type BudgetPlan,planBudgetStatus,budgetStatus,validLimit} from '../core/budget-limit';
import type {MetricChange} from '../core/analysis-metrics';
import {api} from './api';

import {planStatus,deadlineStatus,validDeadline,type DateChange} from '../core/date-change';

type Props={aggregate?:boolean;onLimit?:(late:boolean|'unknown')=>void;projectId:number;scope:string} & ({change:MetricChange|BudgetPlan;date?:never}|{date:DateChange|string;change?:never});
export function ProjectLimit({aggregate,onLimit,projectId,scope,change,date}:Props) {
  const request=date?api.projectDeadlineLimit:api.projectBudgetLimit;
  const title=date?'最晚日期':'预算上限';
  const [rule,setRule]=useState<{limit:string|null;editable:boolean}>();
  const [editing,setEditing]=useState(false);
  const [draft,setDraft]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  const input=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    let active=true;
    request(projectId,scope).then(data=>{if(active)setRule(data);})
      .catch(()=>{if(active)setError('无法读取提醒，请重新打开报告。');});
    return ()=>{active=false;};
  },[projectId,scope,request]);
  const over=!!rule?.limit && (typeof date==='string' ? !!planStatus(date,rule.limit)?.over :
    !!change && 'amount' in change && !!planBudgetStatus(change,rule.limit)?.over);
  const notifyLimit=React.useEffectEvent(()=>onLimit?.(rule?over:'unknown'));
  useEffect(()=>{if(rule || error) notifyLimit();},[rule,error,over]);
  const budget=change && ('amount' in change ? change : change.budget);
  if (!rule || (!date && !budget)) return error ? <p role="alert">{error}</p> : null;
  const {subject,unit}=budget ?? {subject:'',unit:''};
  const status=rule.limit && (change ? ('amount' in change ? planBudgetStatus(change,rule.limit) : budgetStatus(change,rule.limit)) :
    typeof date==='string' ? planStatus(date,rule.limit) : deadlineStatus(date,rule.limit));
  const preview=aggregate && change && 'amount' in change && validLimit(draft.trim()) ?
    planBudgetStatus(change,draft.trim()) : undefined;
  const close=()=>{
    setEditing(false);
    setError('');
    requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}));
  };
  const save=async(limit:string|null)=>{
    if (busy) return;
    if (limit!==null && !(date?validDeadline:validLimit)(limit)) {
      setError(date?'请选择有效日期。':'请输入非负金额，最多 24 个字符，不含单位。');
      input.current?.focus();
      return;
    }
    setBusy(true);
    try {
      setRule(await request(projectId,scope,{limit}));
      close();
    } catch { setError('保存失败，请确认项目仍可编辑。'); }
    finally { setBusy(false); }
  };
  return <section onChange={aggregate?e=>e.stopPropagation():undefined} className="lg-budget" data-testid={date?'deadline-limit':'budget-limit'}>
    {status && <div role="status" data-over={status.over} className={status.over?'lg-warning':''}>
      <b>{status.label}{status.over && <> <span className="metric-amount">{status.excess}</span></>}</b>
      <div>{title} <span className="metric-amount">{rule.limit}{unit}</span></div>
    </div>}
    {!editing && rule.editable && <button type="button" className="lg-link" ref={trigger}
      onClick={()=>{setDraft(rule.limit ?? '');setEditing(true);}}>{(rule.limit?'修改':'设置')+title}</button>}
    {editing && <div onKeyDown={e=>{
      if (e.key==='Escape') {e.stopPropagation();if(!busy)close();}
      if (e.key==='Enter' && e.target===input.current && !e.nativeEvent.isComposing) {
        e.preventDefault();void save(draft.trim());
      }
    }}>
      <label>{date?title:subject+'预算上限（'+unit+'）'}
        <input ref={input} autoFocus type={date?'date':'text'} inputMode={date?undefined:'decimal'} value={draft} disabled={busy}
          aria-invalid={!!error} onChange={e=>{setDraft(e.target.value);setError('');}}/>
      </label>
      {preview && <div role="status" className={preview.over?'lg-warning':''}>试算预览 · {preview.label} {preview.excess}</div>}
      <small>{aggregate?'单独保存上限，仅比较本次已计入的预算。':date?'保存在本项目，仅比较此来源的计划日期，不代表实际履约。':'保存在本项目，仅比较此来源的预算，不代表实际支出。'}</small>
      {error && <p role="alert">{error}</p>}
      <div className="lg-review-links">
        <button type="button" disabled={busy} onClick={()=>save(draft.trim())}>{date?'保存日期':'保存上限'}</button>
        <button type="button" disabled={busy} onClick={close}>取消</button>
        {rule.limit && <button type="button" disabled={busy} onClick={()=>save(null)}>{date?'移除日期':'移除上限'}</button>}
      </div>
    </div>}
  </section>;
}
