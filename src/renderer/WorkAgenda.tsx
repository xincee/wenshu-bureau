import React,{useEffect,useState} from 'react';
import {addDays,ymd} from '../core/calendar';
import {decisionDate} from '../core/decision';
import {sha256Hex} from '../core/projects';
import type {FollowUp} from '../core/trade-types';
import type {DecisionEntry} from '../core/decision-agenda';
import {deadlineLabel,followCurrent,workAgenda,type Activity,type AgendaSale} from '../core/work-agenda';
import {api,type BoardData} from './api';
import {Modal,toast} from './ui';
import {ComparisonDialog} from './BoardComparison';
import {decisionChanged,InlineOrder} from './OrderDecision';

type Locate=(project:number,id:string)=>void;
type EntryProps={entry:DecisionEntry;close:()=>void;showCard:Locate};
function CompareEntry({entry,close,showCard}:EntryProps){
 const [board,set]=useState<BoardData>(),[error,warn]=useState('');
 useEffect(()=>{
  let live=true;
  Promise.all([api.getProject(entry.projectId),api.getBoard(entry.projectId)]).then(([p,b])=>{
   if(!live)return;
   if(!p||p.status!=='active'||p.boardSkin!=='standard'||p.decisionClosedAt!==undefined||!b.items.find(i=>i.id===entry.id)?.meta?.comparison)
    warn('决定已移除或已归档，请关闭并刷新');
   else set(b);
  }).catch(()=>{if(live)warn('读取项目失败，请重试')});
  return ()=>{live=false};
 },[entry.id,entry.projectId]);
 const item=board?.items.find(i=>i.id===entry.id);
 const c=item?.meta?.comparison;
 if(!board||!c)return <Modal title="方案对比" onClose={close}>{error||'加载中…'}</Modal>;
 const ctx={items:board.items,files:new Map(board.files.map(f=>[f.id,f])),kb:new Map(board.kb.map(k=>[k.id,k])),
  state:board.comparisonFiles||board.fileState,textInfo:board.textInfo||{}};
 return <ComparisonDialog ctx={ctx} ids={[]} readOnly={!!item?.meta?.locked} initial={c} close={close}
  locate={id=>{close();showCard(entry.projectId,id)}} submit={async action=>{
   await api.saveComparison({projectId:entry.projectId,id:entry.id,expected:sha256Hex(JSON.stringify(c)),action});
   close();decisionChanged();toast(action.kind==='review'?'复盘已保存':action.kind==='draft'?'草稿已保存':action.kind==='follow'?'已记录跟进结果':'已记录决定','ok');
  }}/>;
}
function FollowResult({row,close}:{row:FollowUp;close:()=>void}){
 const today=ymd();
 const [content,write]=useState(''),[next,when]=useState(''),[action,plan]=useState(row.action),[ended,end]=useState(false);
 const [method,channel]=useState(row.method),[error,warn]=useState(''),[busy,lock]=useState(false);
 const canSave=content.trim()&&(ended||!next||decisionDate(next)&&next>=today&&action.trim());
 async function submit(){
  if(!canSave||busy)return;
  lock(true);
  try{
   if(!followCurrent(await api.customerLog(),row))throw Error('已有更新的跟进记录，请关闭后重新核对');
   await api.customerLog({...row,id:crypto.randomUUID(),content:content.trim(),method,date:today,stage:ended?'已结束':row.stage,
    next:ended?'':next,action:!ended&&next?action.trim():''});
   decisionChanged();close();
   toast(ended?'已结束跟进':next?'已记录，下次跟进 '+next:'已记录本次跟进','ok');
  }catch(e){warn(e instanceof Error?e.message:String(e))}finally{lock(false)}
 }
 return <Modal title={'跟进结果 · '+row.customer} className="od-dialog" width={610} onClose={()=>{if(!busy)close()}} footer={<>
  <button className="btn" onClick={close} disabled={busy}>取消</button>
  <button className="btn btn-primary" data-testid="follow-result-save" disabled={!canSave||busy} onClick={submit}>{ended?'确认结束跟进':'保存跟进结果'}</button>
 </>}>
  <div className="od-form">
   <section className="od-current"><b>{row.action}</b>
    <small>{[row.owner,row.contact,row.stage,'原计划 '+row.next].filter(Boolean).join(' · ')}</small>
    <details><summary>上次沟通</summary><p>{row.content}</p></details>
   </section>
   <label>本次结果<textarea rows={3} aria-label="本次结果" className="input" maxLength={3000} autoFocus value={content}
    placeholder="可直接粘贴客户回复" onChange={e=>write(e.target.value)}/></label>
   <div className="od-assign">
    <label>沟通方式<input className="input" value={method} maxLength={200} onChange={e=>channel(e.target.value)}/></label>
    <label>下次跟进<input className="input" type="date" min={today} disabled={ended} value={next} onChange={e=>when(e.target.value)}/></label>
   </div>
   <div className="od-actions">
    {([['明天提醒',1],['3 天后',3],['下周',7],['暂不安排',0]] as const).map(([label,n])=>{
     const due=n?addDays(today,n):'';
     return <button key={n} className="btn btn-sm" aria-pressed={!ended&&next===due} onClick={()=>{end(false);when(due)}}>{label}</button>;
    })}
    <button className="btn btn-sm" aria-pressed={ended} onClick={()=>{end(!ended);when('')}}>结束跟进</button>
   </div>
   {!ended&&next&&<label>下一步<input className="input" maxLength={200} value={action} onChange={e=>plan(e.target.value)}/></label>}
   <small>保留原记录和客户信息。{ended?'本次将标为已结束。':next?'将按新的日期提醒。':'本次记录后不再显示旧提醒。'}</small>
   {error&&<div role="alert">{error}</div>}
  </div>
 </Modal>;
}

