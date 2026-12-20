import React,{useEffect,useState} from 'react';
import {api} from './api';
import {ShippingTrial} from './ShippingTrial';
import {Modal,toast} from './ui';
import {ymd} from '../core/calendar';
import {caseTitle,caseStatus,caseQuestion,choiceSummary,decisionAdvice,sourceValue,recordChoice,needsDecision,type OrderDecision,type OrderFacts} from '../core/order-decision';
import type {BoardItem,ProjectRec} from '../core/projects';
import {sha256Hex} from '../core/projects';
import type {OrderPreview,RevisionPreview} from '../core/order-decision-board';
import {activeChoice,fulfillmentReader} from '../core/shipping-simulation';

export function useFulfillment(cards:BoardItem[]){
 const [sales,set]=useState<unknown[]>([]);
 const enabled=cards.some(c=>c.meta?.orderDecision&&activeChoice(c.meta.orderDecision));
 useEffect(()=>{
  if(!enabled){set([]);return}
  let serial=0;
  const read=()=>{
   const seq=++serial;
   api.tradeList().then(rows=>{if(seq===serial)set(rows)}).catch(()=>{if(seq===serial)set([])});
  };
  const events=['sales-update','focus','fulfillment-update','decision-updated'];
  read();for(const e of events)window.addEventListener(e,read);
  return ()=>{serial++;for(const e of events)window.removeEventListener(e,read)};
 },[enabled]);
 const inspect=React.useMemo(()=>fulfillmentReader(()=>sales),[sales]);
 const alerts:Record<string,string>={};
 for(const card of cards){
  const value=card.meta?.orderDecision;
  if(!value)continue;
  const problem=inspect(value);
  if(problem)alerts[card.id]=problem;
 }
 return alerts;
}

export function Impact({facts,children}:{facts:OrderFacts;children?:React.ReactNode}){
 const advice=decisionAdvice(facts);
 return <div className="od-impact" data-testid="decision-impact">
  <strong>{advice.title}</strong>
  {advice.explanation&&<div>{advice.explanation}</div>}
  {advice.caution&&<div className="od-warning">{advice.caution}</div>}
  <div>{advice.action}</div>
  {children&&<div className="od-actions">{children}</div>}
 </div>
}
function Sources({facts,current=false}:{facts:OrderFacts;current?:boolean}){
 return <div className="od-sources">{facts.sources.map((s,i)=><section key={i}>
  <div><strong>{sourceValue(facts,s)}</strong><small>{s.name}{s.cell?' · '+s.cell:s.line?' · 第 '+s.line+' 行':''}</small></div>
  {s.quote?<blockquote>{s.quote}</blockquote>:<small>原文无法唯一定位</small>}
  {current&&s.fileId&&<button className="btn btn-sm" onClick={()=>api.openFile(s.fileId!).catch(()=>toast('原件暂时无法打开','error'))}>打开当前原件</button>}
  <small>{[s.party,facts.label==='数量'&&s.price?'单价 '+[s.currency,s.price].filter(Boolean).join(' '):'',
   facts.label==='单价'&&s.quantity?'数量 '+s.quantity+s.unit:'',s.uncertain?'需复核原件':''].filter(Boolean).join(' · ')}</small>
 </section>)}</div>
}
function Assignment({owner,due,assign,schedule}:{owner:string;due:string;assign:(v:string)=>void;schedule:(v:string)=>void}){
 return <div className="od-assign">
  <label>跟进人或岗位<input className="input" value={owner} maxLength={60} onChange={e=>assign(e.target.value)}/></label>
  <label>复查日期<input className="input" type="date" value={due} onChange={e=>schedule(e.target.value)}/></label>
 </div>;
}
export function CopyQuestion({facts}:{facts:OrderFacts}){
 return <EditableQuestion draft={()=>caseQuestion(facts)}/>;
}

