import {cents,money} from '../../src/core/trade-types';
import {ymd} from '../../src/core/calendar';
import {decisionDate} from '../../src/core/decision';
import {readLabelledOrder} from '../../src/core/order-batch';
import {summarizeDocument} from '../../src/core/order-summary';

const units='千克|公斤|件|台|套|个|箱|只|张|吨|米|支|对|双|包|片|条|组|卷|PCS?|SETS?|KG|UNITS?';
const prefix='(?:CNY|USD|EUR|GBP|HKD|JPY|RMB|人民币|美元|欧元|[¥￥$€])?';
const unsafeQuantity=new RegExp('(?:\\d+[.,]\\d+|\\d+\\s*[-–—~至到/]\\s*\\d+)\\s*(?:'+units+')','i');
const unsafeLabel=/(?:数量|qty|quantity|[×*])\s*[:=]?\s*\d+\s*(?:[-–—~至到/.,]\s*\d+|%)/i;
const unsafePrice=/(?:每[件台套个箱只张吨米支对双包片条组卷]|@|单价|运费|定金|首付[款]?|尾款|总价|总额|合计|unit price)\s*[:=]?\s*(?:[a-z]{3}|[¥$€])?\s*[\d.]+\s*(?:[-–—~至到/,]\s*\d+|%|[万千百])/i;
const nonOrder=new Set(['发票','报价','回款凭证','发货资料']);

