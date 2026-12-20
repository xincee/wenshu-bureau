import React from 'react';
import {money,type TradeView} from '../core/trade-types';
import {useLocale} from './i18n';
export function PurchaseOverview({orders,open}:{orders:TradeView[];open:(id:string)=>void}) {
  const { bi } = useLocale();
  const suppliers=new Map<string,TradeView[]>();
  for(const o of orders){
    const key=JSON.stringify([o.company,o.party,o.currency]);
    suppliers.set(key,[...(suppliers.get(key)||[]),o]);
  }
  return <div className="supplier-grid">{[...suppliers].map(([key,items])=>{
    const total=items.reduce((n,o)=>n+o.total,0),paid=items.reduce((n,o)=>n+o.paid,0),pending=items.reduce((n,o)=>n+o.pending,0);
    const base=items[0];
    return <article key={key} className="supplier-card"><small>{base.company}</small><h4>{base.party}</h4>
      <div className="supplier-money"><span>{bi('未付款', 'Unpaid')}</span><strong>{base.currency} {money(total-paid)}</strong></div>
      <progress aria-label={bi('已付占合同总额比例', 'Paid share of contract total')} max={total||1} value={paid}/><div className="card-dates"><span>{bi('已付', 'Paid')} {money(paid)}</span><span>{bi('待付及审批', 'Pending / Approval')} {money(pending)}</span></div>
      <div className="supplier-contracts">{items.map(o=><button key={o.id} aria-label={o.number} onClick={()=>open(o.id)}><strong>{o.number}</strong><span>{o.requests.some(r=>r.status==='审批中')?bi('审批中', 'In Approval'):o.balance===0?bi('已结清', 'Settled'):bi('查看合同', 'View Contract')}　›</span></button>)}</div>
    </article>;
  })}</div>;
}
