import {daysBetween,ymd} from './calendar';
import {decisionDate} from './decision';
import {decisionAdvice,type OrderFacts,type OrderDecision} from './order-decision';
import {cents,money} from './trade-types';

// Read-only view of the multi-line ledger. Monetary totals and posted transfers are
// in cents. Agreement amounts and unit prices are decimal strings. Never infer a
// receipt from a file, an expected amount, a cancellation, or a payment request.
type Line={
 model:string; quantity:string; price:string; unit:string; shipped:number; cancelled?:string;
};
type Posted={cents:number; paymentKind?:string; voidReason?:string};
export type LedgerSale={
 id:string; kind:string; number:string; party:string; company:string; currency:string;
 owner:string; lines:Line[]; sale?:{shipBy?:string; deposit?:string};
 total:number; paid:number; transfers:Posted[];
};
export type DispatchInfo={
 deadline:string; days?:number; expected?:number; confirmed?:number; shortfall?:number;
 uncategorized?:number; funds:string; attention:boolean;
};
export type Trial={
 value:string; remaining:number; change:number; unitPrice?:number; total?:number; balance?:number;
 warning:string;
};
export type ShipmentCheck={
 id:string; company:string; unit:string; currency:string; ordered:number; shipped:number;
 price:number; originalTotal:number; paid:number; info:DispatchInfo; scenarios:Trial[];
 note:string; label:string;
};
export type CheckResult={check?:ShipmentCheck;reason?:string};

const normalize=(s:unknown)=>typeof s==='string'?s.normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase():'';
const valid=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=99999999999999;
const qty=(s:string)=>/^\d+$/.test(s)&&Number(s)>0&&Number(s)<=10000000;
const payment=(v:string)=>['其他','尾款','首付款'].includes(v);
export function dispatchInfo(o:LedgerSale,today=ymd()):DispatchInfo{
 const deadline=decisionDate(o.sale?.shipBy)||'';
 const days=deadline&&decisionDate(today)?daysBetween(today,deadline):undefined;
 const base={deadline,days,attention:true};
 let expected:number;
 try{expected=cents(o.sale?.deposit||'',true)}catch{return {...base,funds:'缺少有效首付约定'}}
 if(!expected)return {...base,expected,attention:false,funds:'台账未约定首付'};
 if(!Array.isArray(o.transfers))return {...base,expected,funds:'首付流水待核实'};
 const posted=o.transfers.filter(t=>t&&!t.voidReason);
 const amount=posted.reduce((s,t)=>s+t.cents,0);
 if(!valid(o.paid)||posted.some(t=>!valid(t.cents))||amount!==o.paid||!valid(o.total)||amount>o.total||expected>o.total)
  return {...base,expected,funds:'流水与台账不一致，先核款'};
 const confirmed=posted.reduce((s,t)=>s+(t.paymentKind==='首付款'?t.cents:0),0);
 const uncategorized=posted.reduce((s,t)=>s+(!payment(t.paymentKind||'')?t.cents:0),0);
 const shortfall=Math.max(0,expected-confirmed);
 const currency=normalize(o.currency);
 if(!/^[A-Z]{3}$/.test(currency))return {...base,expected,funds:'缺少结算币种，先核款'};
 const funds=shortfall?
  (uncategorized?'有未分类回款，先核款':'首付差 '+currency+' '+money(shortfall)):
  confirmed>expected?'首付超出约定，先核款':'首付已登记齐';
 return {...base,expected,confirmed,shortfall,uncategorized,funds,attention:shortfall>0||confirmed>expected};
}

