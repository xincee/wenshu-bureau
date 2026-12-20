import {scaled,differenceText,goalGap,evaluateGoal,type Proposal,type CompareContext,type Goal} from './board-comparison';

type Entry={label:string;key:string;quote:string;unit:string;number:string;bound?:Goal['test']};
export type MetricRow={
 name:string;spread:string;unit:string;
 entries:{quote:string;number:string;gap:string;meets?:boolean}[];
 limit?:{quote:string;goal:Goal};
};
const normalize=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/g,' ');
const currency:Record<string,string>={人民币:'CNY',美元:'USD',欧元:'EUR',英镑:'GBP',日元:'JPY',港元:'HKD',港币:'HKD',RMB:'CNY','€':'EUR'};
const codes='CNY|USD|EUR|GBP|JPY|HKD|CAD|AUD|SGD|NZD|RMB|人民币|美元|欧元|英镑|日元|港元|港币|€';
const suffix=codes+'|元|万元|天|日|工作日|小时|分钟|秒|人|人次|人天|件|套|台|箱|批|个|次|%|kg|千克|公斤|吨|米|公里|days?|hours?|units?|pcs';
const numberWithUnit=new RegExp('^(?:('+codes+')\\s*)?((?:\\d{1,3}(?:,\\d{3})+|\\d{1,12})(?:\\.\\d{1,6})?)\\s*('+suffix+')?((?:/|每)(?:件|人|天|小时|台|套|个|箱|月|年|kg|吨|米|批|人次))?$','i');
const boundType=(s:string):Goal['test']|undefined=>/^(?:上限|最高|不超过|至多|≤|<=|max)$/i.test(s)?'不超过':
 /^(?:下限|最低|不少于|至少|≥|>=|min)$/i.test(s)?'不少于':undefined;

// Only literal labelled values from distinct user notes. No unit conversions,
// no dates, unnamed numbers, expressions, approximate ranges or AI summaries.
function entries(text:string,limits:boolean,declared?:Map<string,string>){
 const found=new Map<string,Entry>();
 const seen=new Set<string>();
 for(const quote of text.split(/\r?\n/)){
  if(quote.length>200&&!declared)continue;
  const row=normalize(quote).replace(/^[-*•] +/,'');
  const match=row.match(/^([^:：<>≤≥=]{1,40}?)\s*(?::\s*|(?=[≤≥]|[<>]=))(.*)$/);
  if(!match)continue;
  let label=match[1].trim(),value=match[2].trim();
  const nameBound=label.match(/(上限|下限|最高|最低| max| min)$/i);
  const valueBound=value.match(/^(不超过|不少于|至多|至少|≤|≥|<=|>=)/);
  const bound=boundType((nameBound?.[1]||valueBound?.[1]||'').trim());
  if(limits)label=label.slice(0,label.length-(nameBound?.[1].length||0)).trim();
  if(valueBound)value=value.slice(valueBound[1].length).trim();
  const key=label.toUpperCase();
  if(!key||/编号|单号|序号|电话|联系|账户|手机|日期|证件|身份证/.test(key))continue;
  // Remember even duplicate or malformed constraints. Otherwise a missing
  // constraint could turn a partial match into a one-change suggestion.
  if(bound)declared?.set(key,label);
  if(quote.length>200){found.delete(key);seen.add(key);continue}
  if(seen.has(key)){found.delete(key);continue}
  seen.add(key);
  if(!!bound!==limits||nameBound&&valueBound&&bound!==boundType(valueBound[1]))continue;
  const m=numberWithUnit.exec(value);
  if(!m||!m[1]&&!m[3]||m[1]&&m[3])continue;
  const rawUnit=(m[1]||m[3]).toUpperCase();
  const unit=(currency[rawUnit]||rawUnit)+(m[4]||'').replace('每','/').toUpperCase();
  const number=m[2].replaceAll(',','');
  if(unit.length>14||number.split('.')[0].length>12)continue;
  found.set(key,{label,key,quote,number,unit,bound});
 }
 return found;
}
export type MetricCheck={rows:MetricRow[];unmatched:string[]};
export function alignMetrics(options:string[],basis=''):MetricCheck{
 if(options.length<2||options.length>5)return {rows:[],unmatched:[]};
 const declared=new Map<string,string>();
 const values=options.map(text=>entries(text,false)),limits=entries(basis,true,declared);
 const rows:MetricRow[]=[];
 for(const [key,first] of values[0]){
  if(values.some(v=>v.get(key)?.unit!==first.unit))continue;
  const group=values.map(v=>v.get(key)!);
  const numbers=group.map(v=>scaled(v.number));
  const low=numbers.reduce((a,b)=>a<b?a:b),high=numbers.reduce((a,b)=>a>b?a:b);
  const limit=limits.get(key);
  const goal:Goal|undefined=limit&&limit.unit===first.unit&&limit.bound?
   {test:limit.bound,name:first.label,unit:first.unit,target:limit.number}:undefined;
  if(low===high&&!goal)continue;
  rows.push({name:first.label,unit:first.unit,spread:differenceText(high-low,first.unit),
   entries:group.map(e=>({quote:e.quote,number:e.number,meets:goal?evaluateGoal(goal,e.number):undefined,gap:goal?goalGap(goal,e.number):''})),
   ...(goal?{limit:{goal,quote:limit!.quote}}:{})
  });
 }
 const matched=new Set(rows.filter(r=>r.limit).map(r=>r.name.toUpperCase()));
 return {rows:rows.sort((a,b)=>Number(!!b.limit)-Number(!!a.limit)),
  unmatched:[...declared].filter(([key])=>!matched.has(key)).map(([,label])=>label)};
}
export function labelledMetrics(options:string[],basis=''):MetricRow[]{
 return alignMetrics(options,basis).rows;
}
export function comparisonMetrics(p:Proposal,ctx:CompareContext){
 const note=(id:string)=>{
  const i=ctx.items.find(i=>i.id===id);
  return i?.type==='note'&&!i.meta?.derivedKind&&!i.meta?.latticeSnapshot&&!i.meta?.comparison&&!i.meta?.orderDecision?i.text:'';
 };
 return alignMetrics(p.options.map(o=>note(o.id)),p.basis?note(p.basis.id):'');
}

