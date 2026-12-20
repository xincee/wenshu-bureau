import {prepare,apply} from './relink';
import {reconcile} from './reconcile';
import {dialog} from 'electron';
import {createHash} from 'node:crypto';
import {createReadStream,promises as fs} from 'node:fs';
import {basename} from 'node:path';
export async function fileHash(path:string){
 const stat=await fs.stat(path);
 if(!stat.isFile()||stat.size>60*1024*1024)throw Error('原件无法核对');
 const hash=createHash('sha256');
 for await(const part of createReadStream(path))hash.update(part);
 return hash.digest('hex');
}
export function address(index:number,row:number){
 let col='';
 for(let n=index+1;n;n=Math.floor((n-1)/26))col=String.fromCharCode(65+(n-1)%26)+col;
 return col+row;
}
const key=(id:string)=>'excel:source:'+id;
export function traceWriter(file:string,hash:string,sheets:any[],sheet:string,header:number,mapping:any,text:(v:any)=>string){
 const grids=new Map(sheets.map(s=>[s.name,s.grid.rows]));
 return (store:any,id:string,row:any)=>{
  const refs=row.rows.map((line:number)=>({name:sheet,line,header,indices:[...new Set(Object.values(mapping).filter(i=>Number.isInteger(i)&&Number(i)>=0))]}));
  refs.push(...row.related);
  const cells=[];
  for(const ref of refs){
   const grid=grids.get(ref.name);
   for(const index of ref.indices.sort((a:number,b:number)=>a-b)){
    const value=text(grid[ref.line-1]?.[index]);
    if(!value)continue;
    const field=ref.name===sheet?Object.keys(mapping).find(k=>mapping[k]===index):undefined;
    cells.push({field,sheet:ref.name,line:ref.line,header:ref.header,index,label:text(grid[ref.header]?.[index]),value,address:address(index,ref.line)});
   }
  }
  store.setKv(key(id),JSON.stringify({file,hash,cells}));
 };
}
export async function trace(api:any,id:string,inspect:boolean|"relink"|{action:string,token:string},read:any,text:any){
 const store=api.store;
 if(inspect&&typeof inspect==='object')return apply(api,id,inspect,fileHash);
 if(typeof id!=='string'||!store.getKv('trade:order:'+id))return null;
 const raw=store.getKv(key(id));
 if(!raw)return null;
 const {file,hash,cells}=JSON.parse(raw);
 if(inspect==='relink'){
  const picked=await dialog.showOpenDialog({title:'选择移走的原表，仅关联内容完全一致的文件',properties:['openFile'],filters:[{name:'工作表',extensions:['xlsx','xls','csv','et','xlsm']}]});
  if(picked.canceled||!picked.filePaths[0])return null;
  const path=picked.filePaths[0];
  if(await fileHash(path)!==hash)throw Error('文件与导入时不一致，未更改关联');
  if(store!==api.store||raw!==store.getKv(key(id)))throw Error('记录已变化，请重新打开');
  return prepare(store,id,file,path,hash);
 }
 const name=basename(file);
 if(!inspect)return {name};
 let status='same';
 try{
  const current=await fileHash(file);
  if(current!==hash){
   const sheets=await read(file);
   if(await fileHash(file)!==current)throw Error();
   const grids=new Map<string,any>(sheets.map((s:any)=>[s.name,s.grid.rows]));
   status='changed';
   reconcile(cells,grids,text,address);
  }
 }catch{status='unavailable'}
 if(store!==api.store||raw!==store.getKv(key(id)))throw Error('记录已变化，请重新打开');
 return {name,status,cells};
}
