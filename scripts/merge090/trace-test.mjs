import {_electron as electron} from 'playwright-core';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
const root=mkdtempSync(path.join(tmpdir(),'bureau-business-'));
let app;
try{
  app=await electron.launch({executablePath:process.env.WS_MAC_APP||createRequire(import.meta.url)('electron'),args:process.env.WS_MAC_APP?[]:[path.resolve('../wenshu-merge-090/merged.asar')],
    env:{...process.env,SUKU_E2E:'1',SUKU_NO_OCR:'1',SUKU_DATA_DIR:root,LANG:'zh_CN.UTF-8'}});
  const page=await app.firstWindow();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(20000);
  const button=(name)=>page.getByRole('button',{name,exact:true});
  await page.getByTestId('nav-workbench').click();
 const call=(...args)=>page.evaluate(a=>window.suku.call(...a),args);
 const file=path.join(root,'外贸订单.xlsx');
 const book=new (createRequire(import.meta.url)('exceljs').Workbook)();
 const sheet=book.addWorksheet('六月订单');
 sheet.getCell('A1').value='本月销售';
 sheet.getRow(3).values=['订单号','客户','产品型号','数量','单价','下单日期','公司','币种'];
 sheet.getCell('AA3').value='规格';
 for(const n of [4,7]){
  sheet.getRow(n).values=['WX-912','山海','Model-'+n,n,50,'2026-06-01','海星','CNY'];
  sheet.getCell('AA'+n).value='蓝色'+n;
 }
 await book.xlsx.writeFile(file);
 async function load(path){
  const orig=(await call('tradeImportRead','销售',path)).sheets[0];
  const args=['销售',orig.name,orig.mapping,{company:'海星',currency:'CNY'}];
  const p=await call('tradeImportPreview',...args);
  assert.equal(p.counts.ok,1,JSON.stringify(p.rows[0]?.messages));
  await call('tradeImportCommit',...args,p.token);
  return (await call('tradeList'))[0];
 }
 const copy=path.join(root,'订单备份.xlsx');
 copyFileSync(file,copy);
 const o=await load(file);
 const trace=()=>call('excelTrace',o.id,true);
 const initial=await trace();
 assert.equal(initial.status,'same');
 assert.ok(initial.cells.some(c=>c.address==='AA7'&&c.value==='蓝色7'));
 assert.equal(o.lines.length,2);
 await page.getByTestId('nav-business').click();
 await page.locator('.sales-board article').first().getByText('WX-912',{exact:false}).first().click({timeout:4000});
 await button('核对原表').click({timeout:4000});
 await page.getByText('AA7',{exact:true}).waitFor();
 sheet.getCell('E7').value=80;
 await book.xlsx.writeFile(file);
 await button('重新核对').click();
 await page.getByText('80',{exact:true}).first().waitFor({timeout:4000});
 const check=(await trace()).cells.find(c=>c.address==='E7');
 assert.equal(check.value,'50');assert.equal(check.current,'80');
 await button("E7").click();
 const focused=page.locator(".ws-cell-list [aria-current=true]");
 assert.match(await focused.innerText(),/现值 80/);
 assert.match(await page.locator(".ws-cell-list").innerText(),/Model-7/);
 await page.locator(".ws-trace").scrollIntoViewIfNeeded();
 await page.screenshot({path:'../wenshu-merge-090/excel-trace.png'});
 sheet.getCell('E3').value='报价';
 await book.xlsx.writeFile(file);
 assert.equal((await trace()).cells.find(c=>c.address==='E7').moved,true);
 sheet.getCell('E3').value='单价';
 sheet.getRow(9).values=sheet.getRow(7).values;
 sheet.getCell('G7').value='另一家公司';
 for(const i of [3,4,7,9]){
  const r=sheet.getRow(i),v=r.getCell(4).value;
  r.getCell(4).value=r.getCell(5).value;r.getCell(5).value=v;
 }
 sheet.spliceRows(2,0,['说明']);
 await book.xlsx.writeFile(file);
 const price=async()=> (await trace()).cells.find(c=>c.address==='E7');
 assert.equal((await price()).currentAddress,'D10');
 assert.equal((await price()).current,'80');
 await button('重新核对').click();
 await page.getByText('→ D10',{exact:true}).waitFor({timeout:5000});
 await button('E7').click();
 await page.screenshot({path:'../wenshu-merge-090/trace-rematch.png'});
 sheet.getRow(11).values=sheet.getRow(10).values;
 await book.xlsx.writeFile(file);
 assert.equal((await price()).reason,'匹配到多行');
 assert.equal((await price()).current,undefined);
 sheet.getCell('AA11').value='另一规格';
 await book.xlsx.writeFile(file);
 assert.equal((await price()).currentAddress,'D10');
 sheet.getRow(10).values=[];
 await book.xlsx.writeFile(file);
 assert.equal((await price()).reason,'未找到对应行');
 const wrong=path.join(root,'不匹配.xlsx');copyFileSync(file,wrong);
 rmSync(file);assert.equal((await trace()).status,'unavailable');
 await button('重新核对').click();
 await page.getByText(/原件无法读取/).waitFor();
 const choose=path=>app.evaluate(({dialog},p)=>{dialog.showOpenDialog=async()=>({canceled:!p,filePaths:p?[p]:[]})},path);
 await choose('');assert.equal(await call('excelTrace',o.id,'relink'),null);
 await choose(wrong);await button('重新选择原表').click();
 await page.getByText(/未更改关联/).first().waitFor();
 assert.equal((await trace()).status,'unavailable');
 await choose(copy);await button('重新选择原表').click();
 await button('确认关联 1 张').click();
 await button('核对原表').click();
 await page.getByText(/原件与导入时一致/).first().waitFor();
 assert.equal((await trace()).name,'订单备份.xlsx');
 assert.equal((await trace()).status,'same');
 console.log('PASS reordered rows + columns, different company, duplicate products, split specs, deletion, cancel, wrong and exact relink');
 assert.deepEqual((await call('tradeList'))[0],o);
 await call('tradeTransfer',o.id,{paymentKind:'首付款',amount:'30',token:crypto.randomUUID(),date:'2026-06-02',reference:'REC-311'});
 await call('tradeShip',o.id,{token:crypto.randomUUID(),date:'2026-06-03',time:'10:54',tracking:'SHIP-501',items:[{line:o.lines[0].id,quantity:'2'}]});
 const exported=path.join(root,'second.xlsx');
 await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({filePath:file,canceled:false})},exported);
 await call('tradeExport','销售',[o.id]);
 const output=new (createRequire(import.meta.url)('exceljs').Workbook)();
 await output.xlsx.readFile(exported);
 for(const ws of output.worksheets){
  const contents=JSON.stringify(ws.getSheetValues());
  assert.ok(!contents.includes(root)&&!contents.includes('外贸订单.xlsx'));
  ws.eachRow(row=>row.eachCell(cell=>{if(cell.value==='WX-912')cell.value='WX-913'}));
 }
 await output.xlsx.writeFile(exported);
 const restored=await load(exported);
 const detail=await call('excelTrace',restored.id,true);
 assert.ok(detail.cells.some(c=>c.sheet==='产品明细'&&c.value==='Model-7'));
 assert.ok(detail.cells.some(c=>c.sheet==='收付款流水'&&c.value==='REC-311'));
 assert.ok(detail.cells.some(c=>c.sheet==='发货记录'&&c.value==='SHIP-501'));
 for(const ws of output.worksheets.slice(1))ws.spliceRows(2,0,[]);
 await output.xlsx.writeFile(exported);
 const moved=await call('excelTrace',restored.id,true);
 for(const v of ['SHIP-501','Model-7','REC-311']){
  const c=moved.cells.find(c=>c.value===v&&c.sheet!=='销售台账');
  assert.equal(c.current,c.value,JSON.stringify(c));
  assert.notEqual(c.currentAddress,c.address);
 }
 assert.ok(!JSON.stringify(restored).includes(root));
 assert.deepEqual(errors,[]);
 console.log('PASS blank rows, AA7, multi-product, price change, header change, missing source, cross-sheet products, receipts, shipments, export privacy');
}finally{await app?.close();rmSync(root,{recursive:true,force:true})}
