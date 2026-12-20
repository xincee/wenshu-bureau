import React,{useEffect,useState} from 'react';
import {api} from './api';
import {deadlineText,shipmentCheck,type CheckResult} from '../core/shipping-simulation';
import {money} from '../core/trade-types';
import {evidenceKey,type OrderFacts} from '../core/order-decision';

// Available only in the unified workspace with the multi-line sales ledger.
export const OrderLink=React.createContext<((id:string)=>void)|undefined>(undefined);

export function ShippingTrial({facts,selected}:{facts:OrderFacts;selected?:string}){
 const open=React.useContext(OrderLink);
 const enabled=['数量','单价'].includes(facts.label);
 const key=enabled?evidenceKey(facts):'';
 const [snapshot,setSnapshot]=useState<{key:string;result:CheckResult}>();
 const [revision,refresh]=useState(0);
 useEffect(()=>{
  if(!enabled)return;
  let seq=0;
  const read=()=>{
   const now=++seq;
   api.tradeList().then(orders=>{
    if(now===seq)setSnapshot({key,result:shipmentCheck(facts,orders)});
   }).catch(()=>{if(now===seq)setSnapshot({key,result:{reason:'读取台账失败，请刷新重试'}})});
  };
  read();
  window.addEventListener('sales-update',read);
  window.addEventListener('focus',read);
  return ()=>{seq++;window.removeEventListener('sales-update',read);window.removeEventListener('focus',read)};
 },[key,revision]);
 if(!enabled)return null;
 const result=snapshot?.key===key?snapshot.result:undefined;
 const check=result?.check;
 if(!check)return <small className="od-unmatched" data-testid="shipment-notice">
  {result?.reason||'正在核对台账…'}
  {result?.reason?.includes('失败')&&<button className="btn btn-sm" onClick={()=>refresh(r=>r+1)}>重试</button>}
 </small>;
 const {info,ordered,shipped,company,unit,currency,price,paid,scenarios,note}=check;
 const isPrice=check.label==='单价';
 const amount=(n:number)=>currency+' '+money(n);
 return <section className="od-trial" data-testid="shipment-trial" aria-label="发货前核对">
  <header><strong>发货前核对</strong><small>{company} · 只读试算</small>
   {open&&<button type="button" className="btn btn-sm" data-testid="open-trial-order" onClick={()=>open(check.id)}>查看对应订单</button>}
   <button type="button" className="btn btn-sm" onClick={()=>{refresh(r=>r+1);window.dispatchEvent(new Event('fulfillment-update'))}} aria-label="刷新试算">刷新</button>
  </header>
  <div className="od-facts">
   <div><small>台账 {ordered}{unit}</small><b>已发 {shipped}{unit}</b></div>
   <div><small>{info.deadline||'发货日期'}</small><b className={info.days===undefined||info.days<=0?'od-warning':''}>{deadlineText(info)}</b></div>
   <div><small>{info.confirmed!==undefined?'已登记首付 '+money(info.confirmed)+' / '+money(info.expected!):'首付记录'}</small>
    <b className={info.attention?'od-warning':''}>{info.funds}</b></div>
  </div>
  {info.shortfall!==undefined&&info.shortfall>0&&!!info.uncategorized&&
   <small className="od-warning">另有 {amount(info.uncategorized)} 未分类，确认款项用途后再跟进。</small>}
  <div className="od-scenarios">
   {scenarios.map(s=><div key={s.value} data-testid="shipping-scenario" data-adopted={selected===s.value||undefined}>
    {selected===s.value&&<small>当前已确认的方案</small>}
    <div><strong>{isPrice?'单价 '+amount(s.unitPrice!):'按 '+s.value+unit}</strong>
     <b>{s.remaining<0?'超发 '+(-s.remaining)+unit:s.remaining?'还需发 '+s.remaining+unit:'已发齐'}</b></div>
    {s.total!==undefined&&<small>整单 {amount(s.total)}　{s.balance!<0?'已收超出 ':'未收 '}{money(Math.abs(s.balance!))}</small>}
    {s.warning&&<span className="od-warning">{s.warning}</span>}
   </div>)}
  </div>
  {note&&<small className="od-warning">{note}</small>}
  <details><summary>查看计算依据</summary>
   <small>本行原数量 {ordered}{unit}，台账单价 {amount(price)}。整单原额 {amount(check.originalTotal)}，已登记回款 {amount(paid)}。仅替换本行{check.label}，其他产品、运费和回款保持不变。已作废的流水和发货记录不计入。</small>
   <small>首付只计算标记为“首付款”的有效流水。试算不变更台账，也不代表批准出货。</small>
  </details>
 </section>;
}