// Explicit document terms take precedence over conversational or AI suggestions.
// Ambiguous numbers must not become a smaller, plausible-looking order.
export function parseOrder(sourceText:string,company:string,ai:Record<string,string>={}){
 const raw=sourceText.normalize('NFKC').trim();
 const text=raw.replace(/(?<![\d.,])\d{1,3}(?:,\d{3})+(?![\d,])/g,n=>n.replaceAll(',',''));
 const issues=new Set<string>();
 const {fields:f}=readLabelledOrder({raw},issues,new Set());
 const summaryDoc=summarizeDocument(raw);
 const get=(re:RegExp)=>text.match(re)?.[1]?.trim()||'';
 const val=(keys:string)=>get(new RegExp('(?:'+keys+') *[:=]? *([^\\s,;。|]+)','i'));
 const amount=(keys:string)=>get(new RegExp('(?:'+keys+') *[:=]? *'+prefix+' *([\\d.]+)','i'));
 const number=f.number||summaryDoc.number||val('(?<!物流|快递|客户|运|订|回|采购)单号')||ai.number||'';
 const conversational=/^(?:customer|buyer)\b/i.test(text)?'':get(/^([^\s,;:]{1,40}?)(?:要了?|订了?|下单|买了?|[, ])/u);
 const party=f.party?.split(/,| (?:型号|数量|单价|合计|订单|联系人)/)[0]||summaryDoc.party||ai.party||conversational;
 if(summaryDoc.multi)issues.add('客户或订单归属待核对');
 const codes=new Set([...text.matchAll(/(?<![a-z])(USD|CNY|EUR|GBP|HKD|JPY|AUD|CAD|SGD|NZD|RMB)(?![a-z])/ig)].map(m=>m[1].toUpperCase().replace('RMB','CNY')));
 for(const [key,value] of [['美元','USD'],['欧元','EUR'],['€','EUR'],['人民币','CNY'],['日元','JPY'],['港元','HKD'],['港币','HKD'],['英镑','GBP']])
  if(text.includes(key))codes.add(value);
 if(f.currency)codes.add(f.currency);
 const statedCurrency=f.currency||Array.from(codes)[0]||val('币种').toUpperCase();
 const currency=statedCurrency||ai.currency||'CNY';
 const sale={prefix:'XS',freight:f.freight||amount('运费|物流费')||ai.freight||'0',deposit:f.deposit||amount('首付款?|定金|订金|预付款?')||ai.deposit||'0',
  shipBy:f.shipBy||val('预计发货日期|预计发货|交期')||ai.shipBy||'',
  closedAt:f.closedAt||get(/成交(?:时间)?\s*:?\s*(\d{4}-\d\d-\d\d[ T]\d\d:\d\d)/).replace(' ','T'),
  customerPO:f.po||val('客户单号|客户订单号')};
 const lines=text.split(/\r?\n/).filter(row=>row.includes('\t')&&!/^(?:型号|产品型号|model|sku)\t(?:数量|qty|quantity)\t/i.test(row)).map(row=>{
  const [model,quantity,price,unit='']=row.split('\t').map(v=>v.trim());return {model,quantity,price,unit,spec:''};
 });
 if(!lines.length&&!f.model&&!f.qty&&!f.price){
  const pairs=text.matchAll(new RegExp('([A-Za-z0-9][\\w./-]*)\\s*[×xX* ]\\s*(\\d+)\\s*('+units+')?\\s*[, ]*\\s*(?:单价|每(?:'+units+')|@|[×*])\\s*[:=]?\\s*'+prefix+'\\s*([\\d.]+)','gi'));
  for(const [,model,quantity,unit,price] of pairs)lines.push({model,quantity,price,unit:unit||'',spec:''});
 }
 if(!lines.length){
  const count=text.match(new RegExp('(?<![\\d.,])(\\d+)\\s*('+units+')','i'));
  const model=f.model||val('产品型号|型号|品名')||get(new RegExp('\\d+\\s*(?:'+units+')\\s*([A-Za-z][\\w./-]*)','i'))||get(/([A-Za-z][\w./-]*)\s*[×* ]\s*\d+/)||ai.products||'';
  lines.push({model,quantity:f.qty||amount('数量')||count?.[1]||get(/[×*]\s*(\d+)/)||ai.quantity||'',
   unit:f.unit||count?.[2]||ai.unit||'',price:f.price||amount('单价|每(?:'+units+')|@')||ai.price||'',spec:f.spec||''});
 }
 const input={kind:'销售',company:f.company||val('我方公司|本公司')||ai.company||company,party,number,owner:f.owner||val('业务员|销售员')||ai.owner||'',
  currency,date:f.date||get(/下单日期\s*:?\s*(\d{4}-\d\d-\d\d)/)||ai.date||ymd(),due:f.due||ai.due||'',sourceText,sale,lines};
 if(nonOrder.has(summaryDoc.type))issues.add(summaryDoc.type+'需单独核对');
 if(!party||/^(单号|型号|数量|订单|运费|我方公司|单价|业务员|产品|首付|销售订单|order|model|sku|qty|unit price)/i.test(party)||party.includes(':'))issues.add('客户');
 if(text.split(/\r?\n/).some(row=>row.includes('\t')&&row.split('\t').length>4))issues.add('请只复制型号、数量、单价和可选单位');
 if(!input.company)issues.add('我方公司');
 if(!decisionDate(input.date)||[sale.shipBy,input.due].some(d=>d&&(!decisionDate(d)||d<input.date)))issues.add('下单日、交期或回款日');
 if(lines.some(l=>!l.model))issues.add('型号');
 if(unsafeQuantity.test(text)||unsafeLabel.test(text))issues.add('数量含小数或区间，请确认整数件数');
 if(lines.length>100||lines.some(l=>!/^\d+$/.test(l.quantity)||+l.quantity<1||+l.quantity>10000000))issues.add('数量');
 if(lines.some(l=>!l.price))issues.add('单价');
 if(unsafePrice.test(text))issues.add('金额或比例待核对');
 if((text.match(/(?:单价|每[件台套个箱只张吨米支对双包片条组卷]|unit price)/ig)||[]).length>lines.length||
    (text.match(/(?:数量|qty|quantity)\s*[:=]?\s*\d/ig)||[]).length>lines.length)issues.add('多项报价，请拆分或粘贴表格');
 if(codes.size>1||!/^[A-Z]{3}$/.test(currency))issues.add('币种不一致或无效');
 if((text.includes('$')&&!['USD','HKD','AUD','CAD','SGD','NZD'].includes(statedCurrency))||
   (text.includes('¥')&&!['CNY','JPY'].includes(statedCurrency)&&!(/人民币|\d\s*元/.test(text)&&currency==='CNY')))issues.add('请写明币种');
 let summary='';
 try{
  const total=lines.reduce((s,l)=>s+cents(l.price)*Number(l.quantity),cents(sale.freight,true)),balance=total-cents(sale.deposit,true);
  const stated=f.total||amount('合计金额|订单总额|合计|总价|总金额|总计')||ai.sourceTotal,tail=f.tail||amount('尾款');
  if(!Number.isSafeInteger(total)||total<=0||total>99999999999999||balance<0||(stated&&cents(stated,true)!==total)||(tail&&cents(tail,true)!==balance))issues.add('总价或尾款不符');
  if(!issues.size||[...issues].every(x=>x==='我方公司'||x==='客户'))
   summary=currency+' '+money(total)+' · 运费 '+sale.freight+' · 约定首付 '+sale.deposit+' · 尾款 '+money(balance);
 }catch{if(!issues.has('单价'))issues.add('金额格式')}
 return {input,issues:[...issues],summary};
}
