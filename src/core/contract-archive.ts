import path from 'node:path';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {ymd} from './calendar';
import {contractWord} from './contract-word';
import type {ContractDraft} from './contract-draft';
import type {Company} from './company-form';

const root=(data:string)=>path.join(data,'合同草稿');
export async function saveContract(data:string,draft:ContractDraft,company?:Company,orderLink?:{number:string;tag:string}) {
  const date=new Date(),day=ymd(date),time=[date.getHours(),date.getMinutes(),date.getSeconds()].map(n=>String(n).padStart(2,'0')).join('');
  const dir=path.join(root(data),day.slice(0,7));
  const stamp=orderLink?time+String(date.getMilliseconds()).padStart(3,'0'):time;
  const parts=[day,stamp,draft.type,orderLink?.number,draft.fields['乙方']||draft.fields['甲方']];
  const name=parts.filter((s):s is string=>!!s).map(s=>s.replace(/[<>:"/\\|?*\x00-\x1F]/g,'_').slice(0,48)).join('_')+
    '_'+(orderLink?.tag||randomUUID().slice(0,12))+'.docx';
  const file=path.join(dir,name),temp=file+'.tmp';
  const bytes=await contractWord(draft,company);
  await fs.mkdir(dir,{recursive:true});
  try{await fs.writeFile(temp,bytes,{flag:'wx'});await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true});}
  return file;
}
export async function listContracts(data:string) {
  let dirs;try{dirs=await fs.readdir(root(data),{withFileTypes:true});}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return [];throw e;}
  const results:{name:string;file:string}[]=[];
  for(const dir of dirs.filter(d=>d.isDirectory()&&/^\d{4}-\d{2}$/.test(d.name)).sort((a,b)=>b.name.localeCompare(a.name))){
    const files=await fs.readdir(path.join(root(data),dir.name),{withFileTypes:true});
    for(const f of files.filter(f=>f.isFile()&&/^\d{4}-\d{2}-\d{2}_.*\.docx$/i.test(f.name)).sort((a,b)=>b.name.localeCompare(a.name))){
      results.push({name:f.name,file:path.join(root(data),dir.name,f.name)});
    }
  }
  return results;
}
