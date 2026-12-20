import {daysBetween} from './calendar';
import {decisionDate} from './decision';
import {cents,money} from './trade-types';
import {orderEvidence,summarizeDocument} from './order-summary';
import type {FieldDifference} from './order-differences';

export type CaseEvidence={
  version:string; fileId?:number; name:string; value:string; line:number; quote:string;cell?:string;
  party:string; currency:string; unit:string; price:string; quantity:string; uncertain:boolean;
};
export type OrderFacts={
  order:string; label:string; model:string; ownership:boolean; sources:CaseEvidence[];
};
export type OrderChoice={
  kind:'核实'|'采用'|'排除'|'一致'; reason:string; owner:string; due:string; source?:number; at:number;
};
export type OrderDecision={
  facts:OrderFacts; owner:string; due:string; at:number; choice?:OrderChoice;
  history:{at:number; summary:string; reason:string; owner:string; due:string}[];
};

const labels=['客户','币种','合计','单价','数量','运费','约定首付','交期'];
const amountFields=['合计','单价','运费','约定首付'];
const safe=(s:unknown,n:number):s is string=>typeof s==='string'&&s.length<=n;
const time=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=8640000000000000;
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const normalized=(s:string)=>s.normalize('NFKC').toUpperCase().trim();
const one=(values:string[])=>values.length&&values[0]&&values.every(v=>v===values[0])?values[0]:'';
const unique=(values:string[])=>Array.from(new Set(values));
function date(s:string){
 const m=s.match(/^(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})日?$/);
 return m&&decisionDate([m[1],m[2].padStart(2,'0'),m[3].padStart(2,'0')].join('-'))||'';
}

function checkedCurrency(text:string){
 const found=new Set<string>();
 const codes:Record<string,string>={RMB:'CNY','人民币':'CNY','美元':'USD','欧元':'EUR','€':'EUR','日元':'JPY','港币':'HKD','港元':'HKD','英镑':'GBP'};
 for(const match of text.toUpperCase().matchAll(/(?:(?<![A-Z])(?:CNY|USD|EUR|GBP|HKD|JPY|RMB)(?![A-Z])|人民币|美元|欧元|€|日元|港币|港元|英镑)/g)){
  found.add(codes[match[0]]||match[0]);
 }
 // Bare currency symbols can be ambiguous. Don't assign a currency by default.
 return found.size===1?[...found][0]:'';
}
function checkedUnit(text:string){
 const units=Array.from(text.matchAll(/(?:计量单位|(?<!购货)单位|\bunit(?! price)) *:? *([a-zA-Z]{1,8}|公斤|千克|套|件|箱|个|台|只|张|吨|米|包|组|双|对|支|条|卷|片)(?=$|[\s,;|])/gi),m=>m[1].toUpperCase());
 const counts=Array.from(text.matchAll(/(?:数量|quantity|qty) *:? *\d+ *(公斤|千克|套|件|箱|个|台|只|张|吨|米|包|组|双|对|支|条|卷|片|pcs?|sets?|kg|units?)(?=$|[\s,;|])/gi),m=>m[1].toUpperCase());
 return one([...units,...counts]);
}
export function caseEvidence(raw:string,field:FieldDifference,index:number,source:{name:string;version:string;fileId?:number;partial?:boolean;addresses?:string[]}):CaseEvidence{
 const entry=field.values[index];
 const part=raw.slice(0,20000);
 const doc=summarizeDocument(part);
 const fields=new Map(doc.values.map(([k,v])=>[k,v]));
 if(fields.get(field.label)!==entry.value)throw Error('来源内容已更新，请重新核对');
 if(field.model&&normalized(fields.get('型号')||'')!==field.model)throw Error('产品型号已变化');
 const lines=orderEvidence(part,field.label,entry.value);
 const found=lines.length===1&&lines[0].quote.length<=280?lines[0]:undefined;
 const rows=doc.text.split(/\r?\n/).map(r=>summarizeDocument(r));
 const column=(key:string)=>rows.flatMap(row=>row.values.filter(([k])=>k===key).map(([,v])=>v));
 const qty=column('数量');
 const prices=column('单价');
 const decimal=/(?:数量|qty|quantity) *:? *\d+[.,]\d/i.test(doc.text);
 const uncertain=!!source.partial||raw.length>20000||!found||column(field.label).length!==1
  ||unique(rows.map(x=>x.number).filter(Boolean)).length>1||unique(column('客户')).length>1
  ||(['单价','数量'].includes(field.label)&&(decimal||qty.length>1||prices.length>1||column('型号').length!==1));
 return {
  name:source.name.slice(0,300),version:source.version,...(source.fileId?{fileId:source.fileId}:{}),
  value:entry.value,line:found?.line||0,quote:found?.quote||'',party:doc.party,
  ...(found&&source.addresses?.[found.line-1]?{cell:source.addresses[found.line-1]}:{}),
  currency:checkedCurrency(doc.text),unit:checkedUnit(doc.text),
  price:prices.length===1?prices[0]:'',quantity:qty.length===1&&!decimal?qty[0]:'',uncertain,
 };
}

