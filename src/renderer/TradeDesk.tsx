import {CustomerLog} from './CustomerLog';
import React,{useEffect,useState} from 'react';
import {api} from './api';
import {useLocale} from './i18n';
import {paymentRoles,type Company} from '../core/company-form';
import {ymd} from '../core/calendar';
import {saleLines,money,saleAmounts,saleStages,type TradeKind,type TradeView} from '../core/trade-types';
import {PurchaseOverview} from './PurchaseOverview';
import {SalesBoard,fitsFollow,type FollowFilter} from './SalesBoard';
import {TradeEditor} from './TradeEditor';
import {TradeDetail} from './TradeDetail';
export function TradeDesk({kind,ai,onOpen,initialId='',initialSearch,business=false}:{business?:boolean;initialId?:string;initialSearch?:string;kind:TradeKind;ai:boolean;onOpen:(key:string)=>void}) {
  const [customers,setCustomers]=useState(false);
  const { bi } = useLocale();
  const sales=kind==='销售';
  const [orders,setOrders]=useState<TradeView[]>([]),[companies,setCompanies]=useState<Company[]>([]),[cases,setCases]=useState<{id:number;name:string}[]>([]);
  const [q,search]=useState(initialSearch ?? ''),[month,setMonth]=useState(''),[owner,setOwner]=useState(''),[stage,setStage]=useState(''),[scope,setScope]=useState(''),[org,setOrg]=useState(''),[role,setRole]=useState('');
  useEffect(()=>{if(initialSearch!==undefined)search(initialSearch);},[initialSearch]);
  const [board,setBoard]=useState(()=>!business&&localStorage.getItem('trade:sales-view')!=='table'),[follow,setFollow]=useState<FollowFilter>('全部订单'),[filters,setFilters]=useState(false);
  const [supplierView,setSupplierView]=useState(()=>!business&&localStorage.getItem('trade:purchase-view')!=='table');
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
  const [dateKey,setDateKey]=useState('下单月份');
  const base=orders.filter(o=> (!org||o.company===org)&&(!owner||o.owner===owner)&&(!month||(dateKey==='成交月份'?o.sale?.closedAt:dateKey==='发货月份'?o.sale?.shippedAt:o.date)?.startsWith(month))&&(!stage||o.delivery===stage)
    &&(!role||o.requests.some(r=>r.status==='审批中'&&r.required.some(p=>p===role)&&!r.signed.some(p=>p===role)))
    &&(!scope||(scope==='未结清'?o.balance>0:scope==='已逾期'?o.balance>0&&o.due&&o.due<ymd():scope==='已结清'?o.balance===0:o.requests.some(r=>r.status===scope)))
    &&[o.number,o.sale?.platform,o.sale?.renderNo,o.sale?.model,o.sale?.additional?.map(line=>line.model).join(' '),o.sale?.customerPO,o.sale?.tracking,o.owner,o.products,o.party,o.note].join(' ').toLowerCase().includes(q.trim().toLowerCase()));
  const visible=base.filter(o=>!sales||fitsFollow(o,follow));
  const openOrder=(id:string)=>{setEdit(null);setSelected(id);requestAnimationFrame(()=>document.querySelector('.trade-detail')?.scrollIntoView({block:'nearest'}));};
  const groups=new Map<string,{total:number;paid:number;balance:number;goods:number;qty:number;units:Set<string>}>();
  for(const o of visible){const g=groups.get(o.currency)||{total:0,paid:0,balance:0,goods:0,qty:0,units:new Set<string>()};g.total+=o.total;g.paid+=o.paid;g.balance+=o.balance;if(o.sale){const amounts=saleAmounts(o.sale);for(const line of saleLines(o.sale))g.units.add(line.unit.trim());g.qty+=amounts.quantity;g.goods+=amounts.goods;}groups.set(o.currency,g);}
  const result=orders.find(x=>x.id===selected);
  useEffect(()=>{if(initialId&&result?.id===initialId)document.querySelector('.trade-detail')?.scrollIntoView({block:'nearest'});},[initialId,result?.id]);
  useEffect(()=>{
    if(edit!==null) document.querySelector('.trade-desk .trade-editor:not(.customer-log *)')?.scrollIntoView({block:'nearest'});
  },[edit]);
  const businessCols=[0,18,20,23,8,9,17,12,11,13,14,15,16,5,24,2,7,22,26,27,19,25,1,3,4,6,10,21];
  const ordered=<T,>(values:T[])=>business?businessCols.map(i=>values[i]):values;
  const headers=sales?[bi('订单号','Order No.'),bi('阿里编码 / 渠道','Alibaba ID / Channel'),bi('状态','Status'),bi('确认日期','Confirmed'),bi('渲染图编号','Render No.'),bi('预计发货日期','Est. Ship Date'),bi('下单日期','Order Date'),bi('业务员','Salesperson'),bi('数量','Qty'),bi('单价','Unit Price'),bi('货款总额','Goods Total'),bi('订单总额','Order Total'),bi('运费','Freight'),bi('约定首付款','Deposit'),bi('约定尾款','Balance Due'),bi('实际已收','Received'),bi('未收款','Unpaid'),bi('币种','Currency'),bi('客户','Customer'),bi('公司','Company'),bi('产品型号','Product / Model'),bi('工艺','Process'),bi('回款到期日','Payment Due'),bi('成交时间','Deal Time'),bi('实际发货时间','Shipped At'),bi('产品明细','Product Details'),bi('客户采购单号','Customer PO'),bi('物流单号','Tracking No.')]:[bi('合同号','Contract No.'),bi('供应商','Supplier'),bi('公司','Company'),bi('币种','Currency'),bi('合同额','Contract Total'),bi('实际已付','Paid'),bi('审批及待付','In Approval / Pending'),bi('可申请余额','Available'),bi('经办人','Handler'),bi('到期日','Due Date')];
  return <section className={'trade-desk'+(sales?' sales-desk':'')}>
    {business&&<div className="business-tabs">
      <button aria-pressed={!customers} onClick={()=>setCustomers(false)}>{bi('业务订单','Sales Orders')}</button>
      <button aria-pressed={customers} onClick={()=>setCustomers(true)}>{bi('客户跟进表','Customer Follow-up')}</button>
    </div>}
    {business&&<div hidden={!customers}><CustomerLog orders={orders} open={id=>{setCustomers(false);openOrder(id);}}/></div>}
    <div hidden={customers}><div className="trade-bar"><h3>{sales?'销售台账':'供应商付款台账'}</h3><div><button onClick={()=>void api.tradeExport(kind,visible.map(o=>o.id)).then(ok=>{if(ok)msg(bi('已导出当前筛选结果和收付款流水。','Exported filtered records and payment transactions.'));}).catch(e=>msg(String(e)))}>{bi('导出 Excel','Export Excel')}</button> <button className="trade-primary" onClick={()=>{setEdit('new');setSelected('');msg('');}}>{sales?'新增销售订单':'新增采购合同'}</button></div></div>
    {!sales&&<div className="purchase-views"><div className="sales-view" aria-label="付款台账视图">{['供应商视图','完整明细'].map((v,i)=><button key={v} aria-pressed={supplierView===(i===0)} onClick={()=>{setSupplierView(i===0);localStorage.setItem('trade:purchase-view',i===0?'cards':'table');}}>{v}</button>)}</div></div>}
    {sales&&<div className="sales-navigation"><div className="sales-follow">{(['全部订单','发货跟进','待回款','逾期回款'] as const).map(f=><button key={f} aria-pressed={follow===f} title={f==='发货跟进'?bi('已到发货日或未来七天内应发货的未出货订单','Unshipped orders due today or within the next 7 days'):followLabel(f)} onClick={()=>setFollow(f)}>{followLabel(f)}<b>{base.filter(o=>fitsFollow(o,f)).length}</b></button>)}</div><div className="sales-view" aria-label={bi('台账视图','Ledger view')}>{[bi('跟单看板','Kanban Board'),bi('完整明细','Full Table')].map((v,i)=><button key={i} aria-pressed={board===(i===0)} onClick={()=>{setBoard(i===0);localStorage.setItem('trade:sales-view',i===0?'board':'table');}}>{v}</button>)}</div></div>}
    <div className={'trade-filters'+(sales?' sales-filters':'')}><label>{bi('搜索','Search')}<input value={q} placeholder={bi('单号、客户、型号、渲染图编号','Order No., customer, model, render No.')} onChange={e=>search(e.target.value)}/></label>
    {business&&<label>日期口径<select value={dateKey} onChange={e=>setDateKey(e.target.value)}>
      <option>{bi('下单月份','Order Month')}</option><option>成交月份</option><option>发货月份</option></select></label>}
    <label>{sales?dateKey:'合同月份'}<input type="month" value={month} onChange={e=>setMonth(e.target.value)}/></label>
    {sales&&<button className="sales-filter-button" aria-expanded={filters} onClick={()=>setFilters(!filters)}>{filters?'收起筛选':'更多筛选'}{(org||owner||stage||scope)?' · 已选':''}</button>}
    {(!sales||filters)&&<><label>{bi('公司','Company')}<select value={org} onChange={e=>setOrg(e.target.value)}><option value="">{bi('全部','All')}</option>{[...new Set(orders.map(o=>o.company))].map(n=><option key={n}>{n}</option>)}</select></label>
    <label>{sales?'业务员':'经办人'}<select value={owner} onChange={e=>setOwner(e.target.value)}><option value="">{bi('全部','All')}</option>{[...new Set(orders.map(o=>o.owner).filter(Boolean))].map(n=><option key={n}>{n}</option>)}</select></label>
    {sales?<label>{bi('状态','Status')}<select value={stage} onChange={e=>setStage(e.target.value)}><option value="">{bi('全部','All')}</option>{saleStages.map(s=><option key={s} value={s}>{stageLabel(s)}</option>)}</select></label>:<label>{bi('岗位待办','Pending Role')}<select value={role} onChange={e=>setRole(e.target.value)}><option value="">{bi('全部','All')}</option>{paymentRoles.map(r=><option key={r} value={r}>{roleLabel(r)}</option>)}</select></label>}
    <label>{sales?bi('回款情况','Payment Status'):bi('付款情况','Payment Status')}<select value={scope} onChange={e=>setScope(e.target.value)}><option value="">{bi('全部','All')}</option>{['未结清','已逾期','已结清',...(sales?[]:['审批中','待付款','已退回'])].map(n=><option key={n} value={n}>{scopeLabel(n)}</option>)}</select></label></>}</div>
    <div className="trade-totals"><small>{visible.length} 笔{sales?'订单':'合同'}</small>{[...groups].map(([c,g])=><span key={c}><strong>{c}</strong>　{sales&&('数量 '+(g.units.size>1?'分单位查看':g.qty+([...g.units][0]||''))+'　货款 '+money(g.goods)+'　')}总额 {money(g.total)}　{sales?'已收':'已付'} {money(g.paid)}　余额 {money(g.balance)}</span>)}</div>
    {sales&&board?<SalesBoard orders={visible} selected={selected} open={openOrder} advance={async(o,status)=>{try{await api.tradeSave({...o,delivery:status},o.id,o.revision);await refresh();msg(o.number+' 已更新为'+status+'。');}catch(e){msg(String(e));await refresh();}}}/>:!sales&&supplierView?<PurchaseOverview orders={visible} open={openOrder}/>:<div className="trade-scroll"><table><thead><tr>{ordered(headers).map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{visible.map(o=>{
      const s=o.sale,a=s?saleAmounts(s):null;
      const cells=sales?[s?.platform||s?.channel,stageLabel(o.delivery),s?.confirmed,s?.renderNo,s?.shipBy,o.date,o.owner,a?.mixedUnits?'分单位查看':a?.quantity,s?.additional?.length?'分项计价':s?.price,a?money(a.goods):'',money(o.total),s?.freight,a?money(a.deposit):'',a?money(a.tail):'',money(o.paid),money(o.balance),o.currency,o.party,o.company,(s&&saleLines(s).map(line=>line.model).join(' / '))||o.products,s?.process,o.due,s?.closedAt?.replace('T',' '),s?.shippedAt?.replace('T',' '),o.products,s?.customerPO,s?.tracking]:[o.party,o.company,o.currency,money(o.total),money(o.paid),money(o.pending),money(o.available),o.owner,o.due];
      return <tr key={o.id} aria-selected={selected===o.id}><td><button onClick={()=>openOrder(o.id)}>{o.number}</button></td>{ordered([o.number,...cells]).slice(1).map((v,i)=><td key={i}>{v||'—'}</td>)}</tr>;
    })}</tbody></table></div>}
    {!visible.length&&<p>{orders.length?bi('没有符合筛选条件的记录。','No records match the current filters.'):sales?bi('从第一张销售订单开始登记。','Start by adding your first sales order.'):bi('先登记供应商合同，再创建付款申请。','Add a supplier contract first, then create payment requests.')}</p>}
    {message&&<p role="status">{message}</p>}
    {edit!==null?<TradeEditor key={edit} kind={kind} order={orders.find(o=>o.id===edit)} companies={[...new Set([...companies.map(c=>c.name),...orders.map(o=>o.company)])]} cases={cases} ai={ai}
      onClose={()=>setEdit(null)} onSave={async id=>{await refresh();setEdit(null);setSelected(id);msg(bi('已保存。','Saved.'));}}/>:result&&<TradeDetail key={result.id} order={result} company={companies.find(c=>c.name===result.company)} refresh={refresh} onOpen={onOpen} onEdit={()=>setEdit(result.id)} onClose={()=>setSelected('')}/>}
    </div>
  </section>;
}
