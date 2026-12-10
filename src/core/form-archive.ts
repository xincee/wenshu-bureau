import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import type {Store} from './store';
import {fileKinds} from './trade-types';
import {companyRoles, numberValue, isPayment, paymentRoles, type PaymentRole, modelForm, type ArchiveEntry, type Company, type FormDraft} from './company-form';
import {formWord} from './form-word';
import {formWorkbook} from './form-workbook';

export function validCompany(c: Company): Company {
  const name = String(c?.name || '').trim();
  if (name.length>100) throw Error('公司名称过长');
  const result:Company={name,logo:validImage(c?.logo)};
  if(c.roles){result.roles=paymentRoles.filter(r=>c.roles!.includes(r));if(!result.roles.length)throw Error('请至少保留一个签字岗位');}
  if(c.requiredDocs)result.requiredDocs=fileKinds.filter(k=>c.requiredDocs!.includes(k));
  if(c.paymentNote?.trim())result.paymentNote=c.paymentNote.trim().slice(0,500);
  return result;
}
function validImage(s: string) {
  if(!s) return '';
  if(s.length>1500000 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(s)) throw Error('请选择有效的 PNG 图片');
  return s;
}
function partition(s:string) {
  const name=s.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,48).replace(/[. ]+$/g,'') || '未命名';
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)?'_'+name:name;
}
const recordPrefix='office-form:record:';
export function listFormEntries(store:Store): ArchiveEntry[] {
  return store.all<{v:string}>("SELECT v FROM kv WHERE k LIKE 'office-form:index:%' ORDER BY json_extract(v,'$.date') DESC, rowid DESC").map(x=>JSON.parse(x.v));
}
export function readForm(store:Store,key:string): {entry:ArchiveEntry; form:FormDraft} {
  const data=store.getKv(recordPrefix+key);
  if(!data) throw Error('单据未找到');
  return JSON.parse(data);
}
export async function archiveForm(store:Store,root:string,input:FormDraft,status:'草稿'|'已导出'|'已签字'|'手写空表') {
  if(!['草稿','已导出','已签字','手写空表'].includes(status) || !/^[a-zA-Z0-9-]{1,64}$/.test(input.id)) throw Error('单据标识无效');
  const form = modelForm(JSON.stringify(input),validCompany(input.company),input.id);
  const blank=status==='手写空表';
  if(isPayment(form) && !blank) {
    for(const v of [form.rows[0]?.[0], ...['应付总金额','前期累计已付金额'].map(k=>form.values[form.fields.indexOf(k)])]) {
      if(v && numberValue(v)===undefined) throw Error('付款金额请填写数字，例如 1250.50');
    }
  }
  if(blank) {form.values.fill(''); form.rows=[form.columns.map(()=> '')];}
  if(status==='已签字') {
    if(isPayment(form)) {
      form.approvals=paymentRoles.flatMap(role=>{
        const s=input.approvals?.find(a=>a.role===role);
        if(!s) return [];
        const image=validImage(s.image), name=String(s.name||'').trim().slice(0,80);
        if(!name||!image) throw Error('请填写签字人姓名并手写签字');
        return [{role,name,image,date:s.date}];
      });
      if(!form.approvals.length) throw Error('请先选择岗位并签字');
    } else {
    form.signer=String(input.signer || '').trim().slice(0,80); form.signature=validImage(input.signature);
    if(!form.signer || !form.signature) throw Error('请填写审批人姓名并手写签字');
    }
  }
  const key=createHash('sha256').update(JSON.stringify([status,form])).digest('hex');
  const existing=store.getKv(recordPrefix+key);
  if(existing) {
    const rec=readForm(store,key);
    if(fs.existsSync(rec.entry.file) && rec.entry.wordFile && fs.existsSync(rec.entry.wordFile)) return rec;
  }
  const now=new Date();
  const date=existing ? readForm(store,key).entry.date : now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0')+' '+now.toTimeString().slice(0,8);
  if(status==='已签字') form.signedAt=existing ? readForm(store,key).form.signedAt : date;
  const folder=path.join(root,'行政表单归档',partition(form.company.name||'通用表单'),date.slice(0,7),partition(form.title));
  const file=path.join(folder,partition(form.title)+'-'+status+'-'+date.slice(0,10)+'-'+key.slice(0,12)+'.xlsx');
  const wordFile=file.replace(/\.xlsx$/i,'.docx');
  const entry:ArchiveEntry={key,date,file,wordFile,title:form.title,status,company:form.company.name};
  const bytes=existing && fs.existsSync(file) ? fs.readFileSync(file) : await formWorkbook(form,blank);
  const word=await formWord(bytes,form);
  // A concurrent export may already have completed while the workbook was rendering.
  if(store.getKv(recordPrefix+key)) {
    const rec=readForm(store,key);
    if(fs.existsSync(rec.entry.file) && rec.entry.wordFile && fs.existsSync(rec.entry.wordFile)) return rec;
  }
  fs.mkdirSync(folder,{recursive:true});
  const tmp=file+'.'+randomUUID()+'.tmp';
  const wordTmp=wordFile+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(tmp,bytes);fs.writeFileSync(wordTmp,word);
    fs.renameSync(tmp,file);fs.renameSync(wordTmp,wordFile);
  } finally {fs.rmSync(tmp,{force:true});fs.rmSync(wordTmp,{force:true});}
  store.transaction(()=>{store.setKv(recordPrefix+key,JSON.stringify({entry,form}));store.setKv('office-form:index:'+key,JSON.stringify(entry));});
  store.save();
  return {entry,form};
}

function signedHeadKey(source:FormDraft) {
  return 'office-form:signed-head:'+createHash('sha256').update(JSON.stringify([source.id,source.company,source.fields,source.values,source.rows])).digest('hex');
}
export function latestSignedForm(store:Store,key:string) {
  const rec=readForm(store,key),head=store.getKv(signedHeadKey(rec.form));
  return head?readForm(store,head):rec;
}
const signQueues=new Map<string,Promise<unknown>>();
export function signPayment(store:Store,root:string,key:string,role:PaymentRole,name:string,image:string) {
  const source=readForm(store,key).form;
  if(!isPayment(source)||!companyRoles(source.company).includes(role)) throw Error('无效签字位');
  const headKey=signedHeadKey(source),base=headKey;
  const prior=signQueues.get(base)||Promise.resolve();
  const job=prior.catch(()=>undefined).then(async()=>{
    const head=store.getKv(headKey);
    const form=head?readForm(store,head).form:source;
    const approvals=form.approvals||[];
    if(approvals.some(s=>s.role===role)) throw Error('该岗位已有签字，请打开最新归档版本');
    const now=new Date();
    const date=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0')+' '+now.toTimeString().slice(0,8);
    const result=await archiveForm(store,root,{...form,approvals:[...approvals,{role,name,image,date}]},'已签字');
    store.setKv(headKey,result.entry.key);store.save();return result;
  });
  signQueues.set(base,job);
  void job.finally(()=>{if(signQueues.get(base)===job)signQueues.delete(base);}).catch(()=>undefined);
  return job;
}
