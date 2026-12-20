import {cents,money} from './trade-types';
import {decisionDate} from './decision';
import {documentIssue} from './intake-columns';

export type PostingKind='receipt'|'shipment';
type Transfer={id:string;reference:string;date:string;cents:number;voidReason?:string};
type Shipment={id:string;tracking:string;date:string;items:{line:string;quantity:number}[];voidReason?:string};
export type PostingOrder={
 id:string;kind:string;number:string;party:string;company:string;currency:string;delivery?:string;
 transfers?:Transfer[];shipments?:Shipment[];lines?:{id:string;model:string;unit:string}[];
};
export type PostingFacts={
 kind:PostingKind;number:string;party:string;company:string;reference:string;date:string;
 currency:string;amount?:number;model:string;quantity?:number;unit:string;issue:string;
};
export type PostingSource={
 posting?:PostingFacts;number:string;party:string;partial?:boolean;multi?:boolean;intakeIssue?:string;name?:string;
};
export type PostingResult={
 state:'match'|'different'|'pending';title:string;note:string;
 source?:string;ledger?:string;delta?:string;date?:string;duplicate?:number;record?:string;
};
const clean=(s:string)=>s.normalize('NFKC').trim().replace(/[ \t]+/g,' ');
const norm=(s:string)=>clean(s).toUpperCase();
const isRef=(s:string)=>/^[a-z0-9][a-z0-9_./-]{1,79}[a-z0-9]$/i.test(s)
 && !/^(?:N\/A|NULL|UNKNOWN|NONE|NIL|0+|\d+(?:\.\d+)?E[+-]?\d+)$/i.test(s);
const labels= {
 number:'订单编号|订单号码?|销售单号|合同编号|合同号|order *(?:no\\.?|number|id|#)',
 party:'客户名称|客户(?!订单|单号|采购)|购货单位|买方|customer(?: name)?|buyer',
 company:'我方公司|本公司|签约公司|our company',
 receipt:'银行流水号|交易流水号|银行回单号|回单编号|流水号|回单号|凭证号|交易编号|交易号|transaction id|payment reference',
 shipment:'物流单号|快递单号|运单号|tracking(?: (?:no\\.?|number|id))?',
 amount:'到账金额|实收金额|汇款金额|入账金额|收款金额|回款金额|amount received',
 currency:'币种|货币|结算币种|currency|ccy',
 paidAt:'收款日期|回款日期|到账日期|入账日期|date received|payment date',
 direction:'收支方向|收支类型|交易方向|收支|借贷标志|借贷方向|(?:transaction )?direction',
 status:'交易状态|到账状态|入账状态|收款状态|(?:transaction|payment) status',
 shippedAt:'实际发货日期|发货日期|出库日期|ship date|shipping date',
 model:'产品型号|商品型号|型号|model|sku',
 quantity:'发货数量|本批数量|出库数量|数量|qty|quantity',
 unit:'计量单位|单位|unit|uom',
};
type Field=keyof typeof labels;
const expressions=Object.entries(labels).map(([key,pattern])=>[key as Field,new RegExp('^(?:'+pattern+')(?:\\s*[:=#]\\s*|\\s+|(?=[\\da-z])(?<![a-z]))(.+)$','i')] as const);
const boundary=new RegExp('\\s+(?=(?:'+Object.values(labels).join('|')+')\\s*[:=])','gi');
const codes:Record<string,string>={人民币:'CNY',RMB:'CNY',元:'CNY',美元:'USD',英镑:'GBP',欧元:'EUR','€':'EUR',日元:'JPY',港元:'HKD',港币:'HKD'};
const code=(v:string)=>codes[norm(v)]||(/^[a-z]{3}$/i.test(v)?norm(v):'');
function day(s:string){
 const m=s.match(/^(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})日?$/);
 if(!m)return '';
 const d=[m[1],m[2].padStart(2,'0'),m[3].padStart(2,'0')].join('-');
 return decisionDate(d)?d:'';
}

