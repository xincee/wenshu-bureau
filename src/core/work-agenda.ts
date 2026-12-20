import {daysBetween,ymd} from './calendar';
import {decisionDate} from './decision';
import {dispatchInfo,type LedgerSale} from './shipping-simulation';
import {followState,money,type FollowUp} from './trade-types';
import type {DecisionEntry} from './decision-agenda';

export type AgendaSale=LedgerSale&{delivery?:string;due?:string;balance:number};
export type Activity={
 key:string;title:string;why:string;state:string;due:string;owner:string;
 kind:'order'|'comparison'|'sale'|'follow';priority:number;action:string;
 card?:DecisionEntry;saleId?:string;follow?:FollowUp;
};
export function followKey(r:FollowUp){return r.orderId||JSON.stringify([r.customer,r.owner,r.contact])}
export function latestFollowUps(rows:readonly FollowUp[]){
 const seen=new Set<string>();
 return rows.filter(r=>{
  const key=followKey(r);
  if(seen.has(key))return false;
  seen.add(key);
  return true;
 });
}
export function followCurrent(rows:readonly FollowUp[],previous:FollowUp){
 return rows.find(r=>followKey(r)===followKey(previous))?.id===previous.id;
}
export function deadlineLabel(due:string,today=ymd()){
 if(!decisionDate(due))return '未设日期';
 const days=daysBetween(today,due);
 return days<0?'逾期 '+(-days)+' 天':days===0?'今天':days===1?'明天':days<=3?days+' 天后':due;
}

// One visible next step per sales order, even if shipment and payment both fall
// due. Promises to customers stay separate because they have their own outcome.
export function workAgenda(decisions:readonly DecisionEntry[],sales:readonly AgendaSale[],logs:readonly FollowUp[],today=ymd()):Activity[]{
 const queue:Activity[]=[];
 const priority=(due:string)=>due<today?1:due===today?2:3;
 for(const card of decisions){
  const {id,projectId,title,why,due,state,kind,owner}=card;
  if(['已决定','已达标','已跟进'].includes(state))continue;
  if(due>today&&!['待复查','未达标'].includes(state))continue;
  queue.push({key:'decision-'+projectId+'-'+id,kind,title,why,due,owner,state,card,priority:state==='待复查'?0:priority(due),
   action:state==='待复查'?'核对变化':state==='待复盘'?'复盘':state==='未达标'?'处理后续':'处理'});
 }
 const byId=new Map(sales.map(o=>[o.id,o]));
 for(const row of latestFollowUps(logs)){
  if(!decisionDate(row.next)||row.next>today||followState(row,today)==='已结束')continue;
  const order=byId.get(row.orderId);
  const title=[row.customer,order?.number].filter(Boolean).join(' · ');
  queue.push({key:'customer-'+row.id,kind:'follow',title,owner:row.owner,why:row.action,due:row.next,state:'客户跟进',
   follow:row,action:'记结果',priority:priority(row.next)});
 }
 for(const o of sales){
  if(o.kind!=='销售'||o.delivery==='已取消'||!Array.isArray(o.lines)||!o.lines.some(l=>!l.cancelled))continue;
  const pending=o.lines.filter(l=>!l.cancelled&&l.shipped<Number(l.quantity));
  const info=dispatchInfo(o,today);
  const shipping=pending.length>0&&info.days!==undefined&&info.days<=3;
  const collection=!!decisionDate(o.due)&&o.due!<=today&&o.balance>0;
  if(!shipping&&!collection)continue;
  const due=[shipping?info.deadline:'',collection?o.due!:''].filter(Boolean).sort()[0];
  const reasons:string[]=[];
  if(shipping){
   const line=pending[0];
   const count=Number(line.quantity)-line.shipped;
   reasons.push((collection?'交期 '+info.deadline+'　':'')+line.model+' 待发 '+count+(line.unit||'（单位待补）')+(pending.length>1?' 等 '+pending.length+' 款':''));
   if(info.attention)reasons.push(info.funds);
  }
  if(collection)reasons.push((shipping?'回款 '+o.due+'　':'')+'整单未收 '+o.currency+' '+money(o.balance));
  const state=shipping&&collection?'交付与回款':shipping?info.attention?'发货前核款':'待发货':'回款到期';
  queue.push({key:'sale-'+o.id,kind:'sale',title:o.number+' · '+o.party,owner:o.owner,why:reasons.join(' · '),
   due,state,saleId:o.id,action:'查看订单',priority:priority(due)});
 }
 return queue.sort((a,b)=>a.priority-b.priority||a.due.localeCompare(b.due)||
  (Number(!!b.card)-Number(!!a.card))||a.key.localeCompare(b.key));
}