export function cleanFacts(raw:unknown,agreement=false):OrderFacts|undefined{
 const f=raw as OrderFacts;
 if(!f||!safe(f.order,100)||!f.order.trim()||!labels.includes(f.label)||!safe(f.model,120)||typeof f.ownership!=='boolean'
  ||!Array.isArray(f.sources)||f.sources.length<2||f.sources.length>30)return;
 const sources:CaseEvidence[]=[];
 for(const row of f.sources){
  if(!row||!digest(row.version)||!safe(row.name,300)||!row.name.trim()||!safe(row.value,120)||!row.value.trim()||
   !safe(row.quote,280)||!Number.isSafeInteger(row.line)||row.line<0||row.line>20000||!safe(row.party,80)||
   !safe(row.currency,5)||!safe(row.unit,12)||!safe(row.price,40)||!safe(row.quantity,40)||typeof row.uncertain!=='boolean'||
   (row.fileId!==undefined&&(!Number.isSafeInteger(row.fileId)||row.fileId<1)))return;
  const {name,version,fileId,value,line,quote,party,currency,unit,price,quantity,uncertain}=row;
  if(line&&orderEvidence(quote,f.label,value).length!==1)return;
  if(!line&&(!uncertain||quote))return;
  if(row.cell!==undefined&&(!line||!safe(row.cell,12)||!/^[A-Z]{1,4}[1-9]\d{0,7}$/.test(row.cell)))return;
  sources.push({name,version,...(fileId?{fileId}:{}),value,line,quote,party,...(row.cell?{cell:row.cell}:{}),currency,unit,price,quantity,uncertain});
 }
 const result={order:f.order,label:f.label,model:f.model,ownership:f.ownership,sources};
 if(agreement){
  if(unique(sources.map(s=>s.value)).length!==1||sources.some(s=>!s.fileId)||
    new Set(sources.map(s=>s.fileId)).size!==sources.length||!decisionAdvice(result).canChoose)return;
 }else if(unique(sources.map(s=>s.value)).length<2)return;
 return result;
}
export function cleanOrderDecision(raw:unknown):OrderDecision|undefined{
 const c=raw as OrderDecision, facts=cleanFacts(c?.facts,c?.choice?.kind==='一致');
 if(!facts||!safe(c.owner,60)||!c.owner.trim()||!decisionDate(c.due)||!time(c.at)||!Array.isArray(c.history)||c.history.length>40)return;
 const history:OrderDecision['history']=[];
 for(const h of c.history){
  if(!h||!time(h.at)||!safe(h.summary,480)||!safe(h.reason,400)||!safe(h.owner,60)||!decisionDate(h.due))return;
  history.push({at:h.at,summary:h.summary,reason:h.reason,owner:h.owner,due:h.due});
 }
 const next:OrderDecision={facts,at:c.at,owner:c.owner,due:c.due,history};
 if(c.choice){
  const {kind,reason,owner,due,source,at}=c.choice;
  if(!['核实','采用','排除','一致'].includes(kind)||!safe(reason,400)||!reason.trim()||!time(at)||at<c.at||
    owner!==c.owner||due!==c.due)return;
  if(kind==='采用'&&(!Number.isInteger(source)||!facts.sources[source!]||!decisionAdvice(facts).canChoose))return;
  next.choice={kind,reason,owner,due,at,...(kind==='采用'?{source}:{})};
 }
 return next;
}
export function orderCaseKey(f:OrderFacts){
 return JSON.stringify([normalized(f.order),f.label,normalized(f.model),unique(f.sources.map(s=>normalized(s.party)).filter(Boolean)).sort()]);
}
export function evidenceKey(f:OrderFacts){
 return JSON.stringify([orderCaseKey(f),f.ownership,f.sources.map(s=>JSON.stringify([s.version,s.fileId,s.value,s.line,s.quote,s.party,s.unit,s.currency,s.quantity,s.price,s.uncertain])).sort()]);
}
export function caseStatus(c:OrderDecision){
 if(c.choice?.kind==='一致')return '已核对一致';
 return c.choice?.kind==='采用'?'已决定':c.choice?.kind==='排除'?'已排除':c.choice?'核实中':c.history.length?'待复查':'待决定';
}
export function needsDecision(c:OrderDecision){
 return !c.choice||c.choice.kind==='核实';
}
export function caseTitle(f:OrderFacts){
 return [f.order,f.model,f.label+(one(f.sources.map(s=>s.value))?'已一致':'不一致')].filter(Boolean).join(' · ');
}
export function sourceValue(f:OrderFacts,row:CaseEvidence){
 if(f.label==='数量')return row.value+row.unit;
 if(amountFields.includes(f.label))return [row.currency,row.value].filter(Boolean).join(' ');
 return row.value;
}
export function choiceSummary(c:OrderDecision){
 const a=c.choice;
 if(!a)return caseStatus(c);
 if(a.kind==='一致')return '已核对一致 · '+sourceValue(c.facts,c.facts.sources[0]);
 if(a.kind==='采用'){
  const row=c.facts.sources[a.source!];
  return '采用 '+sourceValue(c.facts,row)+' · '+row.name;
 }
 return a.kind==='核实'?'先核实':'无需处理';
}
function snapshot(c:OrderDecision){
 return {at:c.choice?.at||c.at,summary:(choiceSummary(c)+'（'+c.facts.sources.map(r=>sourceValue(c.facts,r)).join(' / ')+'）').slice(0,480),
  reason:c.choice?.reason||'',owner:c.owner,due:c.due};
}
export function startCase(facts:OrderFacts,owner:string,due:string,at:number,previous?:OrderDecision){
 if(previous){
  if(orderCaseKey(previous.facts)!==orderCaseKey(facts))throw Error('订单归属不一致，不能覆盖已有决策');
  if(evidenceKey(previous.facts)===evidenceKey(facts))return previous;
 }
 const decision=cleanOrderDecision({facts,owner:owner.trim(),due,at,history:previous?[snapshot(previous),...previous.history].slice(0,40):[]});
 if(!decision)throw Error('请检查来源、负责人和复查日期');
 return decision;
}
// This transition is only used after re-reading all linked originals twice.
// Equality concerns one field in the recorded sources, never the whole order.
export function reviseCase(previous:OrderDecision,facts:OrderFacts,at:number){
 if(orderCaseKey(facts)!==orderCaseKey(previous.facts)||previous.facts.sources.length!==facts.sources.length||
    facts.sources.some((s,i)=>!s.fileId||s.fileId!==previous.facts.sources[i].fileId)||!decisionAdvice(facts).canChoose)
  throw Error('归属、型号、单位或引文仍需核实，请回到单据核对');
 if(!one(facts.sources.map(s=>s.value)))return startCase(facts,previous.owner,previous.due,at,previous);
 const {owner,due}=previous;
 const next=cleanOrderDecision({facts,owner,due,at,history:[snapshot(previous),...previous.history].slice(0,40),
  choice:{kind:'一致',reason:'已复核这 '+facts.sources.length+' 份关联原件的'+facts.label+'，其他字段仍需分别核对。',owner,due,at}});
 if(!next)throw Error('未能核对一致，请返回原件逐项确认');
 return next;
}
export function recordChoice(c:OrderDecision,choice:OrderChoice){
 if(choice.kind==='一致'||c.choice?.kind==='一致')throw Error('请从原件复查入口核对最新证据');
 const next=cleanOrderDecision({...c,choice,owner:choice.owner,due:choice.due,
  history:c.choice?[snapshot(c),...c.history].slice(0,40):c.history});
 if(!next)throw Error('请核对依据、负责人、日期和决定理由');
 return next;
}

