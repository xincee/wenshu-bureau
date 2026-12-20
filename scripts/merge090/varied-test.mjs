import {desktopTest} from './desktop-fixture.mjs';
import {join} from 'node:path';
import {randomInt} from 'node:crypto';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';

const seed=Number(process.env.WS_CASE_SEED||randomInt(1,2**31));
console.log('Generated workbook seed',seed);
let x=seed;
const roll=max=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return Math.floor(x*max/2**32)};
const money=n=>(n/100).toFixed(2);
const currencies=['GBP','EUR','USD','CNY'];
const fields=['Order No.','Customer','Model','Unit Price','Qty','Unit','Company','Currency','Order Date',
 'Customer PO','Closed At','Ship by','Freight','Deposit','尾款','Order Total','Sales Rep'];
const keys=fields.map((_,i)=>i);
for(let n=keys.length-1;n>0;n--){const k=roll(n+1);[keys[k],keys[n]]=[keys[n],keys[k]]}
const count=64;
const randomLine=i=>{
 const code='Q'+seed.toString(36).toUpperCase()+'-'+i;
 const amount=roll(90000)+217,quantity=roll(103)+8,shipping=roll(40000);
 const total=amount*quantity+shipping,deposit=roll(Math.floor(total/2));
 const placed='2025-11-'+String(roll(28)+1).padStart(2,'0'),closed=placed+' '+String(roll(15)+8).padStart(2,'0')+':'+String(roll(60)).padStart(2,'0');
 const fields=[code,'Buyer '+i,'M-'+(2000+roll(999)),money(amount),quantity,'PCS','Company '+(i%3),currencies[i%4],placed,
   'BX-'+(8000+i),closed,'2026-02-15',money(shipping),money(deposit),money(total-deposit),money(total),'跟单'+i%3];
 return {code,fields,total};
};
const clean=Array.from({length:count},(_,i)=>randomLine(i));
const incorrect=[randomLine(100),randomLine(101),randomLine(102),randomLine(103)];
incorrect[0].fields[14]='0.01';
incorrect[1].fields[15]=money(incorrect[1].total+1);
incorrect[2].fields[4]='12.5';
incorrect[3].fields[10]='2025-11-04 24:02';

await desktopTest('varied',async({page,root,button,call,snap})=>{
 const {Workbook}=createRequire(import.meta.url)('exceljs');
 const file=join(root,'Dispatch-'+seed+'.xlsx'),wb=new Workbook();
 for(const [suffix,list] of [['Sales',clean.concat(incorrect)],['Other',[randomLine(104)]]]){
  const sheet=wb.addWorksheet(suffix);
  sheet.addRow([suffix==='Sales'?'订单明细':'Quotation']);
  sheet.addRow([]);sheet.addRow(keys.map(i=>fields[i]));
  for(const row of list)sheet.addRow(keys.map(i=>row.fields[i]));
 }
 await wb.xlsx.writeFile(file);
 await page.locator('.ws-auto input[type=file]').setInputFiles(file);
 const preview=page.getByTestId('batch-preview');
 await preview.click();
 const modal=page.locator('.bo-dialog');
 await modal.waitFor();
 const ready=page.getByTestId('batch-ready');
 const blocked=page.getByTestId('batch-blocked');
 if(await ready.count()!==count)console.log('Preview', (await modal.innerText()).slice(0,510));
 assert.equal(await ready.count(),count);
 await button('暂不建单 5').click();
 assert.equal(await blocked.count(),5);
 for(const cause of ['合计、运费或尾款不符','数量或单位待核对','成交时间无效','非明确销售订单'])
  assert.ok((await modal.innerText()).includes(cause),cause);
 for(const o of incorrect)assert.equal(await blocked.filter({hasText:o.code}).count(),1);
 await button('可建单 '+count).click();
 await snap('preview');
 await button('确认新建 '+count+' 单').click();
 await button('撤销上次建单').waitFor({timeout:30000});
 const sales=await call('tradeList');
 assert.equal(sales.length,count);
 for(const {code,fields:f,total} of clean){
  const o=sales.find(item=>item.number===code);
  assert.ok(o,code);
  assert.deepEqual([o.party,o.company,o.owner,o.currency,o.date,o.total,o.balance,o.paid],
    [f[1],f[6],f[16],f[7],f[8],total,total,0]);
  assert.equal(o.transfers.length+o.shipments.length,0);
  assert.deepEqual([o.sale.customerPO,o.sale.closedAt,o.sale.shipBy],[f[9],f[10].replace(' ','T'),f[11]]);
  assert.equal(Number(o.sale.freight),Number(f[12]));
  assert.equal(Number(o.sale.deposit),Number(f[13]));
  assert.equal(o.lines.length,1);
  assert.deepEqual([o.lines[0].model,o.lines[0].unit,Number(o.lines[0].quantity),Number(o.lines[0].price)],[f[2],f[5],f[4],Number(f[3])]);
 }
 const probe=sales.find(o=>o.number===clean[0].code);
 const source=await call('excelTrace',probe.id,true);
 assert.equal(source.cells.find(c=>c.field==='price').address,String.fromCharCode(65+keys.indexOf(3))+'4');
 await button('撤销上次建单').click();await button('确认撤销 '+count+' 单').click();
 await modal.waitFor({state:'hidden'});assert.deepEqual(await call('tradeList'),[]);
 console.log('PASS 17 shuffled columns, 2 worksheets, 4 currencies, 64 sales verified individually, 5 exceptions excluded, correct cell and complete undo');
});