// A temporary change to a single explicit bound. Never modify source numbers,
// the selected option, the review goal, or the value used for formal warnings.
export function testLimits(rows:MetricRow[],adjust?:{name:string;target:string}){
 const limits=rows.filter(r=>!!r.limit);
 if(!limits.length||limits[0].entries.length<2||
    limits.some(r=>r.entries.length!==limits[0].entries.length))return;
 if(adjust&&(!limits.some(r=>r.name===adjust.name)||!/^\d{1,12}(?:\.\d{1,6})?$/.test(adjust.target)))return;
 const options=limits[0].entries.map((_,i)=>{
  const missed:string[]=[];
  for(const row of limits){
   const g=row.limit!.goal;
   const goal=adjust?.name===row.name?{...g,target:adjust.target}:g;
   const value=row.entries[i].number;
   if(evaluateGoal(goal,value)!==true)missed.push(goal.name+goalGap(goal,value));
  }
  return {index:i,missed};
 });
 return {count:limits.length,options,passing:options.filter(o=>!o.missed.length).map(o=>o.index)};
}

export type ChangeRequest={
 index:number;name:string;unit:string;current:string;target:string;
 action:'减少'|'增加';distance:string;
};

// Keep the original terms fixed. Show the exact movement needed for each
// near miss, without ranking incomparable costs, percentages or lead times.
export function oneChangeOptions(check:MetricCheck):ChangeRequest[]|undefined{
 if(check.unmatched.length)return;
 const limits=check.rows.filter(row=>row.limit);
 const base=testLimits(limits);
 if(!base||base.passing.length)return;
 const suggestions:ChangeRequest[]=[];
 for(const option of base.options){
  const misses=limits.filter(r=>evaluateGoal(r.limit!.goal,r.entries[option.index].number)===false);
  if(option.missed.length!==misses.length)return;
  if(misses.length!==1)continue;
  const row=misses[0],g=row.limit!.goal,current=row.entries[option.index].number;
  const delta=scaled(g.target)-scaled(current);
  suggestions.push({index:option.index,name:row.name,unit:row.unit,current,target:g.target,
   action:delta<0n?'减少':'增加',distance:differenceText(delta,row.unit)});
 }
 return suggestions;
}

// Never send the target, source quotes, project title or competing offer to
// another party. This text is a local draft and can be edited before copying.
export function askForChange(change:ChangeRequest){
 const time=/^(天|工作日|日|小时|分钟|秒|days?|hours?)$/i.test(change.unit);
 const word=time?(change.action==='减少'?'缩短':'延长'):(change.action==='减少'?'降低':'提高');
 return '你好，其他条件不变的情况下，能否进一步'+word+'“'+change.name+'”？请告知可以承诺的数值（'+change.unit+'）、适用条件和可能的额外费用，谢谢。';
}
