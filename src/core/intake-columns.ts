/** Values exposed to the renderer stay tied to one file digest and one sheet.
 * Header matching never learns from an unconfirmed quick intake. */
export type ColumnResolution={id:string;index:number};
export type ColumnConflict={id:string;sheet:string;label:string;choices:{index:number;address:string;label:string;examples:string[]}[]};
export type IntakeMap=Record<string,number>;
export const tableLabels:Record<string,string>={
 number:'订单号',company:'我方公司',party:'客户',products:'型号',spec:'规格',quantity:'数量',unit:'单位',
 price:'单价',amount:'订单总额',freight:'运费',currency:'币种',date:'下单日期',shipBy:'交期',due:'回款到期日',
 deposit:'首付',owner:'业务员',paid:'已收款',delivery:'订单状态',closedAt:'成交时间',customerPO:'客户订单号',tail:'约定尾款',
 receiptRef:'流水号',trackingRef:'运单号',receiptAmount:'到账金额',paidAt:'到账日期',shippedAt:'发货日期',
 transactionDirection:'收支方向',transactionStatus:'交易状态',
};
const shorthand:Record<string,string[]>={
 number:['Order No','Order #','Order ID','Order Number','Sales Order No','PI No','销售单号'],
 party:['Customer','Customer Name','Buyer'],company:['Company','Seller','Our Company','本公司'],
 products:['Model','Product Model','SKU','商品型号'],spec:['Specification','Spec'],
 quantity:['Quantity','Qty','发货数量','本批数量','出库数量'],unit:['Unit','UOM'],price:['Unit Price','Price Per Unit'],
 amount:['Total','Grand Total','Order Total','合计','合计金额'],currency:['Currency','CCY','结算币种'],
 date:['Order Date','Date'],shipBy:['Ship by','Delivery Date','预计发货'],due:['Payment Due','Payment Due Date'],
 deposit:['Deposit','约定首付','首付款','订金'],owner:['Owner','Sales Rep','Salesperson'],
 freight:['Freight','Shipping Fee'],paid:['Received','Amount Paid'],delivery:['Order Status'],
 closedAt:['成交时间','Closed At'],customerPO:['客户单号','客户订单号','客户采购单号','Customer PO','Buyer PO'],
 tail:['约定尾款','尾款'],
 receiptRef:['流水号','银行流水号','交易流水号','回单号','银行回单号','交易号','凭证号','交易编号','回单编号','Transaction ID','Payment Reference'],
 trackingRef:['运单号','快递单号','物流单号','Tracking No','Tracking Number','Tracking ID'],
 receiptAmount:['收款金额','到账金额','入账金额','实收金额','汇款金额','回款金额','Amount Received'],
 paidAt:['收款日期','回款日期','到账日期','入账日期','Payment Date','Date Received'],
 shippedAt:['发货日期','实际发货日期','出库日期','Shipping Date','Ship Date'],
 transactionDirection:['收支方向','收支类型','交易方向','收支','借贷标志','借贷方向','Direction','Transaction Direction'],
 transactionStatus:['交易状态','到账状态','入账状态','收款状态','Transaction Status','Payment Status'],
};
const postingFields=new Set(['receiptRef','trackingRef','receiptAmount','paidAt','shippedAt','transactionDirection','transactionStatus']);
const normalize=(s:string)=>s.normalize('NFKC').toUpperCase().replace(/[\s().:：]/g,'');
const extra=new Map(Object.entries(shorthand).flatMap(([k,v])=>v.map(n=>[normalize(n),k] as const)));
export function intakeHeader(label:string,legacy:(headers:string[],kind:string)=>IntakeMap){
 if(!label.trim())return '';
 const explicit=extra.get(normalize(label));
 if(explicit&&postingFields.has(explicit))return explicit;
 const field=Object.entries(legacy([label],'销售')).find(([key,n])=>n===0&&Object.hasOwn(tableLabels,key))?.[0];
 return field||extra.get(normalize(label))||'';
}
export function tableHeading(rows:unknown[][],fallback:number,text:(v:unknown)=>string,match:(s:string)=>string){
 for(let h=0;h<Math.min(rows.length,10);h++){
  const keys=new Set((rows[h]||[]).map(x=>match(text(x))).filter(Boolean));
  if(keys.size>1&&(keys.has('number')||keys.has('party')))return h;
 }
 return fallback;
}
export function chooseColumns(input:{
 sheet:string;sheetIndex:number;header:number;headers:string[];rows:unknown[][];mapped:IntakeMap;remembered:boolean;
 match:(s:string)=>string;text:(v:unknown)=>string;address:(col:number,row:number)=>string;
 selections:ColumnResolution[];
}){
 const {sheet,sheetIndex,header,headers,rows,mapped,remembered,match,text,address,selections}=input;
 const mapping={...mapped},conflicts:ColumnConflict[]=[],used:string[]=[];
 const byField=new Map<string,number[]>();
 headers.forEach((label,i)=>{
  const key=match(label);
  if(!key)return;
  if(!byField.has(key))byField.set(key,[]);
  byField.get(key)!.push(i);
 });
 const reserved=new Set(Object.values(mapped));
 for(const [field,indexes] of byField){
  if(remembered&&mapped[field]>=0)continue;
  // A saved mapping for a different field owns that column.
  const possible=remembered?indexes.filter(i=>!reserved.has(i)):indexes;
  if(!possible.length||remembered&&!['customerPO','tail','closedAt'].includes(field)&&!postingFields.has(field))continue;
  if(possible.length===1){mapping[field]=possible[0];continue}
  const id=JSON.stringify([sheetIndex,header,field]),pick=selections.find(s=>s.id===id);
  if(pick){
   if(!possible.includes(pick.index))throw Error('选列与原表不符，请重新添加文件');
   mapping[field]=pick.index;used.push(id);continue;
  }
  delete mapping[field];
  const choices=possible.map(index=>{
   const examples:string[]=[];
   for(let i=header+1;i<rows.length&&examples.length<3;i++){
    const sample=text(rows[i]?.[index]).trim().slice(0,64);
    if(sample&&!examples.includes(sample))examples.push(sample);
   }
   return {index,address:address(index,header+1),label:headers[index].slice(0,100),examples};
  });
  conflicts.push({id,sheet,label:tableLabels[field],choices});
 }
 return {mapping,conflicts,used};
}

