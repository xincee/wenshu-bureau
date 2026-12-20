import {ymd} from './calendar';
import {decisionDate} from './decision';
import {sha256Hex,type BoardItem,type KbCard} from './projects';
import type {FileRow} from './store';

export type Reference={id:string;title:string;stamp:string};
export type Alternative=Reference&{benefit:string;cost:string};
export type Goal={name:string;test:'人工判断'|'不超过'|'不少于';target:string;unit:string};
export type Proposal={
 question:string;options:Alternative[];basis?:Reference;condition:string;owner:string;due:string;goal:Goal;
};
export type Resolution={selected:string;reason:string;at:number};
export type Outcome={value:string;met:boolean;note:string;at:number;followed?:{at:number;summary:string}};
export type PastComparison={at:number;question:string;choice:string;reason:string;basis:string;condition:string;expected:string;outcome:string;owner:string;due:string;note?:string;followed?:string};
export type Comparison=Proposal&{at:number;verdict?:Resolution;result?:Outcome;history:PastComparison[]};
export type CompareAction=
 |{kind:'draft'|'decide';proposal:Proposal;selected:string;reason:string;verified:boolean}
 |{kind:'review';outcome:Outcome}
 |{kind:'follow';summary:string};
export type CompareRequest={projectId:number;id:string;expected:string;action:CompareAction};

export interface CompareContext{
 items:BoardItem[];
 files:Map<number,FileRow>;
 kb:Map<number,KbCard>;
 state:Record<number,string>;
 textInfo:Record<number,{revision?:number}>;
}

const str=(s:unknown,n:number):s is string=>typeof s==='string'&&s.length<=n;
const valid=(s:unknown,n:number):s is string=>str(s,n)&&!!s.trim();
const idOK=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(s);
const when=(x:unknown)=>Number.isSafeInteger(x)&&Number(x)>0&&Number(x)<=8640000000000000;
const decimal=(v:unknown):v is string=>typeof v==='string'&&/^-?\d{1,12}(?:\.\d{1,6})?$/.test(v);
const testOK=(s:unknown)=>s==='人工判断'||s==='不少于'||s==='不超过';
const label=(s:string)=>s.split(/\r?\n/).map(x=>x.trim()).find(Boolean)?.slice(0,96)||'';
const reference=(r:Reference)=>r&&idOK(r.id)&&valid(r.title,96)&&str(r.stamp,64)&&/^[0-9a-f]{64}$/.test(r.stamp)?
 {id:r.id,title:r.title,stamp:r.stamp}:undefined;

// The board stores the agreements and the versions they used, separate from
// public sticky-note text. Styling, movement and selection are deliberately ignored.
export function optionContent(i:BoardItem,ctx:CompareContext){
 if(i.type==='file')return i.fileId&&ctx.files.get(i.fileId)?.name||i.fileName;
 if(i.type==='knowledge'){
  const entry=i.kbId&&ctx.kb.get(i.kbId);
  return entry?entry.question+'\n'+entry.excerpt:i.text;
 }
 return i.text;
}
export function canCompare(i:BoardItem){
 return i.type!=='frame'&&!i.meta?.orderDecision&&!i.meta?.comparison&&!i.meta?.taskSource;
}
export function canBeBasis(i:BoardItem){
 return canCompare(i)&&!i.meta?.derivedKind&&!i.meta?.latticeSnapshot;
}
export function makeReference(i:BoardItem,ctx:CompareContext):Reference|undefined{
 if(!canCompare(i))return;
 const text=optionContent(i,ctx),title=label(text);
 if(!title)return;
 const version:unknown[]=[i.id,i.type,text];
 if(i.type==='file'){
  const f=i.fileId&&ctx.files.get(i.fileId);
  if(!f||ctx.state[f.id]!=='ok')return;
  version.push(f.id,f.path,f.size,f.mtime,ctx.textInfo[f.id]?.revision);
 }else if(i.type==='knowledge'){
  const k=i.kbId&&ctx.kb.get(i.kbId);
  if(!k||k.stale||k.missing||k.draft)return;
  version.push(k.id,k.version);
 }else if(i.meta?.derivedKind){
  // An AI analysis can be an alternative, never its own independent evidence.
  version.push(i.meta.sourceHash,i.meta.findingReviews,i.meta.latticeSnapshot);
  for(const id of i.meta.sourceItemIds||[]){
   const original=ctx.items.find(x=>x.id===id);
   if(!original||original.meta?.derivedKind)return;
   const ref=makeReference(original,ctx);
   if(!ref)return;
   version.push(ref.stamp);
  }
 }
 return {id:i.id,title,stamp:sha256Hex(JSON.stringify(version))};
}
export function optionFrom(item:BoardItem,ctx:CompareContext):Alternative|undefined{
 const source=makeReference(item,ctx);
 if(!source)return;
 // Quote only explicitly labelled lines, never manufacture a benefit or a cost.
 const lines=optionContent(item,ctx).split(/\r?\n/).map(x=>x.trim());
 const pick=(re:RegExp)=>lines.map(x=>x.match(re)?.[1]?.trim()).filter(Boolean).join('；').slice(0,240);
 return {...source,benefit:pick(/^(?:优势|优点|收益|好处|价值|可节省|利)[：:]\s*(.+)$/),
  cost:pick(/^(?:成本|风险|不足|代价|缺点|劣势|弊)[：:]\s*(.+)$/)};
}
export function changedReferences(c:Proposal,ctx:CompareContext){
 const issues:string[]=[];
 for(const r of [...c.options,...(c.basis?[c.basis]:[])]){
  const i=ctx.items.find(x=>x.id===r.id);
  const current=i&&makeReference(i,ctx);
  const which=(r===c.basis?'依据':'方案')+'「'+r.title+'」';
  if(!current||r===c.basis&&!canBeBasis(i!))issues.push(which+'已移除或不可用');
  else if(current.stamp!==r.stamp||current.title!==r.title)issues.push(which+'已更新');
 }
 return issues;
}