export function WorkAgenda({orders,open,showCard}:{orders:AgendaSale[];open:(id:string)=>void;showCard:Locate}){
 const [refresh,update]=useState(0);
 const [entries,list]=useState<DecisionEntry[]>([]),[logs,save]=useState<FollowUp[]>([]);
 const [expanded,show]=useState(false),[active,select]=useState<Activity>(),[failed,flag]=useState(false);
 useEffect(()=>{
  let live=true,request=0,timer:ReturnType<typeof setTimeout>;
  const read=()=>{
   const seq=++request;
   const current=()=>live&&request===seq;
   Promise.allSettled([api.decisionAgenda(),api.customerLog()]).then(([cases,rows])=>{
    if(!current())return;
    flag(cases.status==='rejected'||rows.status==='rejected');
    list(cases.status==='fulfilled'?cases.value:[]);
    save(rows.status==='fulfilled'?rows.value:[]);
   });
  };
  const schedule=()=>{clearTimeout(timer);timer=setTimeout(read,250)};
  const off=window.suku.on((e:{type:string})=>{if(['file-text-updated','scan-done','index-changed','roots-changed'].includes(e.type))schedule()});
  window.addEventListener('focus',schedule);window.addEventListener('sales-update',schedule);window.addEventListener('decision-updated',read);
  const midnight=new Date();midnight.setHours(24,0,1,0);
  const rollover=setTimeout(()=>update(n=>n+1),Math.max(10,midnight.getTime()-Date.now()));
  read();
  return ()=>{live=false;clearTimeout(rollover);clearTimeout(timer);off();
   window.removeEventListener('focus',schedule);window.removeEventListener('sales-update',schedule);window.removeEventListener('decision-updated',read)};
 },[refresh]);
 const queue=React.useMemo(()=>workAgenda(entries,orders,logs),[entries,orders,logs]);
 const close=()=>{select(undefined);update(n=>n+1)};
 if(!queue.length&&!active&&!failed)return null;
 return <section data-testid="work-agenda" className="wa-panel" aria-label="近期要处理">
  {queue.length>0&&<>
   <header><b>近期要处理　{queue.length}</b>
    {queue.length>1&&<button type="button" className="btn btn-sm" onClick={()=>show(!expanded)} aria-expanded={expanded}>{expanded?'收起':'查看全部'}</button>}
   </header>
   <div className="wa-list">
    {queue.slice(0,expanded?queue.length:1).map(a=><button className="wa-item" type="button" key={a.key} data-testid={'agenda-'+a.kind}
     onClick={()=>a.saleId?open(a.saleId):select(a)}>
     <div><b>{a.title}</b><small>{[a.card?.project,a.owner].filter(Boolean).join(' · ')}</small></div>
     <div><strong className={a.priority<2?'od-warning':''}>{a.state} · {deadlineLabel(a.due)}</strong><small>{a.why}</small></div>
     <span>{a.action} ›</span>
    </button>)}
   </div>
  </>}
  {failed&&<div role="status">部分提醒未能载入　<button type="button" className="btn btn-sm" onClick={()=>update(n=>n+1)}>重试</button></div>}
  {active?.card?.kind==='order'&&<InlineOrder {...active.card} close={close} showCard={showCard}/>}
  {active?.card?.kind==='comparison'&&<CompareEntry entry={active.card} close={close} showCard={showCard}/>}
  {active?.follow&&<FollowResult row={active.follow} close={close}/>}
 </section>;
}
