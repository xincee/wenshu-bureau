import {reviewSignal,type ReviewSignal} from '../core/schedule-priority';
import React,{useEffect,useRef,useState} from 'react';
import {sha256Hex} from '../core/projects';
import type {scheduleConflicts} from '../core/schedule-conflicts';
import {api} from './api';

type Evidence=ReturnType<typeof scheduleConflicts>[number]['evidence'];
type State=Awaited<ReturnType<typeof api.projectScheduleDecision>>;

export function ScheduleDecision({projectId,issue,evidence,locate,onSignal}:{
  projectId:number;issue:string;evidence:Evidence;
  onSignal:(signal:ReviewSignal)=>void;
  locate:(row:Evidence[number],trigger:HTMLButtonElement)=>void;
}) {
  // The parent remounts on project, issue, membership and revision changes.
  const [scope]=useState(()=>({issue:sha256Hex(issue),
    files:evidence.map(e=>({id:e.file,card:e.card!,revision:e.revision,day:e.day}))}));
  const [state,setState]=useState<State>();
  const [error,setError]=useState(false);
  const [editing,setEditing]=useState(false);
  const [file,setFile]=useState(0);
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    let active=true;
    api.projectScheduleDecision(projectId,scope).then(data=>{if(active)setState(data);})
      .catch(()=>{if(active)setError(true);});
    return ()=>{active=false;};
  },[projectId,scope]);
  const notifySignal=React.useEffectEvent(()=>{
    if (error) onSignal('unknown');
    else if (state) onSignal(reviewSignal(state));
  });
  useEffect(()=>{notifySignal();},[error,state]);
  if (error) return <p role="alert">无法核对文件版本或决定，请重新打开分析后复核。</p>;
  if (!state) return null;
  const {record,stale,editable,token}=state;
  const selected=evidence.find(e=>e.file===record?.file);
  const close=()=>{
    setEditing(false);
    setReason('');
    requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}));
  };
  const save=async(remove=false)=>{
    if (busy) return;
    setBusy(true);
    try {
      setState(await api.projectScheduleDecision(projectId,scope,{expected:token,choice:remove?null:{file,reason}}));
      close();
    } catch {setError(true);}
    finally {setBusy(false);}
  };
  return <div className="lg-choice" data-testid="schedule-choice">
    {record && selected && <div role="status">
      <strong>{stale?'文件已更新，请重新复核。上次选择':'暂用'} {selected.ref}{!stale && ' · '+selected.date}</strong>
      {stale && !state.changed.length && <small>旧记录缺少逐份文件的日期，无法判断排期是否变化。</small>}
      {stale && evidence.filter(e=>state.changed.includes(e.file)).map(e=>{
        const status=state.dates[e.file];
        return <div className="lg-plan-update" key={e.file}>
          <button type="button" className="lg-link" onClick={event=>locate(e,event.currentTarget)}
            aria-label={'查看'+(e.file===record.file?'上次选用的文件':'对照文件')+' '+e.ref+' 的新版本'}>
            {e.ref} · {e.file===record.file?'上次选用':'对照文件'}
          </button>
          {status==='changed'?<b>排期日期已改</b>:status==='same'?'排期日期未变':'缺少日期对照'}
        </div>;
      })}
      <div>{stale?'上次理由 · ':''}<span>{record.reason}</span></div>
      <small>{new Date(record.at).toLocaleString('zh-CN')} · 仅本机</small>
    </div>}
    {editable && !editing && <button type="button" ref={trigger} className="lg-link" onClick={()=>{
      setFile(stale?0:record?.file ?? 0);
      setReason(stale?'':record?.reason ?? '');
      setEditing(true);
    }}>{stale?'重新复核':record?'修改决定':'选择暂用版本'}</button>}
    {editing && <div onKeyDown={e=>{
      if (e.key==='Escape') {e.stopPropagation();if (!busy) close();}
    }}>
      <label>暂用来源
        <select autoFocus disabled={busy} value={file} onChange={e=>setFile(Number(e.target.value))}>
          <option value={0}>请选择文件</option>
          {evidence.map(e=><option key={e.file} value={e.file}>{e.ref} · {e.date}</option>)}
        </select>
      </label>
      <label>选择理由
        <textarea disabled={busy} maxLength={300} rows={2} value={reason} onChange={e=>setReason(e.target.value)}/>
      </label>
      <small>仅保存在本机，不发送给模型。保存会替换上次决定，原文保持不变。</small>
      <div className="lg-review-links">
        <button type="button" disabled={busy || !file || !reason.trim()} onClick={()=>save()}>保存决定</button>
        <button type="button" disabled={busy} onClick={close}>取消</button>
        {record && <button type="button" disabled={busy} onClick={()=>save(true)}>撤回决定</button>}
      </div>
    </div>}
  </div>;
}