export function goalText(g:Goal){
 return g.name+(g.test==='人工判断'?'':' '+g.test+' '+g.target+g.unit);
}
export function outcomeText(result:Outcome,goal:Goal){
 return (result.met?'已达标':'未达标')+' · '+result.value+(goal.test==='人工判断'?'':goal.unit);
}
// Six decimal places, including boundary cases beyond Number.MAX_SAFE_INTEGER.
export function scaled(s:string){
 const [a,b='']=s.replace(/^-/,'').split('.');
 return BigInt(a+b.padEnd(6,'0'))*(s.startsWith('-')?-1n:1n);
}
export function decimalText(scaledValue:bigint){
 const digits=(scaledValue<0n?-scaledValue:scaledValue).toString().padStart(7,'0');
 const frac=digits.slice(-6).replace(/0+$/,'');
 return (scaledValue<0n?'-':'')+digits.slice(0,-6)+(frac?'.'+frac:'');
}
export function differenceText(diff:bigint,unit:string){
 return decimalText(diff<0n?-diff:diff)+(unit==='%'?' 个百分点':unit);
}
export function goalGap(g:Goal,value:string){
 if(g.test==='人工判断'||!decimal(value)||!decimal(g.target))return '';
 const diff=scaled(value)-scaled(g.target);
 if(!diff)return '刚好达标';
 const n=differenceText(diff,g.unit);
 return (g.test==='不超过'?(diff>0n?'超出上限 ':'低于上限 '):(diff>0n?'超过目标 ':'还差 '))+n;
}
export function evaluateGoal(g:Goal,value:string,manual?:boolean){
 if(g.test==='人工判断')return valid(value,240)&&typeof manual==='boolean'?manual:undefined;
 if(!decimal(value)||!decimal(g.target))return;
 return g.test==='不超过'?scaled(value)<=scaled(g.target):scaled(value)>=scaled(g.target);
}

