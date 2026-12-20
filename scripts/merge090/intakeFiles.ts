import {tableLabels as labels,chooseColumns,intakeHeader,tableHeading,documentIssue,rowIssue,type ColumnConflict,type ColumnResolution} from '../../src/core/intake-columns';
import {officeImages} from './legacy/media';
import {promises as fs} from 'node:fs';
import {join,extname,dirname,basename} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {dialog} from 'electron';
import {address,fileHash} from './trace';
import {rememberOrigin,type LocalCell} from './intake-origin';
import {recall} from './columns';
import {legacyWord} from './legacy/read';
const tables=['xlsx','xls','xlsm','et','csv'];
const docs=['doc','docx','pptx','txt','md','html','htm','xml'];
const formats=[...tables,...docs,'pdf','jpg','jpeg','png','webp','bmp','gif','tif','tiff'];

export async function extractOrders(api:any,file:string,hash:string,parsers:any,selections:ColumnResolution[]=[]){
 if(!Array.isArray(selections)||selections.length>100||new Set(selections.map(r=>r?.id)).size!==selections.length||
   selections.some(r=>!r||typeof r.id!=='string'||r.id.length>150||!Number.isInteger(r.index)||r.index<0))
  throw Error('请核对已选表格列');
 const store=api.store;
 const ext=extname(file).slice(1).toLowerCase();
 if(![...tables,...docs].includes(ext))throw Error('暂不支持此格式');
 if(await fileHash(file)!==hash)throw Error('文件已变化，请重新选择');
 let rows:{text:string;location:string;intakeIssue?:string;sheet?:string;origin?:string;addresses?:string[]}[]=[];
 const media=['docx','pptx','xlsx','xlsm'].includes(ext)?await officeImages(file).catch(()=>({pictures:[],limited:true})):{pictures:[],limited:false};
 const {readDataFile,extractDocText,cellText,findHeader,guessMapping,dateText}=parsers;
 if(tables.includes(ext)){
  const conflicts:ColumnConflict[]=[],checked=new Set<string>();
  const match=(s:string)=>intakeHeader(s,guessMapping);
  const grids=await readDataFile(file);
  const sheets=[];
  for(const [sheetIndex,{name,grid}] of grids.entries()){
   if(grid.truncated)throw Error('工作表超出读取范围，请拆分文件');
   const h=tableHeading(grid.rows,findHeader(grid.rows,'销售'),cellText,match);
   const heads:string[]=Array.from(grid.rows[h]||[],(v:any)=>cellText(v));
   const {mapping,remembered}=recall(api.store,'销售',heads,guessMapping(heads,'销售'));
   if(!(mapping.number>=0)&&!(mapping.party>=0)&&!heads.some(label=>['number','party'].includes(match(label))))continue;
   const result=chooseColumns({sheet:name,sheetIndex,header:h,headers:heads,rows:grid.rows,mapped:mapping,remembered,
    match,text:cellText,address,selections});
   conflicts.push(...result.conflicts);
   result.used.forEach(id=>checked.add(id));
   const preamble=grid.rows.slice(0,h).flatMap((row:any[])=>row.map(cellText)).join(' ');
   const issue=documentIssue([basename(file),name,preamble].join(' '));
   sheets.push({name,grid,h,heads,map:result.mapping,issue});
  }
  if(checked.size!==selections.length)throw Error('原表列已变化，请重新添加');
  if(conflicts.length){
   if(conflicts.length>100||conflicts.some(x=>x.choices.length>50))
    throw Error('重名列过多，请先在销售台账匹配表头');
   if(await fileHash(file)!==hash||store!==api.store)throw Error('文件或工作区已变化，请重新选择');
   return {columns:conflicts,rows:[],pictures:[],limited:false};
  }
  for(const {name,grid,h,heads,map,issue} of sheets){
   if(!(map.number>=0)&&!(map.party>=0))continue;
   for(let i=h+1;i<grid.rows.length;i++){
    const line=grid.rows[i]||[];
    if(!cellText(line[map.number])&&!cellText(line[map.party]))continue;
    const cells:LocalCell[]=[];
    const text=Object.entries(labels).flatMap(([k,label])=>{
     const v=line[map[k]],s=cellText(v);
     if(!s)return [];
     cells.push({field:k,sheet:name,line:i+1,header:h,index:map[k],label:heads[map[k]],value:s,address:address(map[k],i+1)});
     const value=['date','shipBy','due','paidAt','shippedAt'].includes(k)?dateText(v)||s:
      k==='closedAt'&&v instanceof Date&&!v.getUTCSeconds()&&!v.getUTCMilliseconds()?v.toISOString().slice(0,16):s;
     return [label+'：'+value];
    }).join('\n');
    if(text)rows.push({intakeIssue:issue||rowIssue(heads,line,cellText),location:name+' · 第 '+(i+1)+' 行',text,sheet:name,addresses:cells.map(c=>c.address),
     origin:rememberOrigin(store,{file,hash,cells,text})});
    if(rows.length>500)throw Error('超过 500 行，请用销售台账的 Excel 导入');
   }
  }
  if(!rows.length&&!media.pictures.length)throw Error('没有识别到订单号或客户列，请在销售台账匹配表头');
 }else{
  const text=ext==='doc'?await legacyWord(file):await extractDocText(file,ext);
  rows=[{text,location:''}];
 }
 if(await fileHash(file)!==hash||store!==api.store)throw Error('文件或工作区已变化，请重新选择');
 return {rows,...media};
}
const clean=(s:string)=>{
 const v=Array.from(String(s||'').normalize('NFKC').replace(/[<>:"/\\|?*\x00-\x1f\u202a-\u202e]/g,'_').trim()).slice(0,65).join('').replace(/[. ]+$/,'');
 return !v||/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(v)||v.startsWith('.')?'待核对':v;
};
type Item={source:string,multiple:boolean,hash:string,parts:string[],file:string,display:string,skip:boolean,ino?:number,dev?:number};
type Plan={token:string,root:string,items:Item[],undo:boolean,dirs:string[]};
const plans=new WeakMap<object,Plan>(),undos=new WeakMap<object,Plan>();
async function stat(file:string){
 try{return await fs.lstat(file)}catch(e:any){if(e.code==='ENOENT')return null;throw e}
}
async function guard(root:string,parts:string[],create?:string[]){
 let folder=root;
 if(await fs.realpath(root)!==root)throw Error('目录已变化');
 for(const part of parts){
  folder=join(folder,part);
  if(!await stat(folder)){
   if(!create)continue;
   await fs.mkdir(folder);create.push(folder);
  }
  const s=await fs.lstat(folder);
  if(!s.isDirectory()||s.isSymbolicLink()||await fs.realpath(folder)!==folder)throw Error('目标目录异常，请更换位置');
 }
 return folder;
}
async function remove(root:string,items:Item[],dirs:string[]){
 for(const item of items){
  await guard(root,item.parts);
  const s=await stat(item.file);
  if(!s?.isFile()||s.dev!==item.dev||s.ino!==item.ino||await fileHash(item.file)!==item.hash)throw Error('归档副本已变化，已停止撤销');
 }
 for(const item of items)await fs.unlink(item.file);
 for(const dir of dirs.slice().reverse())await fs.rmdir(dir).catch(()=>{});
}
export async function archiveOrders(api:any,action:string,payload:any){
 const store=api.store;
 if(action==='preview'||action==='revise'){
  const prior=plans.get(store);
  let root:string,rows=payload;
  if(action==='revise'){
   if(!prior||prior.token!==payload.token)throw Error('请重新选择归档位置');
   root=prior.root;rows=payload.rows;
   if(!Array.isArray(rows)||rows.length!==prior.items.length||rows.some((r:any,i:number)=>
    r.hash!==prior.items[i].hash||r.name!==prior.items[i].source||r.multiple!==prior.items[i].multiple))throw Error('文件清单已变化，请重新预览');
  }else{
   const result=await dialog.showOpenDialog({title:'选择订单归档位置',properties:['openDirectory','createDirectory']});
   if(result.canceled||!result.filePaths.length)return null;
   root=await fs.realpath(result.filePaths[0]);
  }
  if(!Array.isArray(rows)||!rows.length||rows.length>250)throw Error('每次整理 1 到 250 份文件');
  const items:Item[]=[],used=new Set<string>();
  for(const {name,hash,number,party,multiple} of rows){
   const ext=extname(name).toLowerCase();
   if(!formats.includes(ext.slice(1))||!/^[a-f0-9]{64}$/.test(hash))throw Error('无法归档该文件类型');
   const parts=multiple?['多单汇总']:number&&party?[clean(party),clean(number)]:['待核对'];
   const folder=await guard(root,parts);
   const stem=clean(basename(name,extname(name)));
   for(let i=0;;i++){
    const leaf=stem+(i?' ('+i+')':'')+ext,file=join(folder,leaf);
    const key=file.normalize('NFC').toLowerCase();
    if(used.has(key))continue;
    const s=await stat(file);
    if(s&&(!s.isFile()||s.size>32*1024*1024||await fileHash(file)!==hash))continue;
    items.push({source:name,multiple,hash,parts,file,display:[...parts,leaf].join(' / '),skip:!!s});
    used.add(key);break;
   }
  }
  if(store!==api.store||plans.get(store)!==prior)throw Error('预览已变化，请重新选择');
  const token=randomUUID();
  plans.set(store,{root,token,items,undo:false,dirs:[]});
  return {root,token,items:items.map(({display,skip})=>({display,skip}))};
 }
 const registry=action==='undo'?undos:plans;
 const plan=registry.get(store);
 if(!plan||plan.token!==payload.token)throw Error('请重新预览归档');
 registry.delete(store);
 const {root,items,dirs}=plan;
 if(action==='undo'&&plan.undo){await remove(root,items,dirs);return items.length}
 if(action!=='copy'||plan.undo)throw Error('请重新预览');
 const chosen=payload.selected;
 if(!Array.isArray(chosen)||chosen.length!==items.length||!chosen.some(Boolean)||
    chosen.some((v,i)=>typeof v!=='boolean'||v&&items[i].skip))throw Error('请重新选择文件');
 const done:Item[]=[];
 try{
  for(const [i,item] of items.entries()){
   if(!chosen[i])continue;
   const bytes=payload.files[i];
   if(!(bytes instanceof Uint8Array)||createHash('sha256').update(bytes).digest('hex')!==item.hash)throw Error('文件内容已变化，请重新识别');
   await guard(root,item.parts,dirs);
   const handle=await fs.open(item.file,'wx',0o600);
   try{
    const identity=await handle.stat();
    item.dev=identity.dev;item.ino=identity.ino;
    await handle.writeFile(bytes);
   }catch(e){
    await handle.close();
    const current=await stat(item.file);
    if(current&&current.ino===item.ino&&current.dev===item.dev)await fs.unlink(item.file);
    throw e;
   }
   await handle.close();
   done.push(item);
  }
 }catch(e){await remove(root,done,dirs);throw e}
 const token=randomUUID();
 undos.set(store,{token,root,items:done,dirs,undo:true});
 return {token,count:done.length};
}
