import React,{useEffect,useState} from 'react';
import {api} from './api';
import {useLocale} from './i18n';
import {paymentRoles,type Company} from '../core/company-form';
import {ymd} from '../core/calendar';
import {money,saleAmounts,saleStages,type TradeKind,type TradeView} from '../core/trade-types';
import {PurchaseOverview} from './PurchaseOverview';
import {SalesBoard,fitsFollow,type FollowFilter} from './SalesBoard';
import {TradeEditor} from './TradeEditor';
import {TradeDetail} from './TradeDetail';
export function TradeDesk({kind,ai,onOpen,initialId=''}:{initialId?:string;kind:TradeKind;ai:boolean;onOpen:(key:string)=>void}) {
  const { bi } = useLocale();
  const sales=kind==='销售';
  const [orders,setOrders]=useState<TradeView[]>([]),[companies,setCompanies]=useState<Company[]>([]),[cases,setCases]=useState<{id:number;name:string}[]>([]);
  const [q,search]=useState(''),[month,setMonth]=useState(''),[owner,setOwner]=useState(''),[stage,setStage]=useState(''),[scope,setScope]=useState(''),[org,setOrg]=useState(''),[role,setRole]=useState('');
  const [board,setBoard]=useState(()=>localStorage.getItem('trade:sales-view')!=='table'),[follow,setFollow]=useState<FollowFilter>('全部订单'),[filters,setFilters]=useState(false);
  const [supplierView,setSupplierView]=useState(()=>localStorage.getItem('trade:purchase-view')!=='table');
  const [edit,setEdit]=useState<string|null>(null),[selected,setSelected]=useState(initialId),[message,msg]=useState('');
  const followLabel=(f:FollowFilter)=>{
    switch(f){
      case '全部订单': return bi('全部订单', 'All Orders');
      case '发货跟进': return bi('发货跟进', 'Shipment Follow-up');
      case '待回款': return bi('待回款', 'Awaiting Payment');
      case '逾期回款': return bi('逾期回款', 'Overdue');
    }
  };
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
  const roleLabel=(r:string)=>{
    switch(r){
      case '总经理': return bi('总经理', 'General Manager');
      case '副总经理': return bi('副总经理', 'Deputy GM');
      case '财务负责人': return bi('财务负责人', 'Finance Lead');
      case '会计': return bi('会计', 'Accountant');
      case '部门负责人': return bi('部门负责人', 'Dept. Manager');
      case '经办人': return bi('经办人', 'Handler');
      default: return r;
    }
  };
  const scopeLabel=(s:string)=>{
    switch(s){
      case '未结清': return bi('未结清', 'Unsettled');
      case '已逾期': return bi('已逾期', 'Overdue');
      case '已结清': return bi('已结清', 'Settled');
      case '审批中': return bi('审批中', 'In Approval');
      case '待付款': return bi('待付款', 'Pending Payment');
      case '已退回': return bi('已退回', 'Returned');
      default: return s;
    }
  };
  const refresh=async()=>{const [list,cs,ps]=await Promise.all([api.tradeList(),api.formCompanies(),api.tradeCases()]);setOrders(list.filter(x=>x.kind===kind));setCompanies(cs);setCases(ps);};
  useEffect(()=>{void refresh().catch(e=>msg(String(e)));},[kind]);
  const base=orders.filter(o=> (!org||o.company===org)&&(!owner||o.owner===owner)&&(!month||o.date.startsWith(month))&&(!stage||o.delivery===stage)
    &&(!role||o.requests.some(r=>r.status==='审批中'&&r.required.some(p=>p===role)&&!r.signed.some(p=>p===role)))
    &&(!scope||(scope==='未结清'?o.balance>0:scope==='已逾期'?o.balance>0&&o.due&&o.due<ymd():scope==='已结清'?o.balance===0:o.requests.some(r=>r.status===scope)))
    &&[o.number,o.sale?.platform,o.sale?.renderNo,o.products,o.party,o.note].join(' ').toLowerCase().includes(q.trim().toLowerCase()));
  const visible=base.filter(o=>!sales||fitsFollow(o,follow));
  const openOrder=(id:string)=>{setEdit(null);setSelected(id);requestAnimationFrame(()=>document.querySelector('.trade-detail')?.scrollIntoView({block:'nearest'}));};
  const groups=new Map<string,{total:number;paid:number;balance:number;goods:number;qty:number}>();
  for(const o of visible){const g=groups.get(o.currency)||{total:0,paid:0,balance:0,goods:0,qty:0};g.total+=o.total;g.paid+=o.paid;g.balance+=o.balance;if(o.sale){g.qty+=Number(o.sale.quantity);g.goods+=saleAmounts(o.sale).goods;}groups.set(o.currency,g);}
  const result=orders.find(x=>x.id===selected);
  useEffect(()=>{if(initialId&&result?.id===initialId)document.querySelector('.trade-detail')?.scrollIntoView({block:'nearest'});},[initialId,result?.id]);
  const headers=sales?[
    bi('订单号','Order No.'),bi('阿里编码 / 渠道','Alibaba ID / Channel'),bi('状态','Status'),bi('确认日期','Confirmed'),
    bi('渲染图编号','Render No.'),bi('预计发货日期','Est. Ship Date'),bi('下单日期','Order Date'),bi('业务员','Salesperson'),
    bi('数量','Qty'),bi('单价','Unit Price'),bi('货款总额','Goods Total'),bi('订单总额','Order Total'),
    bi('运费','Freight'),bi('约定预付款','Deposit'),bi('约定尾款','Balance Due'),bi('实际已收','Received'),
    bi('未收款','Unpaid'),bi('币种','Currency'),bi('客户','Customer'),bi('公司','Company'),
    bi('产品型号','Product / Model'),bi('工艺','Process'),bi('回款到期日','Payment Due'),
  ]:[
    bi('合同号','Contract No.'),bi('供应商','Supplier'),bi('公司','Company'),bi('币种','Currency'),
    bi('合同额','Contract Total'),bi('实际已付','Paid'),bi('审批及待付','In Approval / Pending'),
    bi('可申请余额','Available'),bi('经办人','Handler'),bi('到期日','Due Date'),
  ];
  return <section className={'trade-desk'+(sales?' sales-desk':'')}><div className="trade-bar"><h3>{sales?bi('销售台账','Sales Ledger'):bi('供应商付款台账','Supplier Payment Ledger')}</h3><div><button onClick={()=>void api.tradeExport(kind,visible.map(o=>o.id)).then(ok=>{if(ok)msg(bi('已导出当前筛选结果和收付款流水。','Exported filtered records and payment transactions.'));}).catch(e=>msg(String(e)))}>{bi('导出 Excel','Export Excel')}</button> <button className="trade-primary" onClick={()=>{setEdit('new');setSelected('');msg('');}}>{sales?bi('新增销售订单','New Sales Order'):bi('新增采购合同','New Purchase Contract')}</button></div></div>
    {!sales&&<div className="purchase-views"><div className="sales-view" aria-label={bi('付款台账视图','Payment ledger view')}>{[bi('供应商视图','Supplier View'),bi('完整明细','Full Table')].map((v,i)=><button key={i} aria-pressed={supplierView===(i===0)} onClick={()=>{setSupplierView(i===0);localStorage.setItem('trade:purchase-view',i===0?'cards':'table');}}>{v}</button>)}</div></div>}
    {sales&&<div className="sales-navigation"><div className="sales-follow">{(['全部订单','发货跟进','待回款','逾期回款'] as const).map(f=><button key={f} aria-pressed={follow===f} title={f==='发货跟进'?bi('已到发货日或未来七天内应发货的未出货订单','Unshipped orders due today or within the next 7 days'):followLabel(f)} onClick={()=>setFollow(f)}>{followLabel(f)}<b>{base.filter(o=>fitsFollow(o,f)).length}</b></button>)}</div><div className="sales-view" aria-label={bi('台账视图','Ledger view')}>{[bi('跟单看板','Kanban Board'),bi('完整明细','Full Table')].map((v,i)=><button key={i} aria-pressed={board===(i===0)} onClick={()=>{setBoard(i===0);localStorage.setItem('trade:sales-view',i===0?'board':'table');}}>{v}</button>)}</div></div>}
    <div className={'trade-filters'+(sales?' sales-filters':'')}><label>{bi('搜索','Search')}<input value={q} placeholder={bi('单号、客户、型号、渲染图编号','Order No., customer, model, render No.')} onChange={e=>search(e.target.value)}/></label>
    <label>{sales?bi('下单月份','Order Month'):bi('合同月份','Contract Month')}<input type="month" value={month} onChange={e=>setMonth(e.target.value)}/></label>
    {sales&&<button className="sales-filter-button" aria-expanded={filters} onClick={()=>setFilters(!filters)}>{filters?bi('收起筛选','Hide Filters'):bi('更多筛选','More Filters')}{(org||owner||stage||scope)?bi(' · 已选',' · Active'):''}</button>}
    {(!sales||filters)&&<><label>{bi('公司','Company')}<select value={org} onChange={e=>setOrg(e.target.value)}><option value="">{bi('全部','All')}</option>{[...new Set(orders.map(o=>o.company))].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
    <label>{sales?bi('业务员','Salesperson'):bi('经办人','Handler')}<select value={owner} onChange={e=>setOwner(e.target.value)}><option value="">{bi('全部','All')}</option>{[...new Set(orders.map(o=>o.owner).filter(Boolean))].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
    {sales?<label>{bi('状态','Status')}<select value={stage} onChange={e=>setStage(e.target.value)}><option value="">{bi('全部','All')}</option>{saleStages.map(s=><option key={s} value={s}>{stageLabel(s)}</option>)}</select></label>:<label>{bi('岗位待办','Pending Role')}<select value={role} onChange={e=>setRole(e.target.value)}><option value="">{bi('全部','All')}</option>{paymentRoles.map(r=><option key={r} value={r}>{roleLabel(r)}</option>)}</select></label>}
    <label>{sales?bi('回款情况','Payment Status'):bi('付款情况','Payment Status')}<select value={scope} onChange={e=>setScope(e.target.value)}><option value="">{bi('全部','All')}</option>{['未结清','已逾期','已结清',...(sales?[]:['审批中','待付款','已退回'])].map(n=><option key={n} value={n}>{scopeLabel(n)}</option>)}</select></label></>}</div>
    <div className="trade-totals"><small>{sales?bi(`${visible.length} 笔订单`,`${visible.length} orders`):bi(`${visible.length} 笔合同`,`${visible.length} contracts`)}</small>{[...groups].map(([c,g])=><span key={c}><strong>{c}</strong>　{sales&&bi('数量 '+g.qty+'　货款 '+money(g.goods)+'　',`Qty ${g.qty} · Goods ${money(g.goods)} · `)}{bi('总额','Total')} {money(g.total)}　{sales?bi('已收','Received'):bi('已付','Paid')} {money(g.paid)}　{bi('余额','Balance')} {money(g.balance)}</span>)}</div>
    {sales&&board?<SalesBoard orders={visible} selected={selected} open={openOrder} advance={async(o,status)=>{try{await api.tradeSave({...o,delivery:status},o.id,o.revision);await refresh();msg(bi(o.number+' 已更新为'+status+'。',`${o.number} updated to ${stageLabel(status)}.`));}catch(e){msg(String(e));await refresh();}}}/>:!sales&&supplierView?<PurchaseOverview orders={visible} open={openOrder}/>:<div className="trade-scroll"><table><thead><tr>{headers.map((h,i)=><th key={i}>{h}</th>)}</tr></thead><tbody>{visible.map(o=>{
      const s=o.sale,a=s?saleAmounts(s):null;
      const cells=sales?[s?.platform||s?.channel,stageLabel(o.delivery),s?.confirmed,s?.renderNo,s?.shipBy,o.date,o.owner,s?.quantity,s?.price,a?money(a.goods):'',money(o.total),s?.freight,a?money(a.deposit):'',a?money(a.tail):'',money(o.paid),money(o.balance),o.currency,o.party,o.company,o.products,s?.process,o.due]:[o.party,o.company,o.currency,money(o.total),money(o.paid),money(o.pending),money(o.available),o.owner,o.due];
      return <tr key={o.id} aria-selected={selected===o.id}><td><button onClick={()=>openOrder(o.id)}>{o.number}</button></td>{cells.map((v,i)=><td key={i}>{v||'—'}</td>)}</tr>;
    })}</tbody></table></div>}
    {!visible.length&&<p>{orders.length?bi('没有符合筛选条件的记录。','No records match the current filters.'):sales?bi('从第一张销售订单开始登记。','Start by adding your first sales order.'):bi('先登记供应商合同，再创建付款申请。','Add a supplier contract first, then create payment requests.')}</p>}
    {message&&<p role="status">{message}</p>}
    {edit!==null?<TradeEditor key={edit} kind={kind} order={orders.find(o=>o.id===edit)} companies={[...new Set([...companies.map(c=>c.name),...orders.map(o=>o.company)])]} cases={cases} ai={ai}
      onClose={()=>setEdit(null)} onSave={async id=>{await refresh();setEdit(null);setSelected(id);msg(bi('已保存。','Saved.'));}}/>:result&&<TradeDetail key={result.id} order={result} company={companies.find(c=>c.name===result.company)} refresh={refresh} onOpen={onOpen} onEdit={()=>setEdit(result.id)} onClose={()=>setSelected('')}/>}
  </section>;
}
