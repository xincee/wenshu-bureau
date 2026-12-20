import type {Readable} from 'node:stream';
import * as zip from 'yauzl';
import {SaxesParser} from 'saxes';
import {posix} from 'node:path';
import {createHash} from 'node:crypto';
import {promises as fs} from 'node:fs';

function tags(xml:Buffer,consume:(name:string,attrs:Record<string,string>)=>void){
 const reader=new SaxesParser();
 reader.on('doctype',()=>{throw Error('不支持自定义 XML 声明')});
 reader.on('opentag',tag=>consume(tag.name.split(':').pop()!,tag.attributes as Record<string,string>));
 reader.write(xml.toString('utf8')).close();
}
const MB=1024*1024;
export async function officeImages(path:string){
 const buffer=await fs.readFile(path);
 if(buffer.length>32*MB)throw Error('文件超过 32 MB');
 const pack=await new Promise<zip.ZipFile>((ok,no)=>zip.fromBuffer(buffer,{lazyEntries:true,autoClose:false},(err,z)=>err?no(err):ok(z)));
 const entries=new Map<string,zip.Entry>();
 let total=0;
 const read=async(name:string,limit:number)=>{
  const item=entries.get(name);
  if(!item)throw Error('找不到文档资源');
  if(item.uncompressedSize>limit||total+item.uncompressedSize>32*MB)throw Error('内嵌资源过大，请拆分文件');
  const stream=await new Promise<Readable>((ok,no)=>pack.openReadStream(item,(err,s)=>err?no(err):ok(s)));
  const chunks:Buffer[]=[];
  let size=0;
  for await(const chunk of stream){
   size+=chunk.length;total+=chunk.length;
   if(size>limit||total>32*MB)throw Error('超出图片读取上限');
   chunks.push(chunk);
  }
  return Buffer.concat(chunks);
 };
 try{
  await new Promise<void>((ok,no)=>{
   pack.on('error',no);
   pack.on('entry',item=>{
    if(entries.size>=8000||entries.has(item.fileName))return no(Error('文档目录异常'));
    entries.set(item.fileName,item);pack.readEntry();
   });
   pack.on('end',ok);pack.readEntry();
  });
  const sources=[...entries.keys()].filter(n=>/^(word\/document|ppt\/slides\/slide\d+|xl\/drawings\/drawing\d+)\.xml$/.test(n)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
  const seen=new Set<string>(),pictures=[];
  let limited=false;
  for(const source of sources){
   const rel=posix.join(posix.dirname(source),'_rels',posix.basename(source)+'.rels');
   if(!entries.has(rel))continue;
   const paths=new Map<string,string>();
   tags(await read(rel,MB),(name,a)=>{
    if(name!=='Relationship'||a.TargetMode==='External'||!a.Type?.endsWith('/image')||!a.Target)return;
    const target=posix.resolve('/',posix.dirname(source),a.Target).slice(1);
    if(entries.has(target)&&/^(word|ppt|xl)\/media\/[^/]+\.(png|jpe?g|webp|bmp)$/i.test(target))paths.set(a.Id,target);
   });
   if(!paths.size)continue;
   const used=new Set<string>();
   tags(await read(source,6*MB),(name,a)=>{
    if(name!=='blip'&&name!=='imagedata')return;
    const id=a['r:embed']||a['r:id'];
    if(paths.has(id))used.add(paths.get(id)!);
   });
   for(const name of used){
    if(pictures.length>=12||entries.get(name)!.uncompressedSize>8*MB||total+entries.get(name)!.uncompressedSize>32*MB){limited=true;continue}
    const data=await read(name,8*MB);
    const hash=createHash('sha256').update(data).digest('hex');
    if(seen.has(hash))continue;
    seen.add(hash);
    const number=source.match(/(\d+)\.xml$/)?.[1];
    const part=source.startsWith('ppt/')?'幻灯片 '+number:source.startsWith('xl/')?'绘图 '+number:'正文';
    pictures.push({data,location:part+' · 图片 '+(pictures.length+1)});
   }
  }
  return {pictures,limited};
 }finally{pack.close()}
}
