import fs from 'node:fs';
import {unzipSync} from 'fflate';
import path from 'node:path';
import {createHash} from 'node:crypto';
import type {Store} from './store';
export type InvoiceDirection='收票'|'开票';
export interface InvoiceFields {company:string;direction:InvoiceDirection;party:string;number:string;code:string;date:string;amount:string}
export interface InvoiceRecord extends InvoiceFields {id:string;hash:string;original:string;file:string;root:string;orderIds:string[];text:string;ready:boolean;revision:number;managed?:boolean}
export const invoiceExts=['pdf','png','jpg','jpeg','webp','docx','xlsx','xml','ofd','txt','csv','tsv','md'];
const hash=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
const trimmed=(s:unknown)=>String(s??'').trim().slice(0,160);
function segment(s:string) {
  const value=s.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'').slice(0,52).replace(/[. ]+$/,'')||'未识别';
  return /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(value)?'_'+value:value;
}
function invoiceDate(s:string) {
  const m=s.match(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/)||s.trim().match(/^(\d{4})(\d{2})(\d{2})$/);
  if(!m)return '';
  const iso=m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0'),d=new Date(iso+'T12:00:00Z');
  return Number.isNaN(+d)||d.toISOString().slice(0,10)!==iso?'':iso;
}
export function ofdInvoiceText(bytes:Uint8Array) {
  let total=0,count=0;
  const files=unzipSync(bytes,{filter:entry=>{
    if(!/\.xml$/i.test(entry.name)||entry.originalSize>2_000_000||count>=120||total+entry.originalSize>8_000_000)return false;
    count++;total+=entry.originalSize;return true;
  }});
  const texts=Object.values(files).map(data=>new TextDecoder().decode(data));
  const pages=texts.flatMap(t=>Array.from(t.matchAll(/<(?:[\w-]+:)?TextCode\b[^>]*>([^<]*)<\//gi),m=>m[1]));
  return (pages.join(' ')+'\n'+texts.join('\n')).slice(0,200000);
}
export function detectInvoice(text:string,preset:Partial<InvoiceFields>):InvoiceFields {
  const t=text.replace(/：/g,':');
  const tag=(names:string)=>t.match(new RegExp('<(?:[a-z0-9_-]+:)?(?:'+names+')\\b[^>]*>\\s*([^<]+)','i'))?.[1]?.trim()||'';
  const company=trimmed(preset.company);
  const party=(role:string)=>t.match(new RegExp('(?:'+role+')\\s*(?:信息\\s*)?(?:单位\\s*)?(?:名称)?\\s*:\\s*([^\\r\\n，,；;<>]+)'))?.[1]?.split(/(?:统一社会信用|纳税人识别|销售方信息|购买方信息|地址、电话)/)[0].trim()||'';
  const seller=party('销售方|销方|供应商')||tag('SellerName|XsfMc'),buyer=party('购买方|购方|购货方')||tag('BuyerName|GmfMc');
  const direction=company&&seller===company?'开票':company&&buyer===company?'收票':preset.direction||'收票';
  const number=t.match(/(?:发票号码|发票号|数电票号码|invoice\s*(?:no\.?|number))\s*:?\s*([A-Za-z0-9][A-Za-z0-9-]{4,39})/i)?.[1]||tag('InvoiceNumber|Fphm|DigitalInvoiceNumber');
  const date=invoiceDate(t.match(/(?:开票日期|发票日期|invoice date)\s*:?\s*([0-9年月日.\/\s-]{8,24})/i)?.[1]||tag('IssueDate|Kprq'));
  const amount=t.match(/(?:价税合计(?:\s*[（(]小写[）)])?|[（(]小写[）)]|含税金额|合计金额)\s*:?\s*[¥￥]?\s*(\d[\d,]*(?:\.\d{1,2})?)/)?.[1]?.replaceAll(',','')||tag('TotalTaxIncludedAmount|Jshj');
  return {company,direction,number:trimmed(number),code:trimmed(t.match(/发票代码\s*:?\s*(\d{10,12})/)?.[1]||tag('InvoiceCode|Fpdm')),date,amount:trimmed(amount),party:trimmed(preset.party||(direction==='收票'?seller:buyer))};
}
export function invoiceList(store:Store):InvoiceRecord[] {
  return store.all<{v:string}>("SELECT v FROM kv WHERE k LIKE 'invoice:record:%' ORDER BY rowid DESC").map(x=>JSON.parse(x.v));
}
export function readInvoice(store:Store,id:string):InvoiceRecord {
  const data=store.getKv('invoice:record:'+id);if(!data)throw Error('发票记录不存在');return JSON.parse(data);
}
function storeCopy(store:Store,r:InvoiceRecord,bytes:Buffer) {
  r.ready=!!(r.company&&r.party&&r.number&&r.date);
  const parts=[segment(r.company||'未指定公司'),r.direction];
  if(!r.ready)parts.push('待核对');
  if(r.date)parts.push(r.date.slice(0,4)+'年',r.date.slice(5,7)+'月');
  parts.push(segment(r.party||'未识别往来单位'),segment(r.number?[r.code,r.number].filter(Boolean).join('-'):'待核票号-'+r.hash.slice(0,10)));
  const folder=path.join(r.root,...parts);
  const stem=[r.date||'待核日期',r.party||'待核单位',r.number||'待核票号'].map(segment).join('_');
  const file=path.join(folder,stem+'_'+r.hash.slice(0,12)+path.extname(r.original).toLowerCase());
  fs.mkdirSync(folder,{recursive:true});
  const managed=file===r.file?r.managed===true:!fs.existsSync(file);
  if(fs.existsSync(file)){
    if(hash(fs.readFileSync(file))!==r.hash)throw Error('归档目录中有同名但内容不同的文件，请先核对');
  } else {
    const temp=file+'.'+process.pid+'.tmp';
    try{fs.writeFileSync(temp,bytes,{flag:'wx'});fs.renameSync(temp,file);}finally{if(fs.existsSync(temp))fs.rmSync(temp);}
  }
  const old=r.file,oldManaged=r.managed;r.file=file;r.managed=managed;r.revision++;
  store.setKv('invoice:record:'+r.id,JSON.stringify(r));store.save();
  // Remove only the previous managed copy if its bytes still match.
  if(oldManaged&&old&&old!==file&&!path.relative(r.root,old).startsWith('..')&&fs.existsSync(old)){
    const shared=store.get("SELECT k FROM kv WHERE k LIKE 'invoice:record:%' AND json_extract(v,'$.file')=?",[old]);
    if(!shared&&hash(fs.readFileSync(old))===r.hash)fs.unlinkSync(old);
  }
  return r;
}
export function invoiceRoot(store:Store,userData:string) {return store.getKv('invoice:root')||path.join(userData,'发票档案');}
export async function archiveInvoice(store:Store,userData:string,source:string,name:string,text:string,preset:Partial<InvoiceFields>,orderId='') {
  if(!invoiceExts.includes(path.extname(name).slice(1).toLowerCase()))throw Error('不支持的发票文件类型');
  if((await fs.promises.stat(source)).size>40*1024*1024)throw Error('单份发票上限 40 MB');
  const bytes=await fs.promises.readFile(source),digest=hash(bytes),fields=detectInvoice(text,preset);
  const same=store.get<{k:string}>("SELECT k FROM kv WHERE k LIKE 'invoice:record:%' AND json_extract(v,'$.hash')=? AND json_extract(v,'$.company')=? AND json_extract(v,'$.direction')=?",[digest,fields.company,fields.direction]);
  const id=same?same.k.slice('invoice:record:'.length):hash(JSON.stringify([digest,fields.company,fields.direction]));
  const existing=store.getKv('invoice:record:'+id);
  if(existing){
    const rec=readInvoice(store,id);if(orderId&&!rec.orderIds.includes(orderId))rec.orderIds.push(orderId);
    if(!fs.existsSync(rec.file))return storeCopy(store,rec,bytes);
    store.setKv('invoice:record:'+id,JSON.stringify(rec));store.save();return rec;
  }
  return storeCopy(store,{...fields,id,hash:digest,orderIds:orderId?[orderId]:[],original:path.basename(name),file:'',root:invoiceRoot(store,userData),ready:false,text:text.slice(0,12000),revision:0},bytes);
}
export function correctInvoice(store:Store,id:string,patch:InvoiceFields,revision:number) {
  const r=readInvoice(store,id);if(r.revision!==revision)throw Error('发票已更新，请刷新后重试');
  const date=trimmed(patch.date);
  if(date && invoiceDate(date)!==date)throw Error('开票日期无效');
  for(const k of ['company','party','number','code','amount'] as const)r[k]=trimmed(patch[k]);
  r.date=date;r.direction=patch.direction==='开票'?'开票':'收票';
  const bytes=fs.readFileSync(r.file);if(hash(bytes)!==r.hash)throw Error('归档副本内容已变化，请先核对');
  return storeCopy(store,r,bytes);
}

export interface InvoiceClaimInfo {
  expenseId: number;
  code: string;
  status: string;
}

function normInvoiceNo(raw: unknown): string {
  return String(raw ?? '').trim().replace(/\s+/g, '').toUpperCase().slice(0, 80);
}

export function listInvoiceClaimMap(store: Store): Record<string, InvoiceClaimInfo> {
  const map: Record<string, InvoiceClaimInfo> = {};
  try {
    const hasItems = store.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'admin_expense_items'");
    const hasExpenses = store.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'admin_expenses'");
    if (!hasItems || !hasExpenses) return map;
    const rows = store.all<{ invoice_id: string; invoice_no: string; expense_id: number; code: string; status: string }>(
      `SELECT i.invoice_id, i.invoice_no, e.id AS expense_id, e.code, e.status
       FROM admin_expense_items i
       JOIN admin_expenses e ON e.id = i.expense_id
       WHERE e.status <> 'rejected'`,
    );
    for (const r of rows) {
      const info: InvoiceClaimInfo = {
        expenseId: Number(r.expense_id),
        code: String(r.code ?? ''),
        status: String(r.status ?? ''),
      };
      const iid = String(r.invoice_id ?? '').trim();
      const ino = normInvoiceNo(r.invoice_no);
      if (iid && !map[iid]) map[iid] = info;
      if (ino && !map[ino]) map[ino] = info;
    }
  } catch {
    /* expense tables may not exist in minimal stores */
  }
  return map;
}

export function deleteInvoice(store: Store, id: string): void {
  const rec = readInvoice(store, id);
  if (Array.isArray(rec.orderIds) && rec.orderIds.length > 0) {
    throw Error(`该发票已关联 ${rec.orderIds.length} 笔贸易台账订单，无法删除`);
  }
  const claims = listInvoiceClaimMap(store);
  const claim = claims[rec.id] ?? (rec.number ? claims[normInvoiceNo(rec.number)] : undefined);
  if (claim) {
    throw Error(`该发票已被报销单 ${claim.code} 引用，无法删除`);
  }
  store.db.run('DELETE FROM kv WHERE k = ?', ['invoice:record:' + id]);
  store.save();
  if (rec.managed === true && rec.file && rec.root && !path.relative(rec.root, rec.file).startsWith('..') && fs.existsSync(rec.file)) {
    const shared = store.get("SELECT k FROM kv WHERE k LIKE 'invoice:record:%' AND json_extract(v,'$.file')=?", [rec.file]);
    if (!shared) {
      try {
        if (hash(fs.readFileSync(rec.file)) === rec.hash) fs.unlinkSync(rec.file);
      } catch {
        /* ignore cleanup errors on external files */
      }
    }
  }
}

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportInvoicesCsv(store: Store): string {
  const list = invoiceList(store);
  const claims = listInvoiceClaimMap(store);
  const headers = ['开票日期', '方向', '本方公司', '往来单位', '发票代码', '发票号码', '价税合计', '核对状态', '报销状态', '报销单号', '关联台账数', '原始文件名', '归档路径'];
  const lines = [headers.map(csvCell).join(',')];
  for (const inv of list) {
    const claim = claims[inv.id] ?? (inv.number ? claims[normInvoiceNo(inv.number)] : undefined);
    lines.push([
      inv.date,
      inv.direction,
      inv.company,
      inv.party,
      inv.code,
      inv.number,
      inv.amount,
      inv.ready ? '已归档' : '待核对',
      claim ? '已报销' : '未报销',
      claim?.code ?? '',
      inv.orderIds?.length ?? 0,
      inv.original,
      inv.file,
    ].map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\n')}`;
}
