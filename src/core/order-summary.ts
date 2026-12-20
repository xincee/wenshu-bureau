import {orderDifferences} from './order-differences';
import {cents} from './trade-types';
import {readPosting,type PostingFacts,type PostingResult} from './posting-check';
// Titles and unlabelled prose such as "Customer confirmation" must not
// become a customer name. Use exactly the same values for grouping, source
// lookup and the multiple-customer guard, including linked folders.
function documentIdentity(raw:string,text:string){
 const ids=[...text.matchAll(/(?:(?<!客户|采购)订单(?:编号|号码?)|销售单号|合同编号|合同号|(?<!customer |buyer |purchase )\border *(?:no\.?(?![a-z])|number\b|id\b|#)) *[:#=]? *([a-z0-9][a-z0-9_./-]{1,59})(?![a-z0-9_./-])/gi)].map(m=>m[1]);
 const names:string[]=[];
 const labelled=/(?:^|[ \t,;|])(?:客 *户(?: *名 *称| *名)?|购 *货 *单 *位|买 *方|customer(?: name)?|buyer)(?: *[:=] *| *\t+ *)(.+?)(?=[,;|\t]| +(?:客 *户(?:名称|名)?|型号|数量|单价|合计|订单(?:编号|号码?)?|电话|联系人|流水号|交易流水号|银行流水号|回单号|到账金额|运单号|物流单号|model|qty|tracking|transaction id|amount received)(?:[:= ]|$)|$)/gi;
 const lines=raw.normalize('NFKC').replace(/ +/g,' ').split(/[\r\n]+/);
 for(const line of lines){
  if(!/客|购|买|customer|buyer/i.test(line))continue;
  for(const [,value] of line.matchAll(labelled)){
   const name=value.trim().replace(/ +/g,' ');
   if(name&&name.length<=80)names.push(name);
  }
 }
 // Some OCR and copied rows separate a Chinese label and value with
 // whitespace. Prefer any explicit assignment in the document.
 if(!names.length)for(const line of lines){
  const hit=line.trim().match(/^(?:客户名称|客户名|客户|购货单位|买方|customer name) +([^,;|:=\t]{1,80})(?:[,;|]|$)/i);
  if(hit?.[1]?.trim())names.push(hit[1].trim());
 }
 const different=(values:string[])=>new Set(values.map(s=>s.toUpperCase())).size>1;
 return {number:ids[0]||'',party:names[0]||'',multi:different(ids)||different(names)};
}

// Only labelled values can connect documents. Never infer a payment from a quotation.
export function summarizeDocument(raw:string){
 const text=raw.normalize('NFKC').replace(/[ \t]+/g,' ').replace(/([\u4e00-\u9fff]) (?=[\u4e00-\u9fff])/g,'$1').trim();
 const pick=(re:RegExp)=>text.match(re)?.[1]?.trim()||'';
 const {number,party,multi}=documentIdentity(raw,text);
 const model=pick(/(?:产品型号|型号|model|sku) *:? *([a-z0-9][a-z0-9./_-]*)/i);
 // The ledger accepts whole quantities only. A decimal, a range or a thousands
 // separator must never be truncated into an apparently valid order quantity.
 const quantity=pick(/(?:数量|qty|quantity) *:? *(\d+)(?!\d|[.,]\d|\s*[-~至到/–—]\s*\d)/i);
 function amount(label:string){
  const raw=pick(new RegExp('(?:'+label+') *:? *(?:CNY|USD|RMB|EUR|HKD|GBP|JPY|人民币|美元|欧元|[¥$€])? *([0-9][0-9,.]*)(?![\\d.,]|\\s*(?:[-~至到/–—]\\s*\\d|%))','i')).replace(/[,。.]$/,'');
  try{cents(raw,true);return raw}catch{return ''}
 }
 const price=amount('单价|unit price'), freight=amount('运费|freight'), deposit=amount('首付款?|定金|预付款?|deposit');
 const total=amount('合计金额|订单总额|总金额|总价|价税合计|合计|grand total|\\btotal');
 const received=amount('到账金额|实收金额|汇款金额|入账金额|收款金额|回款金额|amount received');
 const bank=/银行回单|收款凭证|收款回单|转账凭证|收款金额|回款金额|到账金额|实收金额|入账金额|汇款金额|银行流水号|交易流水号|回单编号|流水号|回单号|凭证号|交易编号|交易号|transaction id|payment reference|amount received/i.test(text);
 const parcel=/运单号|物流单号|快递单号|\btracking(?: (?:no\.?|number|id))? *:|发货单|送货单|物流面单/i.test(text);
 const posting:PostingFacts|undefined=bank||parcel?readPosting(raw,bank?'receipt':'shipment'):undefined;
 const tracking=posting?.kind==='shipment'?posting.reference:'';
 const reference=posting?.kind==='receipt'?posting.reference:'';
 const deadline=pick(/(?:交期|预计发货日期|交货日期|ship by) *:? *(\d{4}[-./年]\d{1,2}[-./月]\d{1,2}日?)/i);
 const currency=pick(/(?<![a-z])(CNY|USD|EUR|GBP|HKD|JPY)(?![a-z])/i).toUpperCase()||(/美元/.test(text)?'USD':/欧元|€/.test(text)?'EUR':/港元|港币/.test(text)?'HKD':/日元/.test(text)?'JPY':/人民币|\bRMB\b|¥|\d\s*元(?!素)/i.test(text)?'CNY':'');
 const type=bank?'回款凭证':parcel?'发货资料':/发票|invoice/i.test(text)?'发票':/报价单|quotation/i.test(text)?'报价':number||model||/销售订单|sales order/i.test(text)?'订单':'其他资料';
 const guesses:Record<string,string>={};
 let check='';
 if(type==='订单'||type==='报价'){
  if(!model){
   const codes=text.split('\n').flatMap(line=>{
    const hit=line.match(/^[^:]{1,5}: *([A-Z]{1,8}[-./]?\d[\w.-]*) *\|? *$/i);
    return hit&&hit[1]!==number&&!/单号|编号|客户|物流|电话|发票|账号/.test(line)?[hit[1]]:[];
   });
   if(codes.length===1)guesses.products=codes[0];
  }
  if(!quantity)guesses.quantity=pick(/^(?:效量|数最|数童|數量|数里) *: *(\d+) *$/m);
  const qty=quantity||guesses.quantity;
  if(price&&total&&qty)try{
   const computed=cents(price)*Number(qty)+cents(freight||'0',true);
   check=Number.isSafeInteger(computed)&&computed===cents(total,true)?'金额相符':'合计与明细不符';
  }catch{check='金额格式待核对'}
 }
 const values=[['客户',party],['候选型号',guesses.products||''],['候选数量',guesses.quantity||''],['型号',model],['数量',quantity],['单价',price],['运费',freight],['约定首付',deposit],['合计',total],['流水号',reference],['凭证金额',received],['币种',currency],['交期',deadline],['运单号',tracking]].filter(([,v])=>v);
 return {number,party,multi,type,values,guesses,check,summary:values.map(([k,v])=>k+' '+v).join(' · ')||text.slice(0,100),text,...posting&&{posting}};
}
export function groupDocuments<T extends {number:string;party:string;values:string[][]}>(docs:T[]){
 const map=new Map<string,T[]>();
 docs.forEach((d,i)=>{
  const key=d.number?'id:'+d.number.toUpperCase():'single:'+i;
  if(!map.has(key))map.set(key,[]);
  map.get(key)!.push(d);
 });
 return [...map.values()].map(items=>{
  const differences=orderDifferences(items);
  const conflicts=[...new Set(differences.map(d=>d.label))];
  return {items,number:items[0].number,conflicts,differences};
 });
}

// Resolve against the current source. A repeated or outdated value has no unique anchor.
export function orderEvidence(raw:string,key:string,value:string){
 const matches:{line:number;quote:string}[]=[];
 const normalized=raw.slice(0,20000);
 normalized.split(/\r?\n/).forEach((quote,index)=>{
  if(!quote.trim()||!quote.normalize('NFKC').toUpperCase().includes(value.toUpperCase()))return;
  const row=summarizeDocument(quote);
  if(key==='订单号'?row.number===value:row.values.some(([label,v])=>label===key&&v===value))
    matches.push({line:index+1,quote});
 });
 return matches;
}

type Summary=ReturnType<typeof summarizeDocument>;
export function reviewLabels(items:(Omit<Summary,'text'>&{intakeIssue?:string;columns?:unknown;reconciliation?:PostingResult})[],conflicts:string[]){
 const labels=new Set(conflicts.map(k=>k+'不一致'));
 for(const d of items){
  if(d.columns){labels.add('请先选列');continue}
  if(d.intakeIssue&&(!d.posting||d.intakeIssue!=='非明确销售订单，请单独核对'))labels.add(d.intakeIssue);
  if(!d.number)labels.add('单号缺失');
  if(!d.summary)labels.add('未识别文字');
  if(d.check&&d.check!=='金额相符')labels.add(d.check);
  if(d.guesses.products||d.guesses.quantity)labels.add('候选字段');
  if(d.reconciliation&&d.reconciliation.state!=='match')labels.add(d.reconciliation.title);
  else if(d.type==='回款凭证')labels.add('到账待核实');
  if(d.type==='订单'&&!d.party)labels.add('客户待核实');
 }
 return [...labels];
}
