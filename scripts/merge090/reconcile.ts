// Recover identity labels for older snapshots saved before field mappings were retained.
const legacy:Record<string,string>={
 订单号:'number',订单编号:'number',单号:'number',合同号:'number',合同编号:'number',采购单号:'number',
 公司:'company',我方公司:'company',签约公司:'company',所属公司:'company',
 客户:'party',供应商:'party',往来单位:'party',客户名称:'party',供应商名称:'party',
 产品型号:'products','型号 / 产品':'products',产品:'products',品名:'products',型号:'products',
 规格:'spec',规格型号:'spec',回单号:'receipt',物流单号:'tracking'
};
type Cell={line:number,index:number,label:string,value:string,field?:string,moved?:boolean,reason?:string,current?:string,currentAddress?:string};
const field=(c:Cell)=>c.field??legacy[c.label];
function group<T>(list:T[],key:(x:T)=>string){
 const out=new Map<string,T[]>();
 for(const item of list){
  const id=key(item);
  if(!out.has(id))out.set(id,[]);
  out.get(id)!.push(item);
 }
 return out;
}
export function reconcile(cells:any[],grids:Map<string,any>,text:(v:any)=>string,address:(n:number,r:number)=>string){
 const fail=(list:Cell[],reason:string)=>list.forEach(c=>{c.moved=true;c.reason=reason});
 for(const [sheet,items] of group(cells,c=>c.sheet)){
  const grid=grids.get(sheet);
  if(!grid){fail(items,'工作表缺失');continue}
  const lines=[...group<Cell>(items,c=>String(c.line)).values()];
  const numbers=new Set(items.filter(c=>field(c)==='number').map(c=>c.label));
  if(numbers.size!==1){fail(items,'需核对单号列');continue}
  const number=[...numbers][0];
  const labels=new Set(items.map(c=>c.label));
  const heads=grid.map((r:any[])=>r.map(text)).map((r:string[],i:number)=>({r,i}))
   .filter(({r}:any)=>r.includes(number)&&r.some((v:string)=>v!==number&&labels.has(v)));
  if(heads.length!==1){fail(items,'无法确定表头');continue}
  const {r:head,i}=heads[0];
  const columns=new Map<string,number>();
  head.forEach((v:string,n:number)=>{if(v)columns.set(v,columns.has(v)?-1:n)});
  const col=(c:Cell)=>columns.get(c.label)??-1;
  const candidates=new Map<string,Map<string,number[]>>();
  const used=new Map<number,Cell[][]>();
  for(const line of lines){
   const keys=line.filter(c=>['number','company','party','products','spec','receipt','tracking'].includes(field(c)));
   if(!keys.some(c=>field(c)==='number')||keys.some(c=>col(c)<0)){fail(line,'关键列缺失或重复');continue}
   const signature=JSON.stringify(keys.map(col));
   if(!candidates.has(signature)){
    const rows=Array.from({length:grid.length-i-1},(_,n)=>i+1+n);
    candidates.set(signature,group(rows,n=>JSON.stringify(keys.map(c=>text(grid[n]?.[col(c)])))));
   }
   const hits=candidates.get(signature)!.get(JSON.stringify(keys.map(c=>c.value)))||[];
   if(hits.length!==1){fail(line,hits.length?'匹配到多行':'未找到对应行');continue}
   if(!used.has(hits[0]))used.set(hits[0],[]);
   used.get(hits[0])!.push(line);
  }
  for(const [n,matched] of used){
   if(matched.length!==1){fail(matched.flat(),'原记录重复');continue}
   for(const c of matched[0]){
    if(col(c)<0){fail([c],'列名变化或重复');continue}
    c.current=text(grid[n][col(c)]);
    c.currentAddress=address(col(c),n+1);
   }
  }
 }
}
