import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {ymd} from './calendar';
import type {Store} from './store';
import {archiveForm,readForm,latestSignedForm} from './form-archive';
import {newForm,paymentSpec,companyRoles,type Company} from './company-form';
import {orderFields,followStages,type FollowUp,cents,fileKinds,saleAmounts,emptySale,type OrderInput,type TradeOrder,type TradeView,type TradeFile,type PayRequest,type Transfer,type FileKind} from './trade-types';

const prefix='trade:order:';
const clean=(x:unknown,max=200)=>String(x??'').trim().slice(0,max);
export function readOrder(store:Store,id:string):TradeOrder {
  const raw=store.getKv(prefix+id);
  if(!raw) throw Error('台账记录不存在');
  return JSON.parse(raw);
}
function save(store:Store,order:TradeOrder) {
  order.revision++;
  store.setKv(prefix+order.id,JSON.stringify(order));store.save();return order;
}
function dateValue(s:string,optional=false) {
  if(!s && optional)return '';
  const d=new Date(s+'T12:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||Number.isNaN(+d)||d.toISOString().slice(0,10)!==s)throw Error('请选择有效日期');
  return s;
}
export function tradeView(store:Store,order:TradeOrder):TradeView {
  const total=cents(order.amount,true),posted=order.transfers.filter(t=>!t.voidReason);
  const paid=posted.reduce((n,t)=>n+t.cents,0);
  const requests=order.requests.map(req=>{
    const {entry,form}=latestSignedForm(store,req.key);
    const signed=(form.approvals||[]).map(a=>a.role);
    const remaining=req.cents-posted.filter(t=>t.requestId===req.id).reduce((n,t)=>n+t.cents,0);
    const status=req.returned?'已退回':remaining===0?'已付款':remaining<req.cents?'部分付款':req.required.every(r=>signed.includes(r))?'待付款':'审批中';
    return {...req,key:entry.key,remaining,signed,status};
  });
  const pending=requests.filter(r=>!r.returned).reduce((n,r)=>n+r.remaining,0);
  return {...order,requests,total,paid,pending,balance:total-paid,available:total-paid-pending};
}
export function tradeList(store:Store) {
  return store.all<{v:string}>("SELECT v FROM kv WHERE k LIKE 'trade:order:%' ORDER BY json_extract(v,'$.date') DESC,rowid DESC").map(x=>tradeView(store,JSON.parse(x.v)));
}
export function saveOrder(store:Store,input:OrderInput,id?:string,revision?:number) {
  const old=id?readOrder(store,id):null;
  if(old && old.revision!==revision)throw Error('记录已更新，请刷新后再保存');
  const sale=input.kind==='销售'&&input.sale?{...emptySale,...input.sale}:undefined;
  const amount=sale?(saleAmounts(sale).total/100).toFixed(2):input.amount;
  const values:OrderInput={kind:input.kind,company:clean(input.company),party:clean(input.party),number:clean(input.number),currency:clean(input.currency).toUpperCase(),sale,sourceText:clean(input.sourceText,20000),amount:(cents(amount,!!sale)/100).toFixed(2),
    date:dateValue(input.date),due:dateValue(input.due,true),owner:clean(input.owner),products:clean(input.products,2000),delivery:clean(input.delivery),note:clean(input.note,2000),bank:clean(input.bank),account:clean(input.account),projectId:input.projectId};
  if(sale){
    for(const [field,label] of orderFields){
      const value=sale[field];
      if(value===undefined)continue;
      if(typeof value!=='string'||value.length>200)throw Error(label+'最多 200 字');
      sale[field]=value.trim();
      if((field==='closedAt'||field==='shippedAt') && value){
        if(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))throw Error(label+'格式无效');
        dateValue(value.slice(0,10));
      }
    }
    if(sale.shippedAt && sale.closedAt && sale.shippedAt<sale.closedAt)throw Error('发货时间早于成交时间，请核对');
    if(sale.shippedAt && values.delivery!=='已完成') values.delivery='已出货';
    dateValue(sale.confirmed,true);dateValue(sale.shipBy,true);
    sale.platform=clean(sale.platform);sale.prefix=clean(sale.prefix,20).toUpperCase();
    if(!values.number){
      if(!/^[A-Z0-9]{1,12}$/.test(sale.prefix))throw Error('自动编号前缀请使用 1 至 12 位字母或数字');
      const prefix=sale.prefix+'-'+values.date.slice(2,7).replace('-','')+'-';
      const numbers=store.all<{n:string}>("SELECT json_extract(v,'$.number') AS n FROM kv WHERE k LIKE 'trade:order:%' AND json_extract(v,'$.company')=? AND json_extract(v,'$.kind')='销售'",[values.company]);
      let seq=0;for(const {n} of numbers) if(n.startsWith(prefix))seq=Math.max(seq,Number(n.slice(prefix.length).match(/^\d+/)?.[0]||0));
      values.number=prefix+String(seq+1).padStart(2,'0')+({锻造:'D',铸造:'Z'}[sale.process]||'')+({仅画图:'-图',客诉补发:'-补'}[sale.purpose]||'');
    }
  }
  if(!['销售','采购'].includes(values.kind)||!values.party||!values.company||!values.number||!/^[A-Z]{3}$/.test(values.currency))throw Error('请填写公司、往来单位、单号和三位币种代码');
  if(old && (values.kind!==old.kind || (old.transfers.length+old.requests.length>0 && ['company','party','currency','number'].some(k=>values[k as keyof OrderInput]!==old[k as keyof OrderInput]))))throw Error('已有流水或申请，不能变更单号、公司、往来方或币种');
  const duplicate=store.get("SELECT k FROM kv WHERE k LIKE 'trade:order:%' AND k<>? AND json_extract(v,'$.kind')=? AND json_extract(v,'$.company')=? AND lower(json_extract(v,'$.number'))=lower(?)",[prefix+(id||''),values.kind,values.company,values.number]);
  if(duplicate) throw Error('该公司已有相同单号');
  const order={...(old||{id:randomUUID(),revision:0,files:[],transfers:[],requests:[]}),...values};
  if(tradeView(store,order).available<0)throw Error('合同金额不能低于实际收付款与已占用金额');
  return save(store,order).id;
}
export function postTransfer(store:Store,id:string,input:{token:string;date:string;amount:string;note:string;reference:string;fileId:string;requestId?:string}) {
  const order=readOrder(store,id),view=tradeView(store,order);
  if(!input.token || !input.reference.trim())throw Error('请填写回单号或流水凭据编号');
  const t:Transfer={id:clean(input.token),date:dateValue(input.date),cents:cents(input.amount),reference:clean(input.reference),note:clean(input.note,1000),fileId:clean(input.fileId),requestId:clean(input.requestId)};
  const prior=order.transfers.find(x=>x.id===t.id);
  if(prior){if(JSON.stringify(prior)===JSON.stringify(t))return;throw Error('请刷新后重试');}
  if(t.fileId&&!order.files.some(f=>f.id===t.fileId))throw Error('所选回单不存在');
  if(order.transfers.some(x=>!x.voidReason&&x.reference===t.reference))throw Error('该单据已登记相同回单号');
  if(order.kind==='采购'){
    const r=view.requests.find(x=>x.id===t.requestId);
    if(!r || !['待付款','部分付款'].includes(r.status))throw Error('请先完成此笔付款申请的签批');
    if(t.cents>r.remaining)throw Error('付款金额超过本次申请的剩余额度');
  } else if(t.requestId || t.cents>view.balance)throw Error('回款超过该订单的未收金额');
  order.transfers.push(t);save(store,order);
}
export function voidTransfer(store:Store,id:string,token:string,reason:string) {
  const order=readOrder(store,id),t=order.transfers.find(x=>x.id===token);
  if(!t || !clean(reason))throw Error('请填写冲销原因');
  if(t.voidReason)return;
  t.voidReason=clean(reason);save(store,order);
}
export function returnRequest(store:Store,id:string,requestId:string,reason:string) {
  const order=readOrder(store,id),r=order.requests.find(x=>x.id===requestId);
  if(!r||!clean(reason)||order.transfers.some(t=>t.requestId===requestId&&!t.voidReason))throw Error('请填写退回项目和原因；已有实际付款的申请不能退回');
  if(r.returned)return;
  r.returned=clean(reason,1000);save(store,order);
}
export async function createRequest(store:Store,root:string,id:string,input:{amount:string;reason:string;previous?:string;token:string},company:Company) {
  const order=readOrder(store,id),v=tradeView(store,order),n=cents(input.amount);
  if(order.kind!=='采购'||!clean(input.reason)||!input.token)throw Error('请填写付款事由');
  const prev=order.requests.find(x=>x.id===input.token);if(prev)return prev.key;
  if(n>v.available)throw Error('本次申请超过可用余额，尚在审批或待付的金额已计入占用');
  if(input.previous&&!order.requests.some(r=>r.id===input.previous&&r.returned))throw Error('原退回记录不存在');
  const form=newForm(paymentSpec,company,randomUUID());
  const values:Record<string,string>={'币别':v.currency,'收款单位':v.party,'开户行':v.bank||'','银行账号':v.account||'','申请日期':ymd(),'应付总金额':v.amount,'前期累计已付金额':(v.paid/100).toFixed(2),'付款事由':input.reason,'货款所属期':v.date.slice(0,7)};
  form.values=form.fields.map(k=>values[k]||'');form.rows=[[(n/100).toFixed(2)]];
  const {entry}=await archiveForm(store,root,form,'草稿');
  const latest=readOrder(store,id);
  const same=latest.requests.find(x=>x.id===input.token);if(same)return same.key;
  if(latest.revision!==order.revision)throw Error('台账刚刚更新，请重新核对余额后提交');
  const request:PayRequest={id:input.token,key:entry.key,cents:n,reason:clean(input.reason,1000),date:ymd(),required:[...companyRoles(company)],files:order.files.map(f=>f.id),previous:input.previous};
  latest.requests.push(request);store.setKv('trade:form-link:'+form.id,JSON.stringify({id,requestId:request.id}));save(store,latest);return entry.key;
}
export const attachmentExts=['pdf','docx','xlsx','txt','csv','tsv','md','jpg','jpeg','png','webp','xml','ofd'];
export function inspectTradeFile(name:string,text:string):Pick<TradeFile,'kind'|'party'|'amount'|'docNo'|'quantity'|'item'|'currency'|'unitPrice'|'unit'> {
  const classify=(s:string):FileKind|undefined=>/回单|回执|水单/.test(s)?'银行回单':/入库|收货/.test(s)?'入库单':/送货|发货/.test(s)?'送货单':/对账/.test(s)?'对账单':/发票|invoice/i.test(s)?'发票':/合同|订单|采购单|purchase order/i.test(s)?'合同或订单':undefined;
  const field=(re:RegExp)=>clean(text.match(re)?.[1]||'');
  const raw=field(/(?:价税合计[（(]小写[）)]|合计金额|应付总金额|合同总额|总金额|金额合计|金额)\s*[：:]\s*[￥¥]?\s*([\d,]+(?:\.\d{1,2})?)/);
  let amount='';try {if(raw)amount=(cents(raw,true)/100).toFixed(2);}catch{}
  const currency=field(/(?:币别|币种)\s*[：:]\s*(人民币|CNY|USD|EUR|HKD|GBP)/i).toUpperCase();
  const itemCount=(text.match(/(?:物料编码|产品型号|商品编码)\s*[：:]/g)||[]).length;
  const qtyCount=(text.match(/数量\s*[：:]/g)||[]).length;
  let unitPrice='';const price=field(/(?:^|[\n，；;])\s*单价\s*[：:]\s*[￥¥]?\s*([\d,]+(?:\.\d+)?)/);
  try{if(price && itemCount===1)unitPrice=(cents(price,true)/100).toFixed(2);}catch{/* Ambiguous price needs review. */}
  return {unitPrice,unit:field(/(?:计量单位|数量单位)\s*[：:]\s*([^\r\n，；;]+)/),kind:classify(name)||classify(text.slice(0,100))||'其他',amount,currency:currency==='人民币'?'CNY':currency,
    docNo:field(/(?:发票号码|发票号|合同编号|订单编号|订单号|单据编号|回单号)\s*[：:]\s*([A-Za-z0-9_.-]+)/),
    party:field(/(?:供应商|销售方名称|购货单位|客户名称)\s*[：:]\s*([^\r\n，,；;]+)/),
    item:itemCount===1&&qtyCount===1?field(/(?:物料编码|产品型号|商品编码)\s*[：:]\s*([A-Za-z0-9_.-]+)/):'',quantity:field(/(?:入库数量|开票数量|数量)\s*[：:]\s*(\d+(?:\.\d+)?)/)};
}
export function tradeFilePath(root:string,file:TradeFile) {
  return path.join(root,'业务台账附件',file.hash+path.extname(file.name).toLowerCase());
}
export async function attachTradeFile(store:Store,root:string,id:string,filePath:string,readText:(file:string,ext:string)=>Promise<string>){
  readOrder(store,id);
  const ext=path.extname(filePath).slice(1).toLowerCase();
  if(!attachmentExts.includes(ext))throw Error('此格式不支持作为台账附件');
  if((await fs.promises.stat(filePath)).size>40*1024*1024)throw Error('单个附件上限 40 MB');
  const bytes=await fs.promises.readFile(filePath),hash=createHash('sha256').update(bytes).digest('hex');
  const name=path.basename(filePath);
  const dest=tradeFilePath(root,{name,hash} as TradeFile);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  if(!fs.existsSync(dest)){
    const tmp=dest+'.'+randomUUID()+'.tmp';
    try{fs.writeFileSync(tmp,bytes);fs.renameSync(tmp,dest);}finally{fs.rmSync(tmp,{force:true});}
  }
  let text='';try{text=(await readText(dest,ext)).slice(0,12000);}catch{/* Keep the original available for manual verification. */}
  const order=readOrder(store,id);
  const existing=order.files.find(f=>f.hash===hash);if(existing)return existing.id;
  const file={id:randomUUID(),name,hash,text,...inspectTradeFile(name,text)};
  order.files.push(file);save(store,order);return file.id;
}
export function classifyTradeFile(store:Store,id:string,fileId:string,kind:FileKind) {
  const order=readOrder(store,id),f=order.files.find(x=>x.id===fileId);
  if(!f||!fileKinds.includes(kind))throw Error('无效附件类别');
  f.kind=kind;save(store,order);
}