export function EditableQuestion({draft,action='生成核实消息',hint}:{draft:()=>string;action?:string;hint?:string}){
 const [text,show]=useState<string>();
 const open=text!==undefined;
 return <><button type="button" className="btn btn-sm" aria-expanded={open} onClick={()=>show(open?undefined:draft())}>{open?'收起问询':action}</button>
 {open&&<div className="od-message">
  <textarea aria-label="核实消息" className="input" rows={3} value={text} onChange={e=>show(e.target.value)} />
  {hint&&<small>{hint}</small>}
  <button type="button" disabled={!text.trim()} className="btn btn-sm" onClick={async()=>{
   try{await api.copyText(text);toast('已复制，请核对后自行发送','ok')}catch{toast('未能复制，请选中文字复制','error')}
  }}>复制消息</button>
 </div>}</>;
}

type SendProps={facts:OrderFacts;owner?:string;verify:()=>Promise<void>;showCard:(project:number,item:string)=>void;refreshProjects:()=>void};
export function SendToBoard({facts,owner:defaultOwner,verify,showCard,refreshProjects}:SendProps){
 const [open,setOpen]=useState(false);
 const [projects,setProjects]=useState<ProjectRec[]>([]),[selected,select]=useState(-1);
 const [name,rename]=useState('订单跟进');
 const [owner,assign]=useState(defaultOwner?.trim()||decisionAdvice(facts).team),[due,schedule]=useState(ymd());
 const [plan,preview]=useState<OrderPreview>(),[error,warn]=useState(''),[busy,lock]=useState(false);
 const [saved,done]=useState<{projectId:number;id:string}>();
 const [inline,quick]=useState(false);
 useEffect(()=>{
  if(!open)return;
  let live=true;
  api.allProjects().then(all=>{
   if(!live)return;
   const list=all.filter(p=>p.status==='active'&&p.boardSkin==='standard'&&!p.decisionClosedAt);
   setProjects(list);select(list.find(p=>p.name==='订单跟进')?.id||(list.length===1?list[0].id:0));
  }).catch(()=>{if(live)warn('读取项目失败，请重新打开')});
  return ()=>{live=false};
 },[open]);
 const input={projectId:selected,name,facts,owner,due};
 useEffect(()=>{
  preview(undefined);
  if(!open||selected<0||!selected&&!name.trim())return;
  let live=true;
  api.previewOrderCard(input).then(p=>{if(live){warn('');preview(p)}}).catch(e=>{if(live)warn(String(e))});
  return ()=>{live=false};
 },[open,selected,name,owner,due,facts]);
 async function submit(){
  if(!plan||busy)return;
  lock(true);warn('');
  try{
   await verify();
   const result=await api.postOrderCard(input,plan.token);
   done(result);setOpen(false);refreshProjects();decisionChanged();
   toast(result.mode==='same'?'已在看板中，未重复添加':result.mode==='new'?'已加入「'+plan.project+'」':'已转为待复查，保留上次决定','ok');
  }catch(e){warn(String(e))}finally{lock(false)}
 }
 const close=()=>{if(!busy){setOpen(false);select(-1);preview(undefined)}};
 return <>
 {saved?<><button className="btn btn-sm btn-primary" onClick={()=>quick(true)}>就地处理</button>
  <button className="btn btn-sm" onClick={()=>showCard(saved.projectId,saved.id)}>去看板处理</button>
  {inline&&<InlineOrder {...saved} close={()=>quick(false)} showCard={showCard} verify={verify}/>}</>:
  <button className="btn btn-sm btn-primary" data-testid="decision-send" onClick={()=>{warn('');setOpen(true)}}>加入决策看板</button>}
 {open&&<Modal title="预览决策卡" width={706} className="od-dialog" onClose={close} footer={<>
  <button className="btn" disabled={busy} onClick={close}>取消</button>
  <button className="btn btn-primary" data-testid="decision-send-confirm" disabled={!plan||busy||!owner.trim()||!due} onClick={submit}>{busy?'核对原件中…':plan?.mode==='same'?'关联已有卡片':plan?.mode==='revise'?'更新依据并复查':'确认加入看板'}</button>
 </>}>
  <div className="od-form"><h3>{caseTitle(facts)}</h3>
   <Impact facts={facts}/>
   <Sources facts={facts}/>
   <label>目标看板<select className="input" value={selected} onChange={e=>select(Number(e.target.value))}>
    {selected<0&&<option value={-1}>正在读取…</option>}
    {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    <option value={0}>新建项目看板</option>
   </select></label>
   {selected===0&&<label>项目名称<input className="input" maxLength={80} value={name} onChange={e=>rename(e.target.value)}/></label>}
   {plan?.previous&&<div className="od-warning">{plan.mode==='same'?'依据相同，将保留原卡片':'已有新依据，原决定将保留在历史中'} · {choiceSummary(plan.previous)} · {plan.previous.owner}</div>}
   {plan?.mode!=='same'&&<Assignment owner={owner} due={due} assign={assign} schedule={schedule}/>}
   <small>本机保存上述摘录、测算字段和文件版本。不会改台账、发货或发送消息。</small>
   {error&&<div role="alert">{error}</div>}
  </div>
 </Modal>}
 </>;
}

export function OrderCard({value,open,issue}:{value:OrderDecision;open:()=>void;issue?:string}){
 const a=decisionAdvice(value.facts);
 const late=needsDecision(value)&&value.due<ymd();
 return <div className="od-card" data-testid="order-decision-card">
  <div><b className={issue?'od-warning':''}>{issue?'待复查':caseStatus(value)}</b><small>{value.facts.order}</small></div>
  <strong>{value.choice?.kind==='一致'?value.facts.label+'已一致':a.title}</strong>
  <small>{[value.facts.model,value.facts.sources[0].party].filter(Boolean).join(' · ')}</small>
  <div className="od-card-detail">{issue||(value.choice?choiceSummary(value)+' · '+value.choice.reason:a.explanation||a.action)}</div>
  <div className="od-card-foot"><small className={late?'od-warning':''}>{value.owner} · {late?'已逾期 ':''}{value.due}</small>
   <button className="btn btn-sm" onMouseDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();open()}}>{issue?'核对变化':needsDecision(value)?'处理':'查看决定'}</button>
  </div>
 </div>;
}