const otherDocument=/(?:报价|询价|对账单|对帐单|回款凭证|发票|发货单|送货单|出库单|装箱单|采购订单|采购合同|退款单|退货单|作废|已取消|quotation|invoice|purchase[ _-]?order|packing[ _-]?list|delivery[ _-]?note|credit[ _-]?note|(?:^|[^a-z])quote(?:$|[^a-z]))/i;
const additionalCost=/(?:税[额率费]|折扣|优惠|减免|折让|附加费|手续费|额外费用|含税单价|未税单价|优惠价|折后价|discount|surcharge|tax|vat|extra[ _-]?fee)/i;
export const reversalHint=(title:string)=>/作废|已取消|撤销|冲正|退款|退货|转出|付出|支出|voided|reversed|refund|cancelled|outgoing/i.test(title.normalize('NFKC'));
export function documentIssue(title:string){
 if(reversalHint(title))return '含撤销、退回或支出信息，请核对原件';
 return otherDocument.test(title.normalize('NFKC'))?'非明确销售订单，请单独核对':'';
}
export function rowIssue(headers:string[],values:unknown[],text:(v:unknown)=>string){
 for(let i=0;i<headers.length;i++){
  const label=headers[i];
  if(!label||!text(values[i]).trim())continue;
  if(additionalCost.test(label))return '另有费用、折扣或税费，请核对原表';
  if(/^(单据类型|单据名称|单据类别|类型|凭证类型|Document Type|Type)$/i.test(label.trim())){
   const issue=documentIssue(text(values[i]));if(issue)return issue;
  }
 }
 return '';
}