export function shipmentCheck(f:OrderFacts,orders:readonly unknown[],today=ymd()):CheckResult{
 if(!['数量','单价'].includes(f.label))return {};
 if(f.ownership||!f.order||!f.model||!decisionAdvice(f).canChoose)
  return {reason:'请先核对原件、订单归属和产品明细'};
 const matching=orders.filter((o):o is LedgerSale=>{
  const row=o as Partial<LedgerSale>;
  return row?.kind==='销售'&&normalize(row.number)===normalize(f.order);
 });
 if(!matching.length)return {reason:'未匹配销售订单，已发数量和首付情况未知'};
 if(matching.length!==1)return {reason:'多家公司使用同一单号，请先确认归属'};
 const o=matching[0];
 if(!normalize(o.party)||!normalize(o.company)||f.sources.some(s=>normalize(s.party)!==normalize(o.party)))
  return {reason:'客户或公司待核对，暂不试算'};
 const lines=Array.isArray(o.lines)?o.lines.filter(l=>normalize(l?.model)===normalize(f.model)):[];
 if(lines.length!==1)return {reason:lines.length?'同一型号有多行，请先核对规格':'未找到该型号的订单明细'};
 const l=lines[0];
 if(l.cancelled)return {reason:'该行已取消，请核对最新订单'};
 if(!qty(l.quantity)||!Number.isSafeInteger(l.shipped)||l.shipped<0||l.shipped>Number(l.quantity))
  return {reason:'台账数量或已发数量异常，请核对发货记录'};
 const unit=normalize(l.unit);
 if(!unit||f.sources.some(s=>normalize(s.unit)!==unit))return {reason:'请先补齐并统一台账与原件的计量单位'};
 const ordered=Number(l.quantity),shipped=l.shipped;
 const currency=normalize(o.currency);
 const isPrice=f.label==='单价';
 const sameCurrency=/^[A-Z]{3}$/.test(currency)&&f.sources.every(s=>s.currency===currency);
 if(isPrice&&!sameCurrency)return {reason:'单价与台账币种待核对，暂不试算'};
 let price:number;
 try{price=cents(l.price,true)}catch{return {reason:'台账单价待核对'};}
 const values=Array.from(new Set(f.sources.map(s=>s.value)));
 let note='';
 const aligned=f.sources.every(s=>{
  try{return isPrice?qty(s.quantity)&&Number(s.quantity)===ordered:cents(s.price,true)===price}catch{return false}
 });
 if(!sameCurrency)note='币种不同或缺失，仅比较数量';
 else if(!aligned)note=isPrice?'数量不同或缺失，仅按台账数量试算':'单价不同或缺失，仅按台账单价试算';
 const baseValid=valid(o.total)&&valid(o.paid)&&o.total>=o.paid&&valid(price*ordered)&&o.total>=price*ordered;
 if(!baseValid)note='台账金额异常，先核对金额和流水';
 const info=dispatchInfo(o,today);
 const scenarios:Trial[]=[];
 for(const value of values){
  if(!isPrice&&!qty(value))return {reason:'数量超出试算范围，请核对原件'};
  const count=isPrice?ordered:Number(value);
  const remaining=count-shipped;
  const trial:Trial={value,remaining,change:count-ordered,warning:''};
  if(isPrice){
   try{trial.unitPrice=cents(value,true)}catch{return {reason:'请先核对原件单价'}}
  }
  const warnings:string[]=[];
  if(remaining<0)warnings.push('已超出 '+(-remaining)+unit+'，先核对发货记录');
  if(sameCurrency&&baseValid){
   try{
    const product=count*(trial.unitPrice??price);
    const total=o.total-price*ordered+product;
    if(!valid(product)||!valid(total))throw Error();
    trial.total=total;
    trial.balance=total-o.paid;
    if(total<o.paid)warnings.push('已收高于试算总额，请财务核对');
    if(info.expected!==undefined&&info.expected>total)warnings.push('约定首付高于试算总额');
   }catch{warnings.push('金额超出范围，请核对单价和数量')}
  }
  trial.warning=warnings.join(' · ');
  scenarios.push(trial);
 }
 scenarios.sort((a,b)=>Number(a.value.replaceAll(',',''))-Number(b.value.replaceAll(',','')));
 return {check:{id:o.id,company:o.company,unit,currency,ordered,shipped,price,originalTotal:o.total,
  paid:o.paid,info,scenarios,note,label:f.label}};
}

export function activeChoice(value:OrderDecision){
 const choice=value.choice;
 if(choice?.kind==='采用')return value.facts.sources[choice.source!]?.value;
 if(choice?.kind==='一致')return value.facts.sources[0]?.value;
}

// Re-evaluate against current net postings. No durable task is created for a
// transient mismatch. Voiding an incorrect shipment/receipt clears its alert.
export function fulfillmentAlert(value:OrderDecision,orders:readonly unknown[],today=ymd()){
 const selected=activeChoice(value);
 if(!selected||!['数量','单价'].includes(value.facts.label))return '';
 const {check}=shipmentCheck(value.facts,orders,today);
 const trial=check?.scenarios.find(s=>s.value===selected);
 if(!check||!trial)return '';
 const notes:string[]=[];
 if(trial.remaining<0)notes.push('已发比所选数量多 '+(-trial.remaining)+check.unit);
 if(trial.balance!==undefined&&trial.balance<0)notes.push('已收比试算总额多 '+check.currency+' '+money(-trial.balance));
 return notes.join(' · ');
}

export function fulfillmentReader(load:()=>readonly unknown[],today=ymd()){
 let index:Map<string,unknown[]>|undefined;
 return (value:OrderDecision)=>{
  if(!activeChoice(value)||!['数量','单价'].includes(value.facts.label))return '';
  if(!index){
   index=new Map();
   for(const row of load()){
    const order=row as Partial<LedgerSale>|null;
    if(!order?.number||order.kind!=='销售'||!Array.isArray(order.lines))continue;
    const key=normalize(order.number);
    if(!index.has(key))index.set(key,[]);
    index.get(key)!.push(order);
   }
  }
  return fulfillmentAlert(value,index.get(normalize(value.facts.order))||[],today);
 };
}

export function deadlineText(info:DispatchInfo){
 if(info.days===undefined)return '交期未填或无效';
 return info.days<0?'交期已过 '+(-info.days)+' 天':info.days===0?'今天到交期':'距交期 '+info.days+' 天';
}