export function cleanProposal(raw:unknown):Proposal|undefined{
 const c=raw as Proposal;
 if(!c||!valid(c.question,160)||!valid(c.owner,60)||!decisionDate(c.due)||!str(c.condition,300)||
    !Array.isArray(c.options)||c.options.length<2||c.options.length>5)return;
 const goal=c.goal;
 if(!goal||!str(goal.name,140)||!testOK(goal.test)||!str(goal.unit,14)||!str(goal.target,20)||
    goal.test!=='人工判断'&&goal.target&&!decimal(goal.target))return;
 const options:Alternative[]=[];
 for(const item of c.options){
  const ref=reference(item);
  if(!ref||!str(item.benefit,240)||!str(item.cost,240)||options.some(x=>x.id===ref.id))return;
  options.push({...ref,benefit:item.benefit,cost:item.cost});
 }
 const basis=c.basis&&reference(c.basis);
 if(c.basis&&(!basis||options.some(x=>x.id===basis.id)))return;
 return {question:c.question,owner:c.owner,due:c.due,condition:c.condition,options,...(basis?{basis}:{}),
  goal:{name:goal.name,test:goal.test,target:goal.test==='人工判断'?'':goal.target,unit:goal.test==='人工判断'?'':goal.unit}};
}
export function missingForDecision(p:Proposal){
 const missing:string[]=[];
 if(!p.basis)missing.push('独立依据');
 if(!p.condition.trim())missing.push('改选条件');
 if(p.options.some(row=>!row.benefit.trim()||!row.cost.trim()))missing.push('各方案的收益和代价');
 if(!p.goal.name.trim()||p.goal.test!=='人工判断'&&!decimal(p.goal.target))missing.push('复盘目标');
 return missing;
}
export function cleanComparison(raw:unknown):Comparison|undefined{
 const c=raw as Comparison,p=cleanProposal(c);
 if(!p||!when(c.at)||!Array.isArray(c.history)||c.history.length>32)return;
 const history:PastComparison[]=[];
 for(const h of c.history){
  if(!h||!when(h.at)||!valid(h.question,160)||!valid(h.choice,96)||!valid(h.reason,400)||!valid(h.owner,60)||
     !decisionDate(h.due)||!valid(h.expected,190)||!str(h.outcome,300)||!valid(h.condition,300)||!valid(h.basis,96))return;
  const {at,question,choice,reason,owner,due,expected,outcome,condition,basis}=h;
  if(h.note!==undefined&&!str(h.note,400)||h.followed!==undefined&&!valid(h.followed,400))return;
  history.push({at,question,choice,reason,owner,due,expected,outcome,condition,basis,...(h.note?{note:h.note}:{}),...(h.followed?{followed:h.followed}:{})});
 }
 const fresh:Comparison={...p,history,at:c.at};
 if(c.verdict){
  const {selected,reason,at}=c.verdict;
  if(!when(at)||at!==c.at||!valid(reason,400)||!p.options.some(o=>o.id===selected)||missingForDecision(p).length)return;
  fresh.verdict={selected,reason,at};
 }
 if(c.result){
  const {value,met,at,note}=c.result;
  if(!fresh.verdict||!when(at)||at<c.at||!str(note,400)||!valid(value,240)||typeof met!=='boolean'||
    evaluateGoal(p.goal,value,met)!==met)return;
  fresh.result={value,met,at,note};
  if(c.result.followed!==undefined){
   const f=c.result.followed;
   if(met||!f||!when(f.at)||f.at<at||!valid(f.summary,400))return;
   fresh.result.followed={at:f.at,summary:f.summary};
  }
 }
 return fresh;
}

export function comparisonState(c:Comparison,ctx:CompareContext,today=ymd()){
 if(changedReferences(c,ctx).length)return '待复查';
 if(!c.verdict)return c.basis?'待决定':'待补依据';
 if(c.result)return c.result.met?'已达标':c.result.followed?'已跟进':'未达标';
 return c.due<=today?'待复盘':'已决定';
}
export function chosen(c:Comparison){
 return c.options.find(o=>o.id===c.verdict?.selected)?.title||'';
}
export function updateComparison(previous:Comparison|undefined,action:CompareAction,ctx:CompareContext,now:number):Comparison{
 const ensure=(p:Proposal)=>{
  if(changedReferences(p,ctx).length)throw Error('方案或依据已变化，请重新核对');
 };
 if(action.kind==='follow'){
  if(!previous?.verdict||!previous.result||previous.result.met||previous.result.followed)throw Error('此复盘无需再跟进');
  ensure(previous);
  if(!valid(action.summary,400))throw Error('请填写实际处理结果');
  const result=cleanComparison({...previous,result:{...previous.result,followed:{at:now,summary:action.summary.trim()}}});
  if(!result)throw Error('无法记录处理结果，请重新核对');
  return result;
 }
 if(action.kind==='review'){
  if(!previous?.verdict||previous.result)throw Error('该决定无法重复复盘');
  ensure(previous);
  const {value,met,note}=action.outcome;
  const result=cleanComparison({...previous,result:{value,note,met:evaluateGoal(previous.goal,value,met),at:now}});
  if(!result)throw Error('请核对实际结果及单位');
  return result;
 }
 if(action.kind!=='draft'&&action.kind!=='decide')throw Error('未知决策操作');
 const proposal=cleanProposal(action.proposal);
 if(!proposal)throw Error('请核对问题、方案、负责人和复盘日期');
 ensure(proposal);
 const history=[...(previous?.history||[])];
 if(previous?.verdict){
  history.unshift({at:previous.at,question:previous.question,choice:chosen(previous),reason:previous.verdict.reason,
   basis:previous.basis!.title,condition:previous.condition,owner:previous.owner,due:previous.due,
   expected:goalText(previous.goal),outcome:previous.result?outcomeText(previous.result,previous.goal):'',
   note:previous.result?.note,followed:previous.result?.followed?.summary});
 }
 const candidate:Comparison={...proposal,history:history.slice(0,32),at:now};
 if(action.kind==='decide'){
  if(action.verified!==true||missingForDecision(proposal).length)throw Error('请先核对依据，并补全比较和复盘目标');
  candidate.verdict={selected:action.selected,reason:action.reason,at:now};
 }
 const result=cleanComparison(candidate);
 if(!result)throw Error('请选择方案并写明决定理由');
 return result;
}
