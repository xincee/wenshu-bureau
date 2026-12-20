import React,{useState} from 'react';
import {Modal} from './ui';
import {ymd,addDays} from '../core/calendar';
import {comparisonMetrics,testLimits,oneChangeOptions,askForChange,type MetricRow,type MetricCheck} from '../core/comparison-metrics';
import {EditableQuestion} from './OrderDecision';
import {comparisonPrompt,reportAdvice,type ReportAdvice} from '../core/comparison-analysis';
import {LatticeDialog} from './LatticeDialog';
import {
 canBeBasis,canCompare,changedReferences,chosen,comparisonState,evaluateGoal,goalText,goalGap,makeReference,
 missingForDecision,optionContent,optionFrom,outcomeText,type Alternative,type CompareAction,
 type CompareContext,type Comparison,type Goal,type Proposal
} from '../core/board-comparison';

const letter=(n:number)=>String.fromCharCode(65+n);
function NextQuestions({check,options}:{check:MetricCheck;options:Alternative[]}){
 const suggestions=oneChangeOptions(check);
 if(!suggestions)return null;
 if(!suggestions.length)return <small>每个方案至少有两项未达标。只改一个数值还不够。</small>;
 return <div className="bc-ask" data-testid="comparison-requests">
  <b>原条件不变，可以争取什么？</b>
  {suggestions.map(s=><div className="bc-ask-item" key={JSON.stringify([s,options[s.index].stamp])}>
   <span>{letter(s.index)} · {options[s.index].title}</span>
   <span>{s.name}需{s.action} <strong>{s.distance}</strong>，到 {s.target}{s.unit}</span>
   <EditableQuestion action={'拟询问 '+letter(s.index)} draft={()=>askForChange(s)}
    hint="草稿省略了目标值和其他报价。复制前请核对内容。"/>
  </div>)}
 </div>;
}
function LimitTrial({rows,options}:{rows:MetricRow[];options:Alternative[]}){
 const [index,select]=useState(0),[target,change]=useState<string>();
 const limits=rows.filter(r=>r.limit);
 const row=limits[index]||limits[0],base=testLimits(limits);
 if(!row||!base)return null;
 const g=row.limit!.goal;
 const proposed=target??g.target;
 const trial=testLimits(limits,{name:g.name,target:proposed.trim()});
 const summary=(pass:number[])=>pass.length?pass.map(letter).join('、')+' 符合已核对的 '+base.count+' 项限制':
   base.count===1?'没有方案符合这项限制':'没有方案同时满足已核对的 '+base.count+' 项限制';
 return <div className="bc-limit" data-testid="limit-trial">
  <b className={!base.passing.length?'od-warning':''}>{summary(base.passing)}</b>
  <details onToggle={e=>{if(!e.currentTarget.open){change(undefined);select(0)}}}>
   <summary>换个条件试算</summary>
   <div className="bc-limit-fields">
    <label>暂时调整<select className="input" value={index} onChange={e=>{select(Number(e.target.value));change(undefined)}}>
     {limits.map((l,i)=><option key={l.name} value={i}>{l.name} · {l.limit!.goal.test} {l.limit!.goal.target}{l.unit}</option>)}
    </select></label>
    <label>试算值（{g.unit}）<input className="input" aria-label="临时试算值" inputMode="decimal" maxLength={19}
     value={proposed} onChange={e=>change(e.target.value)}/></label>
    <button type="button" className="btn btn-sm" disabled={proposed===g.target} onClick={()=>change(undefined)}>还原</button>
   </div>
   <div className="od-actions">
    {row.entries.map((entry,i)=><button className="btn btn-sm" key={i} type="button"
     onClick={()=>change(entry.number)}>按 {letter(i)} 的 {entry.number}{row.unit}</button>)}
   </div>
   <div className="bc-limit-result" aria-live="polite" data-testid="limit-result">
    {trial?<><strong>{proposed===g.target?'原条件':'试算'} · {summary(trial.passing)}</strong>
     {trial.options.map(o=><div key={o.index}>
      <span>{letter(o.index)} · {options[o.index].title}</span>
      <span className={o.missed.length?'od-warning':''}>{o.missed.join('、')||'符合'}</span>
     </div>)}</>:<span className="od-warning">请填写非负数字，整数最多 12 位，小数最多 6 位。</span>}
   </div>
   <small>仅调整这一项。下表、复盘目标和确认决定仍按原依据，收起后清空试算。</small>
  </details>
 </div>;
}
function Metrics({check,options,useGoal}:{check:MetricCheck;options:Alternative[];useGoal?:(g:Goal)=>void}){
 const [all,expand]=useState(false);
 const {rows,unmatched}=check;
 const missing=unmatched.length>0&&<small className="od-warning">未计入{unmatched.join('、')}。请核对每个方案的指标名称、数值和单位。</small>;
 if(!rows.length)return missing||null;
 return <section className="bc-metrics" data-testid="comparison-metrics">
  <div className="bc-card-head"><b>数字对照</b><small>仅比较所有方案里同名、同单位的数值</small></div>
  {missing}
  <LimitTrial key={JSON.stringify([options.map(o=>o.stamp),rows.map(r=>r.limit?.quote)])} rows={rows} options={options}/>
  {useGoal&&<NextQuestions check={check} options={options}/>}
  <div className="bc-metric-scroll"><table>
   <thead><tr><th scope="col">指标</th>{options.map((o,i)=><th key={o.id} scope="col" title={o.title}>
    {String.fromCharCode(65+i)} · {o.title.slice(0,14)}{o.title.length>14?'…':''}</th>)}<th scope="col">关键依据</th></tr></thead>
   <tbody>{rows.slice(0,all?undefined:4).map(row=><tr key={row.name}>
    <th scope="row">{row.name}<small>相差 {row.spread}</small></th>
    {row.entries.map((e,i)=><td key={i} title={e.quote}>
     <b>{e.number} {row.unit}</b>{e.gap&&<small className={e.meets?'':'od-warning'}>{e.gap}</small>}
    </td>)}
    <td>{row.limit?<>{row.limit.goal.test} {row.limit.goal.target} {row.unit}
     {useGoal&&<button className="btn btn-sm" aria-label={'用'+row.name+'复盘'} onClick={()=>useGoal(row.limit!.goal)}>用作复盘目标</button>}
    </>:<small>未匹配明确界限</small>}</td>
   </tr>)}</tbody>
  </table></div>
  {rows.length>4&&<button className="btn btn-sm" onClick={()=>expand(!all)}>{all?'收起':'查看全部 '+rows.length+' 项'}</button>}
  <details><summary>核对数字出处</summary>{rows.map(row=><section key={row.name}>
   <b>{row.name}</b>
   {row.entries.map((e,i)=><div key={i}>{String.fromCharCode(65+i)}　{e.quote}</div>)}
   {row.limit&&<div>关键依据　{row.limit.quote}</div>}
  </section>)}</details>
 </section>;
}
function AnalysisNotes({advice,bring}:{advice?:ReportAdvice;bring?:(text:string)=>void}){
 if(!advice)return null;
 if(advice.stale)return <p className="od-warning">原分析的资料已变化，本次不引用旧判断。</p>;
 return <details className="bc-advice" data-testid="comparison-advice">
  <summary>{advice.mode} · {advice.points.length} 条可回看原话的判断</summary>
  <small>原问题　{advice.question}</small>
  <small>原话匹配只能确认文字存在。AI 提醒和反例须另行核实，不能用作独立依据。</small>
  {advice.points.map((p,i)=><section key={i}>
   <b>{p.model} · {p.review?'人工'+p.review:'待核实'}</b>
   <div>{p.judgment}</div>
   {p.counter&&<div>反例或疑问　{p.counter}</div>}
   {p.check&&<div>建议核实　{p.check}</div>}
   {!!p.warnings.length&&<small className="od-warning">{p.warnings.join(' · ')}</small>}
   {p.quotes.map((q,j)=><details key={j}>
    <summary>{q.direction}原话 · {q.name}</summary>
    <blockquote>{q.before}<mark>{q.quote}</mark>{q.after}</blockquote>
    {bring&&q.direction==='反向'&&q.quote.length<=300&&<button className="btn btn-sm" onClick={()=>bring(q.quote)}>用这句原话起草改选条件</button>}
   </details>)}
  </section>)}
  {!!advice.omitted&&<small>另有 {advice.omitted} 条已驳回或未通过引文复核，请在分析卡内查看。</small>}
 </details>;
}
function defaultProposal(ctx:CompareContext,ids:string[]):Proposal{
 const options=ids.flatMap(id=>{
  const card=ctx.items.find(i=>i.id===id),option=card&&optionFrom(card,ctx);
  return option?[option]:[];
 });
 const question=options.length===2?[options[0].title.slice(0,45),options[1].title.slice(0,45)].join(' 和 ')+'，选哪个？':'';
 return {question,options,owner:'我',due:addDays(ymd(),7),condition:'',goal:{test:'人工判断',name:'',target:'',unit:''}};
}
function OptionRows({value,ctx,edit,locate}:{value:Proposal;ctx:CompareContext;edit?:(options:Alternative[])=>void;locate?:(id:string)=>void}){
 const replace=(id:string,patch:Partial<Alternative>)=>edit?.(value.options.map(o=>o.id===id?{...o,...patch}:o));
 return <div className="bc-options">
  {value.options.map((o,n)=>{
   const card=ctx.items.find(item=>item.id===o.id);
   const content=card?optionContent(card,ctx):'';
   return <section key={o.id}>
    <div className="bc-card-head"><b><span>{String.fromCharCode(65+n)}</span>{o.title}</b>
     {edit?<button type="button" aria-label={'移除方案 '+(n+1)} className="btn btn-sm" onClick={()=>edit(value.options.filter(i=>i!==o))}>移除</button>:
      card&&<button className="btn btn-sm" onClick={()=>locate?.(o.id)}>定位</button>}</div>
    {(['benefit','cost'] as const).map(k=>{
     const name=k==='benefit'?'收益':'代价与风险';
     return edit?<label key={k}>{name}
      <textarea className="input" aria-label={'方案 '+(n+1)+' '+name} rows={2} maxLength={240}
       placeholder={k==='benefit'?'能节省或改善什么':'需要付出什么，可能出什么问题'}
       value={o[k]} onChange={e=>replace(o.id,{[k]:e.target.value})}/>
     </label>:<div key={k}><small>{name}</small><div>{o[k]||'待补充'}</div></div>;
    })}
    {content&&content!==o.title&&<details><summary>查看当前卡片内容</summary><blockquote>{content.slice(0,1500)}{content.length>1500?'…':''}</blockquote></details>}
   </section>
  })}
 </div>;
}
export function ComparisonCard({value,state,open}:{value:Comparison;state:string;open:()=>void}){
 const alert=state==='待复查'||state==='未达标'||state==='待复盘';
 return <div className="od-card bc-card" data-testid="comparison-card">
  <div><b className={alert?'od-warning':''}>{state}</b><small>{value.options.length} 个方案</small></div>
  <strong>{value.question}</strong>
  <small>{chosen(value)?'当时选择 · '+chosen(value):value.options.map(o=>o.title).join(' / ')}</small>
  <div className="od-card-detail">{value.result?[outcomeText(value.result,value.goal),goalGap(value.goal,value.result.value)].filter(Boolean).join(' · '):value.condition?'改选条件 · '+value.condition:'补充关键依据，再做决定'}</div>
  <div className="od-card-foot"><small>{value.owner} · {value.due}</small>
   <button className="btn btn-sm" onMouseDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();open()}}>
    {state==='待复查'?'核对变化':state==='待复盘'?'复盘':state==='未达标'?'处理后续':value.verdict?'查看决定':'继续比较'}
   </button></div>
 </div>;
}
type Props={
 ctx:CompareContext;initial?:Comparison;ids:string[];readOnly:boolean;close:()=>void;
 submit:(action:CompareAction)=>Promise<void>;locate:(id:string)=>void;
 analysis?:{projectId:number;prepare:()=>Promise<void>;preserve:boolean;apply:React.ComponentProps<typeof LatticeDialog>['onApply']};
};
export function ComparisonDialog({ctx,ids,initial,readOnly,submit,close,locate,analysis}:Props){
 const [value,set]=useState<Proposal>(()=>initial||defaultProposal(ctx,ids));
 const [editing,edit]=useState(!readOnly&&!initial?.verdict);
 const [selected,select]=useState(''),[reason,setReason]=useState(''),[verified,verify]=useState(false);
 const [review,showReview]=useState(false),[actual,report]=useState(''),[manual,mark]=useState<boolean>(),[note,comment]=useState('');
 const [summary,follow]=useState('');
 const [busy,lock]=useState(false),[error,warn]=useState('');
 const [session,analyze]=useState<{ids:string[];input:{question:string;options:string[]}}>();
 const condition=React.useRef<HTMLInputElement>(null);
 const [touched,touch]=useState(false);
 const patch=(p:Partial<Proposal>)=>{set({...value,...p});verify(false);touch(true);warn('')};
 const goal=(p:Partial<Goal>)=>patch({goal:{...value.goal,...p}});
 const {options,basis}=value,g=value.goal;
 const available=ctx.items.filter(i=>canCompare(i)&&!options.some(o=>o.id===i.id)&&makeReference(i,ctx));
 const sources=available.filter(canBeBasis);
 const selectedBasis=basis&&ctx.items.find(i=>i.id===basis.id);
 const changed=changedReferences(value,ctx);
 const unmet=missingForDecision(value);
 const current=initial?comparisonState(initial,ctx):'';
 const ready=options.length>=2&&!!value.question.trim()&&!!value.owner.trim()&&!!value.due&&!changed.length;
 const formal=ready&&!unmet.length&&selected&&reason.trim()&&verified;
 const meets=evaluateGoal(g,actual.trim(),manual);
 const gap=goalGap(g,initial?.result?.value||actual.trim());
 const metrics=React.useMemo(()=>changed.length?{rows:[],unmatched:[]}:comparisonMetrics(value,ctx),[changed.length,value.options,value.basis,ctx]);
 const advice=React.useMemo(()=>reportAdvice(value,ctx),[value.options,value.basis,ctx]);
 const chosenIndex=options.findIndex(o=>o.id===selected);
 const outside=metrics.rows.filter(m=>m.entries[chosenIndex]?.meets===false);
 function useGoal(next:Goal){
  if((g.name||g.target)&&JSON.stringify(g)!==JSON.stringify(next)&&!window.confirm('将当前复盘目标替换为「'+goalText(next)+'」？'))return;
  patch({goal:next});
 }
 function bring(text:string){
  if(value.condition.trim()&&!window.confirm('将已填写的改选条件替换为这句原话？'))return;
  patch({condition:text});
  condition.current?.focus();
 }
 async function inspect(){
  if(!analysis||busy||changed.length||options.length<2)return;
  lock(true);warn('');
  try{
   await analysis.prepare();
   const ids=options.map(o=>o.id);
   analyze({ids:basis?[...ids,basis.id]:ids,input:{question:comparisonPrompt(value.question),options:ids}});
  }catch(e){warn(e instanceof Error?e.message:String(e))}finally{lock(false)}
 }
 function refreshReferences(){
  const updated=options.flatMap(o=>{
   const item=ctx.items.find(i=>i.id===o.id),fresh=item&&optionFrom(item,ctx);
   return fresh?[fresh.stamp===o.stamp?o:fresh]:[];
  });
  patch({options:updated,basis:selectedBasis&&canBeBasis(selectedBasis)?makeReference(selectedBasis,ctx):undefined});
  select('');setReason('');edit(true);
 }
 function cancel(){
  if(!busy&&(!touched||window.confirm('放弃这次未保存的修改？')))close();
 }
 async function save(action:CompareAction){
  if(busy)return;
  lock(true);
  try{await submit(action)}catch(e){warn(e instanceof Error?e.message:String(e))}finally{lock(false)}
 }
 function draft(kind:'draft'|'decide'){
  const proposal={...value,owner:value.owner.trim(),question:value.question.trim(),condition:value.condition.trim()};
  void save({kind,proposal,selected,reason:reason.trim(),verified});
 }
 const footer=<>
  {error&&<span role="alert" className="od-warning">{error}</span>}
  <button className="btn" onClick={cancel} disabled={busy}>{editing||review?'取消':'关闭'}</button>
  {editing?<><button className="btn" data-testid="comparison-draft" disabled={!ready||busy} onClick={()=>draft('draft')}>{initial?.verdict?'转为待决定，保留历史':'先存草稿'}</button>
   <button className="btn btn-primary" data-testid="comparison-confirm" disabled={busy||!formal} onClick={()=>draft('decide')}>确认决定</button></>:
   !readOnly&&initial&&<>
    {!review&&<button className="btn" disabled={busy} onClick={()=>{edit(true);showReview(false);select('');setReason('');verify(false)}}>重新评估</button>}
    {current==='未达标'&&<button className="btn btn-primary" disabled={busy||!summary.trim()} onClick={()=>void save({kind:'follow',summary:summary.trim()})}>完成跟进</button>}
    {!initial.result&&!changed.length&&(review?
     <button className="btn btn-primary" data-testid="comparison-review-save" disabled={busy||meets===undefined} onClick={()=>void save({kind:'review',outcome:{value:actual.trim(),met:meets!,note:note.trim(),at:Date.now()}})}>保存复盘</button>:
     <button className="btn btn-primary" disabled={busy} onClick={()=>showReview(true)}>记录实际结果</button>)}
   </>}
 </>;
 if(session&&analysis&&!readOnly)return <LatticeDialog projectId={analysis.projectId} fileForCard={id=>ctx.items.find(i=>i.id===id)}
  ids={session.ids} comparison={session.input} preserveLayout={analysis.preserve}
  onClose={()=>analyze(undefined)} onLocate={id=>{if(!touched||window.confirm('离开对比并放弃本次未保存的修改？'))locate(id)}}
  onApply={(report,automatic,risks)=>{analysis.apply(report,automatic,risks);verify(false);analyze(undefined)}}/>;
 return <Modal title={editing?'对比方案':review?'对照预期复盘':'方案决策 · '+current} className="od-dialog bc-dialog" width={880} footer={footer} onClose={cancel}>
  <div className="od-form" data-testid="comparison-editor">
   {changed.length>0&&<div className="bc-change" role="status">
    <b>原依据有变化，旧决定需复查</b>
    {changed.map((issue,i)=><div key={i}>{issue}</div>)}
    {!readOnly&&<><small>重新读取会更新变动的卡片，移除失效引用。上次决定会保留在历史中。</small>
    <button className="btn btn-sm" disabled={busy} onClick={refreshReferences}>按最新卡片重新比较</button></>}
   </div>}
   {!editing&&initial&&<>
    <section className="od-current">
     <h3>{value.question}</h3>
     {initial.verdict&&<><b>已选 · {chosen(initial)}</b><div>{initial.verdict.reason}</div></>}
     <small>{value.owner} · {value.due} 复盘</small>
    </section>
    <div className="bc-expected">
     <div><small>当时预期</small><strong>{goalText(g)||'未设目标'}</strong></div>
     <div><small>实际结果</small><strong className={initial.result&&!initial.result.met?'od-warning':''}>{initial.result?outcomeText(initial.result,g):review&&meets!==undefined?(meets?'达标':'未达标'):'尚未复盘'}</strong></div>
    </div>
    {gap&&<b className={(initial.result?.met??meets)?'':'od-warning'}>{gap}</b>}
    {initial.result?.note&&<div>复盘记录　{initial.result.note}</div>}
    {initial.result?.followed&&<div>跟进结果　{initial.result.followed.summary}</div>}
    {current==='未达标'&&!readOnly&&<section className="bc-result">
     <label>跟进结果<input className="input" value={summary} maxLength={400} placeholder="写下已采取的措施或保留原方案的原因" onChange={e=>{follow(e.target.value);touch(true)}}/></label>
     <small>完成跟进后，工作台收起这条提醒。未达标记录保留，依据变化时仍会提醒复查。</small>
    </section>}
    {review&&<section className="bc-result">
     <label>实际结果{g.unit?'（'+g.unit+'）':''}
      <input className="input" autoFocus maxLength={g.test==='人工判断'?240:20} aria-label="实际结果" value={actual}
       placeholder={g.test==='人工判断'?'填入发生了什么':'填入实际数值'} onChange={e=>{report(e.target.value);touch(true)}}/></label>
     {g.test==='人工判断'&&<label>是否达标<select className="input" value={manual===undefined?'':String(manual)} onChange={e=>{mark(e.target.value===''?undefined:e.target.value==='true');touch(true)}}>
      <option value="">请选择</option><option value="true">达标</option><option value="false">未达标</option></select></label>}
     {actual&&g.test!=='人工判断'&&meets===undefined&&<small className="od-warning">请填数字，最多 12 位整数和 6 位小数。</small>}
     <label>经验或后续行动<input className="input" maxLength={400} value={note} onChange={e=>{comment(e.target.value);touch(true)}}/></label>
    </section>}
    {value.condition&&<div><b>什么情况下改选</b>　{value.condition}</div>}
    {basis&&<div>关键依据　{basis.title}　{selectedBasis&&<button className="btn btn-sm" onClick={()=>locate(basis.id)}>定位依据</button>}</div>}
    <Metrics check={metrics} options={options}/>
    <AnalysisNotes advice={advice}/>
    <OptionRows value={value} ctx={ctx} locate={locate}/>
   </>}
{editing&&<>
    <label>要决定什么<input className="input" maxLength={160} value={value.question} placeholder="写下需要决定的问题" onChange={e=>patch({question:e.target.value})}/></label>
    <OptionRows value={value} ctx={ctx} edit={rows=>{patch({options:rows});if(!rows.some(o=>o.id===selected))select('')}}/>
    {options.length<5&&available.some(i=>i.id!==basis?.id)&&
     <select className="input" aria-label="添加方案" value="" onChange={e=>{
      const item=available.find(i=>i.id===e.target.value);
      const option=item&&optionFrom(item,ctx);
      if(option)patch({options:[...options,option]});
     }}>
      <option value="">{options.length<2?'从看板选择至少两个方案':'＋ 添加其他方案'}</option>
      {available.filter(i=>i.id!==basis?.id).map(i=><option key={i.id} value={i.id}>{makeReference(i,ctx)?.title}</option>)}
     </select>}
    {options.length<2&&<small className="od-warning">需要两张不同的方案卡。文件须在线，知识卡须已核实。</small>}
    <div className="bc-section">
     <label>什么情况下改选<input className="input" ref={condition} maxLength={300} placeholder="例如，交期晚于客户要求就改选其他方案" value={value.condition} onChange={e=>patch({condition:e.target.value})}/></label>
     <label>关键依据<select className="input" value={basis?.id||''} onChange={e=>{
      const card=sources.find(i=>i.id===e.target.value);
      patch({basis:card&&makeReference(card,ctx)});
     }}>
      <option value="">尚无独立依据，先存为草稿</option>
      {basis&&!sources.some(i=>i.id===basis.id)&&<option value={basis.id}>已失效 · {basis.title}</option>}
      {sources.map(i=><option key={i.id} value={i.id}>{makeReference(i,ctx)?.title}</option>)}
     </select></label>
     {!basis&&!sources.length&&<small>把合同、客户回复或核实记录放上看板，再回来确认。</small>}
     {selectedBasis&&<blockquote>{optionContent(selectedBasis,ctx).slice(0,480)}
      {selectedBasis.type==='file'&&<small>　请核对原件内容，文件名不代表事实已经核实。</small>}</blockquote>}
    </div>
    <Metrics check={metrics} options={options} useGoal={useGoal}/>
    {analysis&&options.length>=2&&!changed.length&&<div className="od-actions">
     <button type="button" data-testid="comparison-analyze" className="btn" disabled={busy} onClick={inspect}>用思维格栅找反例</button>
     <small>先预览资料和问题，再决定是否调用 AI。</small>
    </div>}
    <AnalysisNotes advice={advice} bring={bring}/>
    <div className="bc-section">
     <div className="bc-goal">
      <label>复盘目标<input className="input" aria-label="复盘目标" placeholder="预期结果或指标名称" maxLength={140} value={g.name} onChange={e=>goal({name:e.target.value})}/></label>
      <label>判定方式<select className="input" value={g.test} onChange={e=>goal({test:e.target.value as Goal['test'],unit:'',target:''})}>
       <option>人工判断</option><option>不超过</option><option>不少于</option>
      </select></label>
      {g.test!=='人工判断'&&<>
       <label>目标值<input className="input" value={g.target} maxLength={20} onChange={e=>goal({target:e.target.value})}/></label>
       <label>单位<input className="input" value={g.unit} maxLength={14} onChange={e=>goal({unit:e.target.value})}/></label>
      </>}
     </div>
     <div className="od-assign">
      <label>跟进人<input className="input" value={value.owner} maxLength={60} onChange={e=>patch({owner:e.target.value})}/></label>
      <label>复盘日期<input className="input" type="date" value={value.due} onChange={e=>patch({due:e.target.value})}/></label>
     </div>
    </div>
    {unmet.length>0||!ready?<small className="od-warning">确认前还要补齐{unmet.length?' '+unmet.join('、'):'问题、方案、负责人和日期'}。草稿不表示已采纳。</small>:
     <section className="bc-section">
      <label>采用哪一项<select aria-label="采用方案" className="input" value={selected} onChange={e=>{select(e.target.value);verify(false);touch(true)}}>
       <option value="">请选择，系统不会代选</option>
       {options.map((o,n)=><option key={o.id} value={o.id}>{String.fromCharCode(65+n)} · {o.title}</option>)}
      </select></label>
      {outside.length>0&&<div role="status" className="od-warning">所选方案的{outside.map(m=>m.name+m.entries[chosenIndex].gap).join('、')}。请核对限制并在理由里写明取舍。</div>}
      <label>决定理由<textarea className="input" rows={2} maxLength={400} value={reason} onChange={e=>{setReason(e.target.value);verify(false);touch(true)}}/></label>
      <label className="bc-confirm"><input type="checkbox" checked={verified} onChange={e=>verify(e.target.checked)}/>已核对依据，确认以上取舍和复盘目标</label>
      <small>草稿只保存比较内容。选择和理由在确认决定后生效。</small>
     </section>}
   </>}
   {!!initial?.history.length&&<details>
    <summary>历史决定 · {initial.history.length}</summary>
    {initial.history.map((h,n)=><section className="bc-section" key={n}>
     <small>{new Date(h.at).toLocaleString()} · {h.owner}</small>
     <b>{h.question}　{h.choice}</b>
     <div>{h.reason}</div><small>依据　{h.basis}　改选条件　{h.condition}</small>
     <div>预期　{h.expected}　{h.outcome||'未复盘'}</div>
     {h.note&&<div>复盘记录　{h.note}</div>}
     {h.followed&&<div>跟进结果　{h.followed}</div>}
    </section>)}
   </details>}
  </div>
 </Modal>
}
