import React,{useEffect,useState} from 'react';
import {api} from './api';
import {lineStatus,type LineRules} from '../core/line-rules';
import {validLimit} from '../core/budget-limit';
import {sha256Hex} from '../core/projects';
import type {budgetLedger} from '../core/budget-ledger';

type State=Awaited<ReturnType<typeof api.lineRules>>;
export function LineRulesEditor({projectId,ledger}:{projectId:number;ledger:ReturnType<typeof budgetLedger>}) {
  const [saved,setSaved]=useState<State>();
  const [draft,setDraft]=useState<LineRules>();
  const [preview,setPreview]=useState('');
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  useEffect(()=>{
    let active=true;
    api.lineRules(projectId).then(state=>{
      if (active) {setSaved(state);setDraft(state.rules);}
    }).catch(()=>{if(active)setNotice('明细上限读取失败');});
    return ()=>{active=false;};
  },[projectId]);
  if (!saved || !draft) return notice?<p role="alert">{notice}</p>:null;
  const rows=ledger.flatMap(p=>p.lines.flatMap(l=>l.subtotal===undefined?[]:[
    {key:sha256Hex(l.key),name:p.project+' · '+l.subject,amount:l.subtotal}
  ]));
  const current=rows.map(r=>lineStatus(saved.rules,r.key,r.amount));
  const valid=[draft.global,draft.project,...Object.values(draft.items)].every(v=>v===''||validLimit(v));
  const token=JSON.stringify([draft,rows]);
  const ready=preview===token && valid;
  const dirty=JSON.stringify(saved.rules)!==JSON.stringify(draft);
  const count=current.filter(s=>s.over).length;
  function edit(next:LineRules) {
    setDraft(next);setPreview('');setNotice('');
  }
  async function confirm(state:State,rules:LineRules) {
    if (!ready || busy) return;
    setBusy(true);
    try {
      const result=await api.lineRules(projectId,{rules,revision:state.revision});
      setSaved(result);setDraft(result.rules);setNotice('已保存明细上限');setPreview('');
    } catch {setNotice('保存失败，规则可能已变更。请重新打开报告核对。');}
    finally {setBusy(false);}
  }
  return <details data-testid="line-rules" onChange={e=>e.stopPropagation()}>
    <summary>明细上限 · {count?count+' 项超限':'已比较 '+current.filter(x=>x.label!=='未设置').length+' 项'}</summary>
    <p>单项例外优先，其次是项目规则，最后采用全局默认。单位为元，留空可移除。仅提示已计入明细，不创建任务。</p>
    <fieldset disabled={!saved.editable || busy} style={{border:0,minWidth:0,padding:0}}>
      <label>全局默认<input inputMode="decimal" maxLength={24} value={draft.global} onChange={e=>edit({...draft,global:e.target.value.trim()})}/></label>
      <label>项目规则<input inputMode="decimal" maxLength={24} value={draft.project} onChange={e=>edit({...draft,project:e.target.value.trim()})}/></label>
      {rows.map((r,i)=><div key={r.key} className="lg-plan">
        <b>{r.name} · {r.amount} 元</b>
        <div className={current[i].over?'lg-warning':''}>{current[i].label}</div>
        <label>单项例外<input aria-label={r.name+' 单项例外'} inputMode="decimal" maxLength={24} value={draft.items[r.key]??''}
          onChange={e=>{
            const items={...draft.items};
            if (e.target.value.trim()) items[r.key]=e.target.value.trim();
            else delete items[r.key];
            edit({...draft,items});
          }}/></label>
        {ready && <strong>调整后 · {lineStatus(draft,r.key,r.amount).label}</strong>}
      </div>)}
      {!valid && <p role="alert">请输入非负金额，不含单位。</p>}
      {dirty && <p>{draft.global!==saved.rules.global && '全局默认会影响其他项目。'}预览只覆盖本报告的 {rows.length} 项，不会改写历史记录。</p>}
      {dirty && (ready?<button type="button" onClick={()=>confirm(saved,draft)}>确认保存明细上限</button>:
        <button type="button" disabled={!valid} onClick={()=>setPreview(token)}>预览规则影响</button>)}
      {dirty && <button type="button" onClick={()=>edit(saved.rules)}>放弃修改</button>}
    </fieldset>
    <span role="status">{notice}</span>
  </details>;
}
