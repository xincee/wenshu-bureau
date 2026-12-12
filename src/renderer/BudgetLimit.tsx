import React,{useEffect,useRef,useState} from 'react';
import {budgetStatus,validLimit} from '../core/budget-limit';
import type {MetricChange} from '../core/analysis-metrics';
import {api} from './api';

export function BudgetLimit({projectId,scope,change}:{projectId:number;scope:string;change:MetricChange}) {
  const [rule,setRule]=useState<{limit:string|null;editable:boolean}>();
  const [editing,setEditing]=useState(false);
  const [draft,setDraft]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  const input=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    let active=true;
    api.projectBudgetLimit(projectId,scope).then(data=>{if(active)setRule(data);})
      .catch(()=>{if(active)setError('无法读取预算提醒，请重新打开报告。');});
    return ()=>{active=false;};
  },[projectId,scope]);
  if (!rule || !change.budget) return error ? <p role="alert">{error}</p> : null;
  const {subject,unit}=change.budget;
  const status=rule.limit && budgetStatus(change,rule.limit);
  const close=()=>{
    setEditing(false);
    setError('');
    requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}));
  };
  const save=async(limit:string|null)=>{
    if (busy) return;
    if (limit!==null && !validLimit(limit)) {
      setError('请输入非负金额，最多 24 个字符，不含单位。');
      input.current?.focus();
      return;
    }
    setBusy(true);
    try {
      setRule(await api.projectBudgetLimit(projectId,scope,{limit}));
      close();
    } catch { setError('保存失败，请确认项目仍可编辑。'); }
    finally { setBusy(false); }
  };
  return <section className="lg-budget" data-testid="budget-limit">
    {status && <div role="status" className={status.over?'lg-warning':''}>
      <b>{status.label}{status.over && <> <span className="metric-amount">{status.excess}</span></>}</b>
      <div>预算上限 <span className="metric-amount">{rule.limit}{unit}</span></div>
    </div>}
    {!editing && rule.editable && <button type="button" className="lg-link" ref={trigger}
      onClick={()=>{setDraft(rule.limit ?? '');setEditing(true);}}>{rule.limit?'修改预算上限':'设置预算上限'}</button>}
    {editing && <div onKeyDown={e=>{
      if (e.key==='Escape') {e.stopPropagation();if(!busy)close();}
      if (e.key==='Enter' && e.target===input.current && !e.nativeEvent.isComposing) {
        e.preventDefault();void save(draft.trim());
      }
    }}>
      <label>{subject}预算上限（{unit}）
        <input ref={input} autoFocus type="text" inputMode="decimal" value={draft} disabled={busy}
          aria-invalid={!!error} onChange={e=>{setDraft(e.target.value);setError('');}}/>
      </label>
      <small>保存在本项目，仅比较此来源的预算，不代表实际支出。</small>
      {error && <p role="alert">{error}</p>}
      <div className="lg-review-links">
        <button type="button" disabled={busy} onClick={()=>save(draft.trim())}>保存上限</button>
        <button type="button" disabled={busy} onClick={close}>取消</button>
        {rule.limit && <button type="button" disabled={busy} onClick={()=>save(null)}>移除上限</button>}
      </div>
    </div>}
  </section>;
}
