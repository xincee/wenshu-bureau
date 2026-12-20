import {decisionDate} from './decision';
import {summarizeDocument} from './order-summary';
import {sha256Hex} from './projects';
import {cents,money} from './trade-types';
import {documentIssue} from './intake-columns';

export type BatchDefaults={company:string;currency:string;unit:string;date:string};
export type BatchSource={
 name:string;hash:string;raw:string;table:boolean;ocr:boolean;partial:boolean;multi:boolean;
 sheet?:string;addresses?:string[];origin?:string;intakeIssue?:string;
};
export type BatchGroup={key:string;sources:BatchSource[];linked:boolean};
export type ExistingOrder={kind:string;number:string;party:string;company:string};
export type NewLine={model:string;spec:string;quantity:string;unit:string;price:string};
export type BatchOrder={
 kind:'销售';number:string;company:string;party:string;owner:string;date:string;due:string;
 currency:string;lines:NewLine[];sale:{prefix:'XS';freight:string;deposit:string;shipBy:string;closedAt:string;customerPO:string};
 sourceText:string;
};
export type BatchRow={
 key:string;number:string;party:string;issues:string[];warnings:string[];sourceNames:string[];
 candidate?:BatchOrder;total?:number;confirmIndividually:boolean;existing:boolean;
};
const labels:Record<string,string>={
 订单号:'number',订单编号:'number',订单号码:'number',销售单号:'number',合同编号:'number',合同号:'number',
 'order no':'number','order no.':'number','order number':'number','order id':'number',
 客户:'party',客户名:'party',客户名称:'party',购货单位:'party',买方:'party',buyer:'party',customer:'party','customer name':'party',
 我方公司:'company',本公司:'company',签约公司:'company',公司:'company',业务员:'owner',销售员:'owner',跟单员:'owner',负责人:'owner',
 下单日期:'date',订单日期:'date',签约日期:'date','order date':'date',回款到期日:'due',
 预计发货日期:'shipBy',交期:'shipBy',交货日期:'shipBy','ship by':'shipBy',成交时间:'closedAt',
 客户采购单号:'po',客户采购订单号:'po',客户订单号:'po',客户单号:'po','buyer po':'po','customer po':'po',
 型号:'model',产品型号:'model',品名:'model',产品:'model',商品型号:'model',sku:'model',model:'model',
 规格:'spec',规格型号:'spec',spec:'spec',数量:'qty',qty:'qty',quantity:'qty',计量单位:'unit',单位:'unit',unit:'unit',
 币种:'currency',货币:'currency',结算币种:'currency',currency:'currency',
 单价:'price','unit price':'price',运费:'freight',freight:'freight',
 定金:'deposit',订金:'deposit',首付:'deposit',首付款:'deposit',预付款:'deposit',约定预付款:'deposit',deposit:'deposit',
 订单总额:'total',合计:'total',总计:'total',合计金额:'total',总价:'total',总金额:'total',价税合计:'total','grand total':'total',total:'total',
 尾款:'tail',约定尾款:'tail',
};
const knownCurrency:Record<string,string>={'人民币':'CNY','美元':'USD','英镑':'GBP','欧元':'EUR','港币':'HKD','港元':'HKD','日元':'JPY','RMB':'CNY','€':'EUR','元':'CNY'};
const numericLabels=new Set(['total','tail','freight','deposit','price']);
const normalize=(s:string)=>s.normalize('NFKC').trim().replace(/[ \t]+/g,' ');
const same=(s:string)=>normalize(s).toUpperCase();
const linesOf=(raw:string)=>raw.split(/\r?\n/);
const decimal=(n:number)=>money(n).replaceAll(',','');
const short=(v:unknown,n:number):v is string=>typeof v==='string'&&v.length<=n;
const unique=(s:string[])=>Array.from(new Set(s.filter(Boolean)));
const labelList=Object.keys(labels).sort((a,b)=>b.length-a.length).map(k=>k.replaceAll('.','\\.')).join('|');
const labelled=new RegExp('^('+labelList+')(?:\\s*[:=]\\s*|\\s+)(.*)$','i');
const boundaries=new RegExp('[;|\\t]|,(?=\\s*(?:'+labelList+')(?:\\s|[:=]))','i');
function date(value:string){
 const m=value.match(/^(\d{4})[年./-](\d{1,2})[月./-](\d{1,2})日?$/);
 return m&&decisionDate([m[1],m[2].padStart(2,'0'),m[3].padStart(2,'0')].join('-'))||'';
}
function currency(s:string){const k=same(s);return knownCurrency[k]||(/^[A-Z]{3}$/.test(k)?k:'')}
function readMoney(s:string){
 const hit=s.match(/^(?:([A-Za-z]{3}|人民币|美元|欧元|港元|港币|英镑|日元|[¥$€])\s*)?([0-9][0-9,.]*)(?:\s*([A-Za-z]{3}|人民币|美元|欧元|港元|港币|英镑|日元|元|€))?$/);
 if(!hit)return;
 const markers=[hit[1],hit[3]].filter(Boolean);
 const codes=unique(markers.map(currency));
 if(codes.length>1)return;
 try{return {amount:decimal(cents(hit[2],true)),currency:codes[0]||'',symbol:markers.find(v=>v==='¥'||v==='$')||''}}catch{return}
}
export function readLabelledOrder(source:Pick<BatchSource,'raw'> & Partial<BatchSource>,issues:Set<string>,warnings:Set<string>){
 const {raw}=source;
 const out=new Map<string,string[]>();
 const add=(key:string,value:string)=>{if(value)out.set(key,[...(out.get(key)||[]),value])};
 const evidence:string[]=[];
 const scope=source.intakeIssue||documentIssue([source.name||'',source.sheet||''].join(' '));
 if(scope)issues.add(scope);
 if(source.partial||source.multi||raw.length>20000)issues.add('资料不完整或包含多单');
 if(!raw.trim())issues.add('未识别文字');
 if(/采购订单|采购合同|供应商|退款|退款单|贷项|作废|已取消|取消订单|回单|报价单|询价单|销货退回|invoice|quotation|purchase order|发票|送货单|发货单|物流单|回款凭证|实收金额|已收款/i.test(raw))
  issues.add('非明确销售订单，请单独核对');
 if(/(?:折扣|优惠|附加费|手续费|税额|税率|含税价差|减免|discount|surcharge)/i.test(raw))issues.add('另有费用、折扣或税费');
 for(const [i,original] of linesOf(raw).entries()){
  const segments=original.normalize('NFKC').split(boundaries);
  let used=false;
  for(const segment of segments){
   const hit=normalize(segment).match(labelled);
   if(!hit)continue;
   const header=hit[1].toLowerCase(),key=labels[header];
   if((header==='customer'||header==='buyer')&&!/^(customer|buyer)\s*[:=]/i.test(normalize(segment)))continue;
   let value=hit[2].trim();
   if(!value)continue;
   used=true;
   if(numericLabels.has(key)){
    const m=readMoney(value);
    if(!m){issues.add(header+'格式待核对');continue}
    add('currency',m.currency);add('symbol',m.symbol);
    value=m.amount;
   }else if(key==='currency'){
    value=currency(value);
    if(!value)issues.add('币种无效');
   }else if(['date','due','shipBy'].includes(key)){
    value=date(value);
    if(!value)issues.add(header+'无效');
   }else if(key==='closedAt'){
    const m=value.match(/^(\S+)[ T](\d{1,2}):(\d{2})$/);
    if(!m||!date(m[1])||Number(m[2])>=24||Number(m[3])>=60){issues.add('成交时间无效');continue}
    value=date(m[1])+'T'+m[2].padStart(2,'0')+':'+m[3];
   }else if(key==='qty'){
    const m=value.match(/^(\d{1,8})\s*(千克|公斤|件|只|箱|个|台|套|张|包|米|吨|双|支|组|对|条|卷|片|PCS?|SETS?|KG|UNITS?)?$/i);
    if(!m||Number(m[1])<1||Number(m[1])>10000000){issues.add('数量或单位待核对');continue}
    value=String(Number(m[1]));if(m[2])add('unit',same(m[2]));
   }else if(key==='number'&&!/^[a-z0-9][a-z0-9./_-]{1,59}$/i.test(value))issues.add('订单号格式待核对');
   else if(key==='unit')value=same(value);
   else if(/[:=]|订单号|单价|数量|下单日期|交期/.test(value)||value.length>160)issues.add(header+'需单独核对');
   add(key,value);
  }
  if(used)evidence.push((source.table&&source.addresses?.[i]||'第 '+(i+1)+' 行')+'　'+original);
 }
 if(source.ocr)warnings.add('含图片识别，请对照原件勾选');
 if((out.get('model')||[]).length>1||(out.get('qty')||[]).length>1||(out.get('price')||[]).length>1)
  issues.add('同段有多项明细，请拆分');
 for(const [key,values] of out)if(unique(values).length>1)issues.add(key==='currency'?'币种不一致':'同字段有多种写法');
 const fields=Object.fromEntries(Array.from(out,([key,values])=>[key,values[0]]));
 return {fields,evidence};
}
function parse(source:BatchSource,issues:Set<string>,warnings:Set<string>){
 const {fields,evidence}=readLabelledOrder(source,issues,warnings);
 const {raw}=source,summary=summarizeDocument(raw);
 if(summary.multi||fields.party&&summary.party&&same(summary.party)!==same(fields.party))issues.add('客户或订单归属待核对');
 if(summary.type!=='订单'||/订单状态[:：](?!待确认\s*(?:$|\n))\S/.test(raw))issues.add('单据类型或履约状态待核对');
 if(!fields.number||summary.number&&same(summary.number)!==same(fields.number))issues.add('单号缺失或不一致');
 return {fields,evidence:['【'+source.name+'】',...evidence].join('\n')};
}
function evaluateGroup(group:BatchGroup,defaults:BatchDefaults,known:Set<string>):BatchRow{
 const issues=new Set<string>(),warnings=new Set<string>();
 if(group.linked)issues.add('关联目录也有同号资料，先核对版本');
 const parsed=group.sources.map(src=>parse(src,issues,warnings));
 const pick=(field:string,label:string,base='')=>{
  const values=unique(parsed.map(r=>r.fields[field]));
  if(values.length>1)issues.add(label+'不一致');
  if(!values.length&&base)warnings.add(label+'沿用本批设置');
  return values[0]||base;
 };
 const number=pick('number','单号'),party=pick('party','客户'),company=pick('company','公司',defaults.company.trim());
 const existing=!!number&&known.has(same(number));
 if(existing)issues.add('台账已有同号订单');
 const owner=pick('owner','业务员'),date=pick('date','下单日期',defaults.date);
 const currency=pick('currency','币种',same(defaults.currency));
 const symbol=pick('symbol','币种符号');
 if((symbol==='¥'&&!['CNY','JPY'].includes(currency))||(symbol==='$'&&!['USD','HKD','AUD','CAD','SGD','NZD'].includes(currency)))
  issues.add('符号和币种待确认');
 if(!/^[A-Z]{3}$/.test(currency))issues.add('缺少结算币种');
 if(!party||parsed.some(r=>!r.fields.party))issues.add('缺少客户');
 if(!company)issues.add('缺少我方公司');
 if(!decisionDate(date))issues.add('缺少下单日期');
 const due=pick('due','回款到期日'),shipBy=pick('shipBy','交期'),closedAt=pick('closedAt','成交时间');
 if((due&&due<date)||(shipBy&&shipBy<date))issues.add('交期或回款日早于下单日');
 const customerPO=pick('po','客户单号');
 const lines:NewLine[]=[];
 for(const {fields:f} of parsed){
  if(!f.model||!f.qty||!f.price||f.price==='0.00'){issues.add('缺少有效型号、数量或单价');continue}
  const unit=f.unit||same(defaults.unit);
  if(!unit||unit.length>20||/[\s\d,.，:]/.test(unit))issues.add('缺少有效单位');
  if(!f.unit&&unit)warnings.add('单位沿用本批设置');
  const line={model:f.model,spec:f.spec||'',quantity:f.qty,unit,price:f.price};
  const prev=lines.find(l=>same(l.model)===same(line.model)&&same(l.spec)===same(line.spec));
  if(prev){
   if(JSON.stringify(prev)!==JSON.stringify(line)||group.sources.some(s=>s.table))issues.add('同一型号有不同版本或重复表格行');
   else warnings.add('相同明细只计一次');
  }else lines.push(line);
 }
 if(lines.length>1&&(!group.sources.every(s=>s.table)||unique(group.sources.map(s=>s.hash)).length!==1||
   unique(group.sources.map(s=>s.sheet||'')).length>1))issues.add('多款产品分散在不同文件或工作表');
 const freight=pick('freight','运费'),deposit=pick('deposit','约定首付');
 if(!freight)warnings.add('未列运费，按 0');
 if(!deposit)warnings.add('未列约定首付，按 0');
 let total=0;
 try{
  total=lines.reduce((n,l)=>n+cents(l.price)*Number(l.quantity),cents(freight||'0',true));
  const upFront=cents(deposit||'0',true);
  const stated=pick('total','整单合计'),tail=pick('tail','尾款');
  if(!Number.isSafeInteger(total)||total<=0||total>99999999999999||upFront>total||stated&&cents(stated,true)!==total||
     tail&&cents(tail,true)!==total-upFront)issues.add('合计、运费或尾款不符');
 }catch{issues.add('金额格式待核对')}
 const sourceText=parsed.map(r=>r.evidence).join('\n');
 if(sourceText.length>20000)issues.add('原文摘录过长');
 const row:BatchRow={key:group.key,number,party,issues:[...issues],warnings:[...warnings],sourceNames:group.sources.map(s=>s.name),
  existing,confirmIndividually:group.sources.some(s=>s.ocr)||lines.length>1||parsed.length>1};
 if(!issues.size){
  row.candidate={kind:'销售',number,company,party,owner,date,due,currency,lines,
   sale:{prefix:'XS',freight:freight||'0',deposit:deposit||'0',shipBy,closedAt,customerPO},sourceText};
  row.total=total;
 }
 return row;
}
export function planBatch(groups:BatchGroup[],defaults:BatchDefaults,orders:ExistingOrder[]){
 if(!Array.isArray(groups)||groups.length>500||!defaults||!short(defaults.company,160)||!short(defaults.unit,20)||!short(defaults.currency,3)||!short(defaults.date,10))throw Error('请减少单据数量或核对批次设置');
 let count=0;
 const keys=new Set<string>();
 for(const g of groups){
  if(!g||!short(g.key,250)||!g.key||keys.has(g.key)||!Array.isArray(g.sources)||!g.sources.length||g.sources.length>200||
   g.sources.some(s=>!s||!short(s.name,480)||!short(s.raw,20001)||!short(s.hash,64)||!/^[a-f0-9]{64}$/.test(s.hash)||
    s.intakeIssue!==undefined&&!short(s.intakeIssue,150)||s.sheet!==undefined&&!short(s.sheet,300)||s.addresses!==undefined&&(!Array.isArray(s.addresses)||s.addresses.length>100||
      s.addresses.some(cell=>typeof cell!=='string'||!/^[A-Z]{1,4}[1-9]\d{0,7}$/.test(cell)))))
   throw Error('来源数据异常，请重新导入');
  keys.add(g.key);count+=g.sources.length;
 }
 if(count>500)throw Error('单次最多 500 条明细，请分批筛选');
 const known=new Set(orders.filter(o=>o.kind==='销售').map(o=>same(o.number)));
 const rows=groups.map(g=>evaluateGroup(g,defaults,known));
 const numbers=new Set<string>();
 for(const row of rows){
  if(!row.number)continue;
  const key=same(row.number);
  if(numbers.has(key))throw Error('同一单号存在多个分组，请先核对来源');
  numbers.add(key);
 }
 return rows;
}
export function batchSignature(rows:BatchRow[]){
 return sha256Hex(JSON.stringify(rows.map(r=>[r.key,r.candidate,r.total,r.issues,r.warnings,r.confirmIndividually])));
}
