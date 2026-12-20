import React,{useState} from 'react';
import {api} from './api';
import {ymd} from '../core/calendar';
import {lineGoods,type SaleLine,orderFields,emptySale,money,saleAmounts,saleStages,type OrderInput,type SaleDetail,type TradeKind,type TradeView} from '../core/trade-types';
import type {ExtractedSale} from '../core/trade-ai';
type Props={kind:TradeKind;order?:TradeView;companies:string[];cases:{id:number;name:string}[];ai:boolean;onClose:()=>void;onSave:(id:string)=>Promise<void>};
export function TradeEditor({kind,order,companies,cases,ai,onClose,onSave}:Props) {
  const sales=kind==='销售';
  const [data,set]=useState<OrderInput>(order?{...order,sale:order.sale&&{...order.sale}}:{kind,company:companies[0]||'',party:'',number:'',currency:sales?'USD':'CNY',amount:'',date:ymd(),due:'',owner:'',products:'',delivery:sales?'待确认':'',note:'',sale:sales?{...emptySale}:undefined});
  const [text,setText]=useState(data.sourceText||''),[extract,setExtract]=useState<ExtractedSale|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const s=data.sale||emptySale;
  function patch(key:keyof OrderInput,value:string){set(prev=>({...prev,[key]:value}));}
  function salePatch(key:Exclude<keyof SaleDetail,"additional">,value:string){set(prev=>({...prev,sale:{...emptySale,...prev.sale,[key]:value}}));}
  const updateLines=(additional:SaleLine[])=>set(prev=>({...prev,sale:{...emptySale,...prev.sale,additional}}));
  const extras=s.additional??[];
  const field=(key:keyof OrderInput,label:string,type='text',list?:string)=><label>{label}<input type={type} list={list} value={String(data[key]??'')} onChange={e=>patch(key,e.target.value)}/></label>;
  const sf=(key:Exclude<keyof SaleDetail,"additional">,label:string,type='text')=><label>{label}<input type={type} value={s[key]??''} onChange={e=>salePatch(key,e.target.value)}/></label>;
  const choose=(key:Exclude<keyof SaleDetail,"additional">,label:string,choices:string[])=><label>{label}<select value={s[key]??''} onChange={e=>salePatch(key,e.target.value)}>{choices.map(x=><option key={x}>{x}</option>)}</select></label>;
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
  return <fieldset className="trade-editor" disabled={busy}><div className="trade-bar"><h3>{order?'编辑':'新增'}{sales?'销售订单':'采购合同'}</h3><button onClick={onClose}>关闭</button></div>
    {sales&&ai&&!order&&<details className="trade-ai"><summary>从文字填单 · AI</summary><label>原始订单文字<textarea rows={4} value={text} onChange={e=>setText(e.target.value)} placeholder="粘贴一张订单的客户消息、报价说明或业务员记录"/></label><button disabled={!text.trim()} onClick={()=>void work(fromText)}>{busy?'正在处理…':'让 AI 填入草稿'}</button>
      {extract&&<div><small>已填入 {extract.evidence.length} 个有原文依据的字段，请核对后保存。{extract.fields.received&&'原文实收 '+extract.fields.received+'，请凭回单另行登记。'}</small><details><summary>核对原文</summary>{extract.evidence.map(e=><p key={e.label}>{e.label}　{e.text}</p>)}</details></div>}</details>}
    <div className="trade-grid">{field('company','公司','text','trade-companies')}<datalist id="trade-companies">{companies.map(c=><option key={c}>{c}</option>)}</datalist>
    {field('party',sales?'客户':'供应商')}{field('number',sales?'订单号（留空自动编号）':'合同号')}{sales&&sf('prefix','业务前缀')}
    {field('date',sales?'下单日期':'签约日期','date')}{field('owner',sales?'业务员':'经办人')}{field('currency','币种','text','trade-currencies')}<datalist id="trade-currencies">{['CNY','USD','EUR','GBP','HKD','AUD','CAD'].map(c=><option key={c}>{c}</option>)}</datalist>
    {sales?<>{choose('channel','渠道',['','阿里','线下','独立站','其他'])}{sf('platform','阿里编码')}{choose('process','工艺',['','锻造','铸造','其他'])}{choose('purpose','订单用途',['常规','仅画图','客诉补发'])}
    {sf('model','产品型号')}{sf('closedAt','成交时间','datetime-local')}{sf('shippedAt','实际发货时间','datetime-local')}
    {sf('renderNo','渲染图编号')}{sf('confirmed','确认日期','date')}{sf('shipBy','预计发货日期','date')}
    <label>订单状态<select value={data.delivery} onChange={e=>patch('delivery',e.target.value)}>{[...new Set([data.delivery,...saleStages])].map(x=><option key={x}>{x}</option>)}</select></label>
    {sf('quantity','数量')}{sf('price','单价')}{sf('freight','运费')}{sf('deposit','约定首付款')}</>:<>{field('amount','合同总额')}{field('bank','开户银行')}{field('account','收款账号')}{field('delivery','实际交付 / 进度')}</>}
    {field('products',sales?'产品名称 / 明细':'采购内容')}{field('due',sales?'回款到期日':'付款到期日','date')}
    <label>关联已结案决策<select value={data.projectId||''} onChange={e=>set({...data,projectId:Number(e.target.value)||undefined})}><option value="">无关联</option>{cases.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <label>备注<input value={data.note} onChange={e=>patch('note',e.target.value)}/></label></div>
    {sales&&<>
      {extras.map((line,i)=>{
        let subtotal='—';
        try{subtotal=money(lineGoods(line));}catch{/* Draft may be incomplete. */}
        const input=(k:keyof SaleLine,label:string)=><label>{label}<input aria-label={'第 '+(i+2)+' 行'+label} maxLength={200}
          value={line[k]} onChange={e=>updateLines(extras.map((v,n)=>n===i?{...v,[k]:e.target.value}:v))}/></label>;
        return <fieldset key={i} className="trade-grid"><legend>产品 {i+2} · 小计 {subtotal} {data.currency}</legend>
          {input('model','产品型号')}{input('spec','规格')}{input('unit','单位')}{input('quantity','数量')}{input('price','单价')}
          <button type="button" onClick={()=>updateLines(extras.filter((_,n)=>n!==i))}>移除第 {i+2} 行</button>
        </fieldset>;
      })}
      <button type="button" disabled={extras.length>=99} onClick={()=>updateLines([...extras,{model:'',spec:'',unit:s.unit??'',quantity:'1',price:''}])}>添加产品明细</button>
      {!!extras.length&&<small> 上方型号、数量和单价为第 1 行。运费和首付款按整单填写。</small>}
    </>}
    {sales&&<details><summary>客户单号、规格、付款条件、物流与售后</summary><div className="trade-grid">{orderFields.slice(3).map(([k,label])=><React.Fragment key={k}>{sf(k,label)}</React.Fragment>)}</div></details>}
    {sales&&s.shippedAt&&<p>保存实际发货时间后，未完成订单将标为已出货。</p>}
    {sales&&<p>货款总额　{amounts?money(amounts.goods):'—'}　＋ 运费　{amounts?money(amounts.total-amounts.goods):'—'}　＝ 订单总额　<b>{amounts?money(amounts.total):'—'} {data.currency}</b>　·　约定尾款　{amounts?money(amounts.tail):'—'}</p>}
    {extract?.fields.sourceTotal&&<p>原文订单总额　{extract.fields.sourceTotal}{amounts&&Number(extract.fields.sourceTotal)*100!==amounts.total?'　与计算金额不一致，请核对。':''}</p>}
    {error&&<p role="alert">{error}</p>}<button className="trade-primary" onClick={()=>void work(async()=>{const id=await api.tradeSave(data,order?.id,order?.revision);await onSave(id);})}>保存{sales?'销售订单':'采购合同'}</button>
  </fieldset>;
}
