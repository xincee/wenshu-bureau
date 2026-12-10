import type {PaymentRole} from './company-form';
export type TradeKind='销售'|'采购';
export const fileKinds=['合同或订单','送货单','入库单','发票','对账单','银行回单','其他'] as const;
export type FileKind=typeof fileKinds[number];
export const standardDocs:FileKind[]=['合同或订单','送货单','入库单','发票','对账单'];
export interface TradeFile { id:string; name:string; kind:FileKind; text:string; docNo:string; party:string; amount:string; quantity:string; item:string; currency:string; unitPrice?:string; unit?:string; hash:string }
export const saleStages=['待确认','已确认','已排产','生产中','待发货','已出货','已完成'] as const;
export interface SaleDetail {prefix:string;platform:string;channel:string;process:string;purpose:string;renderNo:string;confirmed:string;shipBy:string;quantity:string;price:string;freight:string;deposit:string}
export const emptySale:SaleDetail={prefix:'HZ',platform:'',channel:'阿里',process:'铸造',purpose:'常规',renderNo:'',confirmed:'',shipBy:'',quantity:'1',price:'',freight:'0',deposit:'0'};
export function saleAmounts(s:SaleDetail) {
  const qty=Number(s.quantity);
  if(!Number.isSafeInteger(qty)||qty<1||qty>10000000)throw Error('数量请填写正整数');
  const goods=qty*cents(s.price,true),total=goods+cents(s.freight||'0',true),deposit=cents(s.deposit||'0',true);
  if(!Number.isSafeInteger(total)||total>99999999999999||deposit>total)throw Error('请核对订单总额和预付款');
  return {goods,total,deposit,tail:total-deposit};
}
export interface OrderInput {
  sale?:SaleDetail;sourceText?:string;
  kind:TradeKind;company:string;party:string;number:string;currency:string;amount:string;date:string;due:string;
  owner:string;products:string;delivery:string;note:string;bank?:string;account?:string; projectId?:number;
}
export interface Transfer { id:string;date:string;cents:number;reference:string;note:string;fileId:string;requestId:string;voidReason?:string }
export interface PayRequest {id:string;key:string;cents:number;date:string;reason:string;required:PaymentRole[];files:string[];returned?:string;previous?:string}
export interface TradeOrder extends OrderInput {id:string;revision:number;files:TradeFile[];transfers:Transfer[];requests:PayRequest[]}
export interface PayView extends PayRequest {signed:PaymentRole[];remaining:number;status:string}
export interface TradeView extends Omit<TradeOrder,'requests'> {requests:PayView[];total:number;paid:number;pending:number;balance:number;available:number}
export function cents(raw:string,allowZero=false) {
  const s=String(raw??'').trim();
  if(!/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.test(s)) throw Error('金额请填写最多两位小数的数字');
  const [whole,frac='']=s.replaceAll(',','').split('.');
  const n=Number(whole)*100+Number(frac.padEnd(2,'0'));
  if(!Number.isSafeInteger(n)||n>99999999999999||(!allowZero&&n===0)) throw Error('金额为零或超出支持范围');
  return n;
}
export const money=(n:number)=>(n/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
export function docChecks(order:TradeView,required:readonly string[]) {
  const notes:string[]=[];
  for(const f of order.files.filter(f=>!f.text.trim())) notes.push(f.name+'：未取得文字，需人工核对原件');
  for(const kind of required) if(!order.files.some(f=>f.kind===kind)) notes.push('缺少'+kind);
  for(const f of order.files){
    if(f.party && f.party!==order.party) notes.push(f.name+'：往来单位为「'+f.party+'」，请与合同核对');
    if(f.currency && f.currency!==order.currency) notes.push(f.name+'：币种为 '+f.currency+'，与合同币种不同');
    if(f.kind==='合同或订单' && f.amount && f.currency===order.currency && cents(f.amount,true)!==order.total) notes.push(f.name+'：单据总额 '+f.amount+'，与台账金额不同');
  }
  for(const invoice of order.files.filter(f=>f.kind==='发票' && f.docNo)){
    if(order.files.some(f=>f.id!==invoice.id && f.kind==='发票' && f.docNo===invoice.docNo)) {
      const msg='发票号码 '+invoice.docNo+' 重复出现';if(!notes.includes(msg)) notes.push(msg);
    }
  }
  for(const f of order.files.filter(f=>f.kind==='发票'&&f.item&&f.unitPrice&&f.currency)){
    const matches=order.files.filter(p=>p.kind==='合同或订单'&&p.item===f.item&&p.currency===f.currency&&p.unit===f.unit&&p.unitPrice);
    if(matches.length===1&&cents(matches[0].unitPrice!,true)!==cents(f.unitPrice!,true))notes.push(f.item+'：订单单价 '+matches[0].unitPrice+'，发票单价 '+f.unitPrice+' '+f.currency+'，请核对两份原件');
  }
  const seenInvoices=new Set<string>();
  const quantities=new Map<string,{invoiced:number;received:number;hasReceipt:boolean;hasInvoice:boolean}>();
  for(const f of order.files.filter(f=>f.item && f.quantity && ['入库单','发票'].includes(f.kind))){
    if(f.kind==='发票' && f.docNo){if(seenInvoices.has(f.docNo))continue;seenInvoices.add(f.docNo);}
    const item=f.item+(f.unit?'（'+f.unit+'）':'');
    const t=quantities.get(item)||{invoiced:0,received:0,hasReceipt:false,hasInvoice:false};
    if(f.kind==='入库单'){t.received+=Number(f.quantity);t.hasReceipt=true;}
    else {t.invoiced+=Number(f.quantity);t.hasInvoice=true;}
    quantities.set(item,t);
  }
  for(const [item,t] of quantities) if(t.hasInvoice && t.hasReceipt && t.invoiced>t.received) notes.push(item+'：已开票 '+t.invoiced+'，已入库 '+t.received+'，差额 '+(t.invoiced-t.received)+' 待核实');
  return notes;
}
