import React,{useState} from 'react';
import {api} from './api';
import {useLocale} from './i18n';
import {ymd} from '../core/calendar';
import {emptySale,money,saleAmounts,saleStages,type OrderInput,type SaleDetail,type TradeKind,type TradeView} from '../core/trade-types';
import type {ExtractedSale} from '../core/trade-ai';
type Props={kind:TradeKind;order?:TradeView;companies:string[];cases:{id:number;name:string}[];ai:boolean;onClose:()=>void;onSave:(id:string)=>Promise<void>};
export function TradeEditor({kind,order,companies,cases,ai,onClose,onSave}:Props) {
  const { bi } = useLocale();
  const sales=kind==='销售';
  const [data,set]=useState<OrderInput>(order?{...order,sale:order.sale&&{...order.sale}}:{kind,company:companies[0]||'',party:'',number:'',currency:sales?'USD':'CNY',amount:'',date:ymd(),due:'',owner:'',products:'',delivery:sales?'待确认':'',note:'',sale:sales?{...emptySale}:undefined});
  const [text,setText]=useState(data.sourceText||''),[extract,setExtract]=useState<ExtractedSale|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const s=data.sale||emptySale;
  const stageLabel=(x:string)=>{
    switch(x){
      case '待确认': return bi('待确认', 'Pending');
      case '已确认': return bi('已确认', 'Confirmed');
      case '已排产': return bi('已排产', 'Scheduled');
      case '生产中': return bi('生产中', 'In Production');
      case '待发货': return bi('待发货', 'Ready to Ship');
      case '已出货': return bi('已出货', 'Shipped');
      case '已完成': return bi('已完成', 'Completed');
      default: return x;
    }
  };
  function patch(key:keyof OrderInput,value:string){set(prev=>({...prev,[key]:value}));}
  function salePatch(key:keyof SaleDetail,value:string){set(prev=>({...prev,sale:{...prev.sale!,[key]:value}}));}
  const field=(key:keyof OrderInput,label:string,type='text',list?:string)=><label>{label}<input type={type} list={list} value={String(data[key]??'')} onChange={e=>patch(key,e.target.value)}/></label>;
  const sf=(key:keyof SaleDetail,label:string,type='text')=><label>{label}<input type={type} value={s[key]} onChange={e=>salePatch(key,e.target.value)}/></label>;
  const choose=(key:keyof SaleDetail,label:string,choices:{value:string;label:string}[])=><label>{label}<select value={s[key]} onChange={e=>salePatch(key,e.target.value)}>{choices.map(x=><option key={x.value} value={x.value}>{x.label}</option>)}</select></label>;
  let amounts;try{if(sales)amounts=saleAmounts(s);}catch{/* incomplete draft */}
  async function work(fn:()=>Promise<void>){setBusy(true);setError('');try{await fn();}catch(e){setError(String(e instanceof Error?e.message:e));}finally{setBusy(false);}}
  async function fromText(){
    const result=await api.tradeExtract(text);const f=result.fields;
    const base:OrderInput={kind:'销售',company:data.company,party:'',number:'',currency:'',date:'',due:'',owner:'',products:'',delivery:'待确认',note:'',amount:'',sourceText:text};
    const detail={...emptySale,prefix:s.prefix};
    // Start a new extracted draft without inventing today's date, currency, quantity, or payment.
    if(!order){base.date='';base.currency='';detail.quantity='';detail.freight='';detail.deposit='';detail.process='';detail.channel='';}
    for(const k of ['company','party','number','currency','date','due','owner','products','delivery','note'] as const)if(f[k])base[k]=f[k]!;
    for(const k of ['platform','channel','process','purpose','renderNo','confirmed','shipBy','quantity','price','freight','deposit'] as const)if(f[k])detail[k]=f[k]!;
    set({...base,sale:detail});setExtract(result);
  }
  const heading = order
    ? (sales ? bi('编辑销售订单', 'Edit Sales Order') : bi('编辑采购合同', 'Edit Purchase Contract'))
    : (sales ? bi('新增销售订单', 'New Sales Order') : bi('新增采购合同', 'New Purchase Contract'));
  return <fieldset className="trade-editor" disabled={busy}><div className="trade-bar"><h3>{heading}</h3><button onClick={onClose}>{bi('关闭', 'Close')}</button></div>
    {sales&&ai&&!order&&<details className="trade-ai"><summary>{bi('从文字填单 · AI', 'Fill from Text · AI')}</summary><label>{bi('原始订单文字', 'Source Order Text')}<textarea rows={4} value={text} onChange={e=>setText(e.target.value)} placeholder={bi('粘贴一张订单的客户消息、报价说明或业务员记录', 'Paste customer messages, quote notes, or sales logs for one order')}/></label><button disabled={!text.trim()} onClick={()=>void work(fromText)}>{busy?bi('正在处理…', 'Processing…'):bi('让 AI 填入草稿', 'Fill Draft with AI')}</button>
      {extract&&<div><small>{bi(`已填入 ${extract.evidence.length} 个有原文依据的字段，请核对后保存。`, `Filled ${extract.evidence.length} field(s) backed by source text. Please review before saving.`)}{extract.fields.received&&bi(`原文实收 ${extract.fields.received}，请凭回单另行登记。`, ` Source states received ${extract.fields.received}; please log separately against bank receipt.`)}</small><details><summary>{bi('核对原文', 'Review Source Evidence')}</summary>{extract.evidence.map(e=><p key={e.label}>{e.label}　{e.text}</p>)}</details></div>}</details>}
    <div className="trade-grid">{field('company',bi('公司', 'Company'),'text','trade-companies')}<datalist id="trade-companies">{companies.map(c=><option key={c} value={c}>{c}</option>)}</datalist>
    {field('party',sales?bi('客户', 'Customer'):bi('供应商', 'Supplier'))}{field('number',sales?bi('订单号（留空自动编号）', 'Order No. (auto if blank)'):bi('合同号', 'Contract No.'))}{sales&&sf('prefix',bi('业务前缀', 'Prefix'))}
    {field('date',sales?bi('下单日期', 'Order Date'):bi('签约日期', 'Contract Date'),'date')}{field('owner',sales?bi('业务员', 'Salesperson'):bi('经办人', 'Handler'))}{field('currency',bi('币种', 'Currency'),'text','trade-currencies')}<datalist id="trade-currencies">{['CNY','USD','EUR','GBP','HKD','AUD','CAD'].map(c=><option key={c} value={c}>{c}</option>)}</datalist>
    {sales?<>{choose('channel',bi('渠道', 'Channel'),[{value:'',label:''},{value:'阿里',label:bi('阿里', 'Alibaba')},{value:'线下',label:bi('线下', 'Offline')},{value:'独立站',label:bi('独立站', 'Direct Site')},{value:'其他',label:bi('其他', 'Other')}])}{sf('platform',bi('阿里编码', 'Alibaba Order ID'))}{choose('process',bi('工艺', 'Process'),[{value:'',label:''},{value:'锻造',label:bi('锻造', 'Forged')},{value:'铸造',label:bi('铸造', 'Cast')},{value:'其他',label:bi('其他', 'Other')}])}{choose('purpose',bi('订单用途', 'Order Purpose'),[{value:'常规',label:bi('常规', 'Standard')},{value:'仅画图',label:bi('仅画图', 'Design Only')},{value:'客诉补发',label:bi('客诉补发', 'Replacement / Claim')}])}
    {sf('renderNo',bi('渲染图编号', 'Render No.'))}{sf('confirmed',bi('确认日期', 'Confirmed Date'),'date')}{sf('shipBy',bi('预计发货日期', 'Est. Ship Date'),'date')}
    <label>{bi('订单状态', 'Order Status')}<select value={data.delivery} onChange={e=>patch('delivery',e.target.value)}>{[...new Set([data.delivery,...saleStages])].map(x=><option key={x} value={x}>{stageLabel(x)}</option>)}</select></label>
    {sf('quantity',bi('数量', 'Quantity'))}{sf('price',bi('单价', 'Unit Price'))}{sf('freight',bi('运费', 'Freight'))}{sf('deposit',bi('约定预付款', 'Agreed Deposit'))}</>:<>{field('amount',bi('合同总额', 'Contract Total'))}{field('bank',bi('开户银行', 'Bank Name'))}{field('account',bi('收款账号', 'Bank Account'))}{field('delivery',bi('实际交付 / 进度', 'Delivery / Progress'))}</>}
    {field('products',sales?bi('产品型号 / 明细', 'Product Model / Details'):bi('采购内容', 'Purchase Details'))}{field('due',sales?bi('回款到期日', 'Payment Due Date'):bi('付款到期日', 'Payment Due Date'),'date')}
    <label>{bi('关联已结案决策', 'Linked Closed Decision')}<select value={data.projectId||''} onChange={e=>set({...data,projectId:Number(e.target.value)||undefined})}><option value="">{bi('无关联', 'None')}</option>{cases.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <label>{bi('备注', 'Notes')}<input value={data.note} onChange={e=>patch('note',e.target.value)}/></label></div>
    {sales&&<p>{bi('货款总额', 'Goods Total')}　{amounts?money(amounts.goods):'—'}　＋ {bi('运费', 'Freight')}　{amounts?money(amounts.total-amounts.goods):'—'}　＝ {bi('订单总额', 'Order Total')}　<b>{amounts?money(amounts.total):'—'} {data.currency}</b>　·　{bi('约定尾款', 'Agreed Balance')}　{amounts?money(amounts.tail):'—'}</p>}
    {extract?.fields.sourceTotal&&<p>{bi('原文订单总额', 'Source Order Total')}　{extract.fields.sourceTotal}{amounts&&Number(extract.fields.sourceTotal)*100!==amounts.total?bi('　与计算金额不一致，请核对。', ' — differs from calculated total; please verify.'):''}</p>}
    {error&&<p role="alert">{error}</p>}<button className="trade-primary" onClick={()=>void work(async()=>{const id=await api.tradeSave(data,order?.id,order?.revision);await onSave(id);})}>{sales?bi('保存销售订单', 'Save Sales Order'):bi('保存采购合同', 'Save Purchase Contract')}</button>
  </fieldset>;
}
