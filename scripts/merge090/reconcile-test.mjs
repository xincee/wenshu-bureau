import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
const code=buildSync({entryPoints:['scripts/merge090/reconcile.ts'],write:false,format:'esm'}).outputFiles[0].text;
const {reconcile}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const labels=['合同编号','我方公司','供应商','型号','规格','单价'];
const rows=Array.from({length:160},(_,i)=>['X-330','东岸','供应厂','型'+(i%8),'规格'+Math.floor(i/8),String(500+i)]);
const snapshot=rows.flatMap((row,n)=>row.map((value,i)=>({sheet:'采购',line:n+2,label:labels[i],index:i,value})));
function run(grid){
 const copy=structuredClone(snapshot);
 reconcile(copy,new Map([['采购',grid]]),v=>String(v??''),(x,y)=>x+','+y);
 return copy;
}
for(let j=0;j<6;j++){
 const cols=labels.map((_,i)=>(j+i)%6);
 const result=run([[],labels,...rows.slice().reverse()].map(row=>cols.map(i=>row[i])));
 for(const c of result){
  assert.equal(c.current,c.value);
  assert.equal(c.currentAddress,cols.indexOf(c.index)+','+(rows.length+4-c.line));
 }
}
const duplicate=run([[...labels,'单价'],...rows]);
assert.equal(duplicate.filter(c=>c.moved).length,rows.length);
assert.ok(run([labels,...rows,labels]).every(c=>c.moved));
assert.ok(run([labels,...rows.slice(1)]).slice(0,6).every(c=>!c.current&&c.moved));
console.log('PASS 5760 legacy purchase cell relocations, repeated headers, duplicate column, deleted row');