export interface DecisionAdvice {
 title:string; explanation:string; action:string; team:string; canChoose:boolean; caution:string;
}
export function decisionAdvice(f:OrderFacts):DecisionAdvice{
 const {sources,label,model}=f;
 const currency=one(sources.map(r=>r.currency)),unit=one(sources.map(r=>r.unit));
 const parties=unique(sources.map(r=>normalized(r.party)).filter(Boolean));
 const incomplete=sources.some(r=>r.uncertain||!r.line);
 const base={title:label+'不一致',explanation:'',action:'核对当前有效版本，保留书面回复',team:'业务',canChoose:!incomplete,caution:incomplete?'来源不完整或有多处匹配，请先核实原件':''};
 const halt=(caution:string,action:string,team='业务'):DecisionAdvice=>({...base,caution,action,team,canChoose:false});
 if(label==='客户'||f.ownership||parties.length>1)return halt('同号订单可能归属不同客户或公司','先对照签约主体和客户订单号，再分别分单');
 if(label==='币种')return halt('不同币种不直接相减','请财务核对合同结算币种和收款账户','财务');
 if(incomplete)return halt(base.caution,'请补齐原件或对照标注位置，确认后再处理');
 if(!parties.length||sources.some(s=>!s.party))return halt('缺少客户名称，暂不合并估算','核对签约主体和客户订单号，确认属于同一笔订单');
 if(label==='交期'){
  const dates=sources.map(r=>date(r.value)).sort();
  if(!dates[0])return halt('存在无效日期','向客户确认具体年月日','跟单');
  const first=dates[0],last=dates[dates.length-1];
  return {...base,title:'交期相差 '+daysBetween(first,last)+' 天',explanation:first+' 至 '+last,team:'跟单',
   action:'按较早日期 '+first+' 倒排备货，向客户确认承诺日再排车'};
 }
 if(['数量','单价'].includes(label)&&!model)return halt('未能匹配产品型号','先核对规格及行项目，避免把多款商品当成同一款','跟单');
 if(['数量','单价'].includes(label)&&unique(sources.map(r=>r.unit).filter(Boolean)).length>1)
  return halt('计量单位不同，不能直接相减','向跟单确认装箱数和计量单位，再核对明细','跟单');
 if(label==='单价'&&!unit)return halt('缺少统一计价单位，暂不比较单价','请先确认每件、每箱或每套的口径','跟单');
 if(label==='数量'){
  const nums=sources.map(r=>Number(r.value));
  if(!nums.every(n=>Number.isSafeInteger(n)&&n>0&&n<=10000000))return halt('数量格式异常','核实计量单位和原始数量','跟单');
  const min=Math.min(...nums),max=Math.max(...nums),gap=max-min;
  const extra=(value:string)=>({...base,title:'数量相差 '+gap+unit,team:'跟单',
   explanation:min+unit+' 与 '+max+unit+' 相比，'+value,action:'请业务确认客户最终数量，确认前先暂缓差额部分发货'});
  if(!unit)return {...extra('尚未核实计量单位'),caution:'缺少统一单位，不估货值',canChoose:false};
  if(!currency)return extra('币种不同或缺失，不估货值');
  try{
   const prices=sources.map(s=>cents(s.price));
   const amount=gap*prices[0];
   if(new Set(prices).size===1&&Number.isSafeInteger(amount)&&amount<=99999999999999)
    return extra('差额货值 '+currency+' '+money(amount)+'（'+gap+' × '+money(prices[0])+'）');
  }catch{/* Only compute with a common verified price. */}
  return extra('单价缺失或不同，不估货值');
 }
 if(!currency)return halt('币种不同或未明确，无法计算差额','先核实合同和结算币种，不自动换算','财务');
 try{
  const values=sources.map(s=>cents(s.value,true));
  const low=Math.min(...values),high=Math.max(...values),delta=high-low;
  let explanation=money(low)+' 至 '+money(high);
  if(label==='单价'){
   const quantities=sources.map(s=>Number(s.quantity));
   const total=quantities[0]*delta;
   if(unit&&quantities[0]>0&&quantities.every(q=>Number.isSafeInteger(q)&&q===quantities[0])&&Number.isSafeInteger(total)&&total<=99999999999999)
    explanation+='，按 '+quantities[0]+unit+' 计算，货值相差 '+currency+' '+money(total);
   else explanation+='，数量或单位未经统一，不估总货值';
  }
  const action:Record<string,string>={
   '单价':'请业务核实最终报价、税费与折扣，再确认开单价',
   '约定首付':'核对约定比例和付款条件，实际到账以银行回单为准',
   '运费':'核对承运报价、到付或预付条款，确认谁承担运费',
   '合计':'请财务逐项对照货款、运费、税费和折扣，确认后再开票',
  };
  return {...base,title:label+'相差 '+currency+' '+money(delta),explanation,team:label==='单价'?'业务':'财务',action:action[label]||base.action};
 }catch{return halt('金额格式无法可靠识别','请财务核对金额小数位及千位分隔符','财务')}
}
export function caseQuestion(f:OrderFacts){
 const choices=unique(f.sources.map(s=>sourceValue(f,s))).join('、');
 return '请确认订单 '+f.order+(f.model?'（'+f.model+'）':'')+' 的最终'+f.label+'。'+
  (f.ownership||f.label==='客户'||unique(f.sources.map(s=>s.party).filter(Boolean)).length>1?'请先核对签约主体和客户订单号。':
   '目前资料分别显示 '+choices+'，请回复应采用的版本和对应凭据。');
}