export function customerLog(store:Store,input?:FollowUp){
  const key='sales:follow:';
  if(input!==undefined){
    if(!input||typeof input!=='object'||typeof input.id!=='string'||!/^[a-f0-9-]{36}$/i.test(input.id))throw Error('记录标识无效');
    if(store.getKv(key+input.id))throw Error('记录已保存，请勿重复提交');
    const row:FollowUp={id:input.id,stage:input.stage,customer:'',contact:'',phone:'',owner:'',orderId:'',date:'',method:'',content:'',next:'',action:''};
    for(const k of ['customer','contact','phone','owner','orderId','date','method','content','next','action'] as const){
      if(typeof input[k]!=='string'||input[k].length>(k==='content'?3000:200))throw Error('跟进字段缺失或过长');
      row[k]=input[k].trim();
    }
    if(!row.customer||!row.content||!followStages.includes(row.stage))throw Error('请填写客户、跟进阶段和沟通内容');
    dateValue(row.date);dateValue(row.next,true);
    if(row.next && (row.next<row.date || !row.action || row.stage==='已结束'))throw Error('请核对下次跟进日期、行动和阶段');
    if(row.orderId){
      const order=readOrder(store,row.orderId);
      if(order.kind!=='销售'||order.party!==row.customer)throw Error('关联订单与客户不一致');
    }
    store.setKv(key+row.id,JSON.stringify(row));store.save();
  }
  return store.all<{v:string}>("SELECT v FROM kv WHERE k LIKE 'sales:follow:%' ORDER BY json_extract(v,'$.date') DESC,rowid DESC")
    .map(r=>JSON.parse(r.v) as FollowUp);
}