// A posting is a single labelled transaction or parcel. Do not pick the first
// row of a statement, guess from the order total, or drop a trailing range.
export function readPosting(raw:string,kind:PostingKind):PostingFacts{
 const values=new Map<Field,string[]>();
 const text=raw.slice(0,20000).normalize('NFKC');
 for(const part of text.split(/[\r\n|;]+/)){
  for(const row of part.split(boundary)){
   const line=clean(row);
   for(const [field,re] of expressions){
    const m=line.match(re);
    if(m){values.set(field,[...values.get(field)||[],m[1].trim()]);break}
   }
  }
 }
 const all=(k:Field)=>values.get(k)||[];
 const one=(k:Field)=>all(k).length===1?all(k)[0]:'';
 const ref=one(kind);
 const facts:PostingFacts={kind,number:one('number'),party:one('party'),company:one('company'),
  reference:isRef(ref)?ref:'',date:'',currency:'',model:one('model'),unit:one('unit'),issue:''};
 const block=(why:string)=>({...facts,issue:why});
 if(raw.length>20000)return block('资料过长，请按一笔回款或一批发货拆分核对');
 if(/作废|冲正|已撤销|退款|退货|已取消|已退回|voided|reversed|refund|cancelled/i.test(text))return block('资料含作废、撤销或退回信息，请查看原件');
 if(kind==='receipt'){
  if(/转出金额|支出金额|付款金额|扣款金额|转账支出|未到账|到账失败|汇出汇款|outgoing transfer|debit amount/i.test(text)
   ||all('direction').length&&!/^(收入|收|收款|转入|入账|收款入账|incoming|inbound|credit|in)$/i.test(one('direction')))
   return block('不能确定是收款，请核对收支方向');
  if(all('status').length&&!/^(已到账|到账|已入账|已收款|交易成功|成功|入账成功|到账成功|completed|received|success|settled)$/i.test(one('status')))
   return block('收款状态待核实，请查看银行原件');
 }
 if(all('shipment').length&&all('receipt').length)return block('同时有流水号和运单号，请分开核对');
 if(!facts.reference)return block(kind==='receipt'?'需要唯一的流水号或回单号，不能按金额认定同一笔':'需要唯一的运单号，不能按数量认定同一批');
 if(!facts.number||!facts.party||all('company').length>1)return block('请核对原件中的订单号、客户和我方公司');
 const when=kind==='receipt'?'paidAt':'shippedAt';
 if(all(when).length&&!(facts.date=day(one(when))))return block('记录日期不明确，请查看原件');
 if(kind==='receipt'){
  const m=one('amount').match(/^([a-z]{3}|人民币|美元|欧元|英镑|港元|港币|日元|€|[$¥])?\s*(\d[\d,.]*)\s*([a-z]{3}|人民币|美元|欧元|英镑|港元|港币|日元|元|€)?$/i);
  if(!m)return block('需要一项明确的到账金额，请查看原件');
  try{facts.amount=cents(m[2])}catch{return block('金额格式待核对，请查看原件')}
  const unit=m[1]||'';
  const stated=[...all('currency'),...(!/^[¥$]$/.test(unit)&&unit?[unit]:[]),...(m[3]?[m[3]]:[])].map(code);
  const cur=stated[0];
  if(!cur||new Set(stated).size!==1||unit==='$'&&!['USD','HKD','AUD','CAD','SGD','NZD'].includes(cur)
    ||unit==='¥'&&!['CNY','JPY'].includes(cur))return block('币种缺失或不一致，请查看原件');
  facts.currency=cur;
 }else{
  const qty=one('quantity').match(/^(\d+)\s*([a-z]+|[\u4e00-\u9fff]{1,4})?$/i);
  if(!qty||Number(qty[1])<1||Number(qty[1])>1e7||!facts.model)
   return block('请按单个型号和本批实际发货数量核对');
  const unit=qty[2]||facts.unit;
  if(!unit||all('unit').length>1||facts.unit&&norm(facts.unit)!==norm(unit))return block('数量单位缺失或不一致，请查看原件');
  facts.quantity=Number(qty[1]);facts.unit=unit;
 }
 return facts;
}
type Hit={order:PostingOrder;entry:Transfer|Shipment};
function add<T>(index:Map<string,T[]>,key:string,value:T){
 const list=index.get(key);
 if(list)list.push(value);else index.set(key,[value]);
}
const key=(kind:PostingKind,ref:string)=>kind+':'+norm(ref);
export function postingIndex(orders:PostingOrder[],docs:PostingSource[]){
 const sales=new Map<string,PostingOrder[]>(),records=new Map<string,Hit[]>(),copies=new Map<string,number>();
 for(const order of orders){
  if(order.kind!=='销售')continue;
  add(sales,norm(order.number),order);
  for(const entry of order.transfers||[])if(entry.reference)add(records,key('receipt',entry.reference),{order,entry});
  for(const entry of order.shipments||[])if(entry.tracking)add(records,key('shipment',entry.tracking),{order,entry});
 }
 for(const {posting:p} of docs)if(p?.reference){
  const id=key(p.kind,p.reference);copies.set(id,(copies.get(id)||0)+1);
 }
 return {sales,records,copies};
}
export function checkPosting(doc:PostingSource,index:ReturnType<typeof postingIndex>):PostingResult|undefined{
 const p=doc.posting;
 if(!p)return;
 const receipt=p.kind==='receipt',label=receipt?'流水号':'运单号',id=key(p.kind,p.reference);
 const count=index.copies.get(id)||0;
 const pending=(note:string,title='暂不能核对'):PostingResult=>({state:'pending',title,note});
 if(doc.partial||doc.multi)return pending('资料不完整或包含多单，请拆开后重新核对');
 const issue=doc.intakeIssue||documentIssue(doc.name||'');
 if(issue&&issue!=='非明确销售订单，请单独核对')return pending(issue);
 if(p.issue)return pending(p.issue);
 if(norm(p.number)!==norm(doc.number)||norm(p.party)!==norm(doc.party))return pending('订单或客户识别有歧义，请查看原件');
 const orders=index.sales.get(norm(p.number))||[];
 if(orders.length!==1)return pending(orders.length?'存在多笔同号订单，请先核对归属':'未找到这个订单号，请核对销售台账');
 const order=orders[0];
 if(norm(order.party)!==norm(p.party)||p.company&&norm(order.company)!==norm(p.company))
  return pending('客户或我方公司与台账不同，请先核对归属');
 if(order.delivery==='已取消')return pending('这笔订单已取消，请先核对订单状态');
 const hits=index.records.get(id)||[],active=hits.filter(h=>!h.entry.voidReason);
 if(!active.length){
  if(hits.some(h=>h.order.id===order.id))return pending('作废记录不参与比对，请核对冲销情况','仅找到已作废记录');
  return pending('请核对原件和登记记录，勿重复登记','未找到对应'+label);
 }
 if(active.length>1)return pending('有多条有效记录使用此'+label+'，请按原件逐条核对','台账编号重复');
 const hit=active[0],entry=hit.entry;
 if(hit.order.id!==order.id)return pending('此'+label+'已用于其他订单，请先核对归属');
 if(count>1)return {state:'pending',title:'资料编号重复',note:'同一'+label+'有 '+count+' 份资料，请先确认是否重复，勿重复登记',duplicate:count};
 const record={record:entry.id,date:entry.date};
 if(p.date&&(!entry.date||!decisionDate(entry.date)))return pending('台账没有可靠日期，请核对原件');
 if(p.date&&p.date!==entry.date)return {...record,state:'different',title:receipt?'到账日期不一致':'发货日期不一致',
  source:p.date,ledger:entry.date,note:'请确认登记日期和原件日期是否应当一致'};
 if(receipt&&'cents' in entry&&p.amount!==undefined){
  if(norm(order.currency)!==p.currency)return pending('原件和台账币种不同，请先核对币种');
  if(!Number.isSafeInteger(entry.cents)||entry.cents<=0)return pending('台账金额待核对');
  const delta=p.amount-entry.cents,prefix=p.currency+' ';
  return {...record,state:delta?'different':'match',title:delta?'本笔金额不一致':'流水号与金额相符',
   source:prefix+money(p.amount),ledger:prefix+money(entry.cents),
   delta:delta?'原件比登记'+(delta>0?'多 ':'少 ')+prefix+money(Math.abs(delta)):undefined,
   note:'仅比对这一笔登记，实际到账请核对银行原件'};
 }
 if(!receipt&&'items' in entry&&p.quantity!==undefined){
  if(entry.items.length!==1)return pending('同一运单包含多个明细，请逐行核对');
  const [item]=entry.items;
  const lines=(order.lines||[]).filter(l=>l.id===item.line);
  if(lines.length!==1||!Number.isSafeInteger(item.quantity)||item.quantity<1)return pending('未找到可靠的发货明细');
  const [line]=lines;
  if(norm(line.model)!==norm(p.model))return {...record,state:'different',title:'本批型号不一致',
   source:p.model,ledger:line.model||'未填写',note:'请确认这一批货对应的产品，暂不比较数量'};
  if(norm(line.unit)!==norm(p.unit))return pending('原件和台账的数量单位不同，请先核对单位');
  const delta=p.quantity-item.quantity;
  return {...record,state:delta?'different':'match',title:delta?'本批数量不一致':'运单号与本批数量相符',
   source:p.quantity+p.unit,ledger:item.quantity+line.unit,
   delta:delta?'原件比登记'+(delta>0?'多 ':'少 ')+Math.abs(delta)+p.unit:undefined,
   note:'仅比对这个运单的登记数量，签收情况请查看物流记录'};
 }
 return pending('登记记录缺少可比对的明细');
}
