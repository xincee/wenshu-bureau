import React,{useState} from 'react';
import {ymd} from '../core/calendar';
import {saleLines,money,type TradeView} from '../core/trade-types';
import {useLocale} from './i18n';
const lanes=[
  {title:'待确认',titleEn:'Pending Confirmation',status:'待确认',tone:'sand'},
  {title:'生产跟进',titleEn:'In Production',status:'已排产',tone:'blue'},
  {title:'待发货',titleEn:'Ready to Ship',status:'待发货',tone:'sage'},
  {title:'已出货',titleEn:'Shipped',status:'已出货',tone:'lilac'},
] as const;
const laneFor=(status:string)=>['已出货','已完成'].includes(status)?3:status==='待发货'?2:['已确认','已排产','生产中'].includes(status)?1:0;
export type FollowFilter='全部订单'|'发货跟进'|'待回款'|'逾期回款';
export function fitsFollow(o:TradeView,f:FollowFilter){
  if(f==='待回款')return o.balance>0;
  if(f==='逾期回款')return o.balance>0&&!!o.due&&o.due<ymd();
  if(f==='发货跟进'){const until=new Date();until.setDate(until.getDate()+7);return laneFor(o.delivery)<3&&!!o.sale?.shipBy&&o.sale.shipBy<=ymd(until);}
  return true;
}
type Props={orders:TradeView[];selected:string;open:(id:string)=>void;advance:(order:TradeView,status:string)=>Promise<void>};
export function SalesBoard({orders,selected,open,advance}:Props){
  const { bi } = useLocale();
  const [drag,setDrag]=useState(''),[over,setOver]=useState(-1),[moving,setMoving]=useState(false);
  const stageLabel=(s:string)=>{
    switch(s){
      case '待确认': return bi('待确认', 'Pending');
      case '已确认': return bi('已确认', 'Confirmed');
      case '已排产': return bi('已排产', 'Scheduled');
      case '生产中': return bi('生产中', 'In Production');
      case '待发货': return bi('待发货', 'Ready to Ship');
      case '已出货': return bi('已出货', 'Shipped');
      case '已完成': return bi('已完成', 'Completed');
      default: return s;
    }
  };
  async function move(o:TradeView,next:number){
    if(next===laneFor(o.delivery)||moving)return;
    setMoving(true);try{await advance(o,lanes[next].status);}finally{setMoving(false);setDrag('');setOver(-1);}
  }
  return <div className="sales-board" aria-label={bi('销售跟单看板', 'Sales Tracking Board')}>{lanes.map((lane,index)=>{
    const cards=orders.filter(o=>laneFor(o.delivery)===index).sort((a,b)=>(a.sale?.shipBy||'9999').localeCompare(b.sale?.shipBy||'9999')||b.date.localeCompare(a.date));
    return <section key={lane.status} className={'sales-lane '+lane.tone+(over===index?' drop-target':'')}
      onDragOver={e=>{if(!drag)return;e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='move';setOver(index);}}
      onDrop={e=>{if(!drag)return;e.preventDefault();e.stopPropagation();const o=orders.find(x=>x.id===drag);if(o)void move(o,index);setOver(-1);}}>
      <header><span className="lane-dot"/><h4>{bi(lane.title, lane.titleEn)}</h4><span className="lane-count">{cards.length}</span></header>
      {cards.map(o=><article key={o.id} draggable={!moving} className={'sales-card'+(o.id===selected?' selected':'')+(o.id===drag?' dragging':'')}
        onDragStart={e=>{e.dataTransfer.setData('application/x-bureau-sale',o.id);e.dataTransfer.effectAllowed='move';setDrag(o.id);}}
        onDragEnd={()=>{setDrag('');setOver(-1);}}>
        <div className="card-meta"><button aria-label={o.number} title={bi('查看订单', 'View Order')} onClick={()=>open(o.id)}>{o.number}</button><span>{o.sale?.process}</span></div>
        <button className="card-party" onClick={()=>open(o.id)}>{o.party}</button>
        {(o.products||o.sale?.model)&&<p className="card-product">{o.products} {o.sale&&saleLines(o.sale).map(line=>line.model+' × '+line.quantity+line.unit).join(' / ')}</p>}
        <div className="card-value"><small>{o.currency}</small> {money(o.total)}</div>
        <div className="card-dates"><span>{laneFor(o.delivery)<3?bi('预计发货', 'Est. Ship Date'):bi('回款到期', 'Payment Due')}</span><b>{(laneFor(o.delivery)<3?o.sale?.shipBy:o.due)||bi('待填写', 'TBD')}</b></div>
        {o.balance>0&&o.due&&o.due<ymd()&&<small className="card-overdue">{bi('回款逾期', 'Overdue')}　{money(o.balance)}</small>}
        <footer><span>{o.owner||bi('未分配', 'Unassigned')}</span><label><select aria-label={bi(o.number+'进度', `${o.number} status`)} title={bi('更改订单进度', 'Change order stage')} disabled={moving} value={o.delivery} onChange={async e=>{setMoving(true);try{await advance(o,e.target.value);}finally{setMoving(false);}}}>
          {[...new Set([o.delivery,'待确认','已确认','已排产','生产中','待发货','已出货','已完成'])].map(s=><option key={s} value={s}>{stageLabel(s)}</option>)}</select></label></footer>
      </article>)}
      {!cards.length&&<p className="lane-empty">{drag?bi('拖到这里', 'Drop here'):bi('暂无订单', 'No orders')}</p>}
    </section>;
  })}</div>;
}