type DeskProps={projectId:number;cards:BoardItem[];issues?:Record<string,string>;alerts:Record<string,string>;initial:string;readOnly:boolean;close:()=>void;apply:(id:string,value:OrderDecision,revision?:string)=>Promise<void>;locate:(id:string)=>void};
export function OrderDecisionDesk({projectId,cards,initial,readOnly,close,apply,locate,issues={},alerts}:DeskProps){
 const [id,select]=useState(initial);
 const [busy,lock]=useState(false);
 const all=cards.filter(c=>c.meta?.orderDecision).sort((a,b)=>{
  const x=a.meta!.orderDecision!,y=b.meta!.orderDecision!;
  return Number(!!(issues[b.id]||alerts[b.id]))-Number(!!(issues[a.id]||alerts[a.id]))||Number(needsDecision(y))-Number(needsDecision(x))||x.due.localeCompare(y.due);
 });
 const current=all.find(c=>c.id===id)||all[0];
 if(!current)return null;
 const pending=all.filter(i=>issues[i.id]||alerts[i.id]||needsDecision(i.meta!.orderDecision!)).length;
 return <Modal title={'订单决策 · '+pending+' 项待处理'} className="od-dialog" width={all.length>1?972:720} onClose={()=>{if(!busy)close()}}>
  <div className={'od-desk'+(all.length>1?' multiple':'')}>
   {all.length>1&&<nav aria-label="订单决策">{all.map(card=>{
    const value=card.meta!.orderDecision!;
    return <button type="button" disabled={busy} key={card.id} aria-current={card.id===current.id} onClick={()=>select(card.id)}>
     <strong>{caseTitle(value.facts)}</strong>
     <small>{issues[card.id]||alerts[card.id]?'待复查':caseStatus(value)} · {value.owner} · {value.due}</small>
    </button>
   })}</nav>}
   <ChooseOrder key={current.id+'-'+current.meta!.orderDecision!.at} issue={issues[current.id]} alert={alerts[current.id]} value={current.meta!.orderDecision!} readOnly={readOnly||!!current.meta!.locked}
    preview={()=>api.recheckOrder(projectId,current.id,sha256Hex(JSON.stringify(current.meta!.orderDecision)))}
    busy={busy} apply={async (v,revision)=>{
     lock(true);select(current.id);
     try{await apply(current.id,v,revision)}finally{lock(false)}
    }} locate={()=>{if(!busy)locate(current.id)}}/>
  </div>
 </Modal>
}
function ChooseOrder({value,readOnly,busy,apply,locate,issue,alert,preview}:{value:OrderDecision;issue?:string;alert?:string;readOnly:boolean;busy:boolean;apply:(v:OrderDecision,revision?:string)=>Promise<void>;locate:()=>void;preview:()=>Promise<RevisionPreview>}){
 const {facts,choice}=value;
 const [selected,select]=useState('核实'),[reason,setReason]=useState('');
 const [owner,assign]=useState(value.owner),[due,schedule]=useState(value.due);
 const [error,warn]=useState(''),[editing,edit]=useState(!choice);
 const [revision,inspect]=useState<RevisionPreview>(),[checking,wait]=useState(false);
 const linked=facts.sources.every(s=>!!s.fileId);
 async function review(commit=false){
  if(checking||busy)return;
  wait(true);warn('');
  try{
   if(!commit){inspect(await preview());return}
   if(!revision)return;
   await apply(revision.current,revision.token);
   toast(revision.agreement?'已核对一致，保留上次决定':'已更新依据，请重新决定','ok');
  }catch(e){inspect(undefined);warn(e instanceof Error?e.message:String(e))}finally{wait(false)}
 }
 const advice=decisionAdvice(facts);
 async function save(){
  if(busy)return;
  try{
   const kind=selected==='核实'||selected==='排除'?selected:'采用';
   const next=recordChoice(value,{kind,owner:owner.trim(),due,reason:reason.trim()||(kind==='核实'?advice.action:''),at:Date.now(),...(kind==='采用'?{source:Number(selected)}:{})});
   await apply(next);edit(false);warn('');
  }catch(e){warn(String(e))}
 }
 return <div className="od-form" data-testid="decision-editor">
  <div className="od-title"><h3>{issue?[facts.order,facts.model,facts.label+'待复查'].filter(Boolean).join(' · '):caseTitle(facts)}</h3><button className="btn btn-sm" onClick={locate}>定位卡片</button></div>
  {!issue&&alert&&<section className="bc-change" role="status" data-testid="fulfillment-alert">
   <b>履约待核对 · {alert}</b>
   <div>请核对最新流水和发货记录。订单、回款和原决定都保持不变。</div>
  </section>}
  {issue?<section className="bc-change" role="status"><b>待复查 · {issue}</b>
   <div>{linked?'只复核这张卡原来关联的文件。原件有增减时，请回工作台核对完整订单。':'包含临时导入的快照，请在工作台重新添加最新版。'}</div>
   {!readOnly&&linked&&!revision&&<button className="btn btn-sm" disabled={checking||busy} onClick={()=>review()}>{checking?'核对原件中…':'核对最新原件'}</button>}
  </section>:<>
   {choice?.kind!=='一致'&&<Impact facts={facts}><CopyQuestion facts={facts}/></Impact>}
   <ShippingTrial facts={facts} selected={activeChoice(value)}/>
  </>}
  {issue&&revision&&!readOnly&&<section className="od-revision" data-testid="revision-preview">
   <b>{revision.agreement?'新版的'+facts.label+'已一致':'新版仍有'+facts.label+'差异'}</b>
   {revision.current.facts.sources.map((s,i)=>s.version!==facts.sources[i].version&&<div key={i}>
    {s.name}　{sourceValue(facts,facts.sources[i])} → <strong>{sourceValue(facts,s)}</strong>
   </div>)}
   <Sources facts={revision.current.facts} current/>
   <small>确认后保留历史，{revision.agreement?'收起此项提醒':'按新版重新决定'}。不修改台账或原件。</small>
   <div className="od-actions">
    <button className="btn" disabled={busy||checking} onClick={()=>inspect(undefined)}>取消更新</button>
    <button className="btn btn-primary" disabled={busy||checking} onClick={()=>review(true)}>{revision.agreement?'确认本项已一致':'更新依据，重新决定'}</button>
   </div>
  </section>}
  {issue&&<b>上次依据</b>}
  <Sources facts={facts} current={!issue}/>
  <small>{facts.sources.some(s=>!s.fileId)?'包含临时导入的快照。原件变动后请重新导入核对。':'关联原件变动或离线时将提示复查。'} 正式决定请核对有效回签。</small>
  {choice&&<section className="od-current"><b>{choiceSummary(value)}</b><p>{choice.reason}</p>
   <small>{choice.owner} · 复查 {choice.due} · {new Date(choice.at).toLocaleString()}</small></section>}
  {readOnly?<small>只读，当前不能修改决策。</small>:revision&&issue||choice?.kind==='一致'?null:editing?<>
   <label>处理方案<select className="input" value={selected} onChange={e=>select(e.target.value)}>
    <option value="核实">先核实，暂缓有争议的部分</option>
    {advice.canChoose&&!issue&&facts.sources.map((s,i)=><option key={i} value={i}>采用 {sourceValue(facts,s)} · {s.name}</option>)}
    <option value="排除">排除本次差异，无需处理</option>
   </select></label>
   <label>{selected==='核实'?'下一步':'决定依据（必填）'}<textarea className="input" rows={2} maxLength={400}
    placeholder={selected==='核实'?advice.action:'例如，已收到客户回签，请注明确认时间和版本'} value={reason} onChange={e=>setReason(e.target.value)}/></label>
   <Assignment owner={owner} due={due} assign={assign} schedule={schedule}/>
   <div className="od-actions"><small>只记录决定，不改订单或执行发货。</small>
    <button className="btn btn-primary" data-testid="decision-record" onClick={save}
     disabled={busy||!owner.trim()||!due||selected!=='核实'&&!reason.trim()}>{busy?'正在保存…':selected==='核实'?'安排核实':'记录决定'}</button>
   </div>
  </>:<button className="btn" onClick={()=>{select('核实');setReason('');edit(true)}}>{choice?.kind==='核实'?'填写核实结果':'重新评估'}</button>}
  {error&&<div role="alert">{error}</div>}
  {value.history.length>0&&<details><summary>历史记录 · {value.history.length}</summary>
   {value.history.map((h,i)=><p key={i}>{new Date(h.at).toLocaleString()} · {h.owner}<br/>{h.summary}<br/>{h.reason}</p>)}
  </details>}
 </div>
}
export function decisionChanged(){window.dispatchEvent(new Event('decision-updated'))}
type InlineProps={
 id:string;projectId:number;close:()=>void;showCard:(project:number,id:string)=>void;verify?:()=>Promise<void>;
};
export function InlineOrder({id,projectId,close,showCard,verify}:InlineProps){
 const [item,update]=useState<BoardItem>();
 const alerts=useFulfillment(item?[item]:[]);
 const [error,warn]=useState(''),[issues,mark]=useState<Record<string,string>>({});
 useEffect(()=>{
  let live=true;
  Promise.all([api.getProject(projectId),api.getBoard(projectId)]).then(([project,b])=>{
   if(!live)return;
   const card=b.items.find(i=>i.id===id);
   if(!card?.meta?.orderDecision||!project||project.status!=='active'||project.boardSkin!=='standard'||project.decisionClosedAt!==undefined){
    warn('当前决定已移除或项目已关闭');return;
   }
   update(card);mark(b.orderIssues||{});
  }).catch(()=>{if(live)warn('读取失败，请重新打开')});
  return ()=>{live=false};
 },[projectId,id]);
 if(!item)return <Modal title="订单决策" onClose={close}>{error||'加载中…'}</Modal>;
 return <OrderDecisionDesk projectId={projectId} cards={[item]} issues={issues} alerts={alerts} initial={id} readOnly={false} close={close}
  locate={()=>{close();showCard(projectId,id)}} apply={async(_,next,revision)=>{
   if(!next.choice&&!revision)throw Error('请先选择处理方案');
   if(verify&&next.choice?.kind==='采用')await verify();
   const expected=sha256Hex(JSON.stringify(item.meta!.orderDecision));
   const current=revision?(await api.recheckOrder(projectId,id,expected,revision)).current:await api.recordOrderChoice(projectId,id,expected,next.choice!);
   if(revision)mark({});
   update({...item,meta:{...item.meta,orderDecision:current}});
   decisionChanged();
  }}/>;
}
