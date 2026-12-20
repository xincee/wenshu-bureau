import {desktopTest} from './desktop-fixture.mjs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';

await desktopTest('sheet-guard',async({page,root,button,call,snap})=>{
 const {Workbook}=createRequire(import.meta.url)('exceljs');
 const prefix=randomUUID().slice(0,6).toUpperCase();
 const id=n=>'PX-'+prefix+'-'+n;
 const heads=['单号','买方','型号','单价','数量','单位','公司','币种','订单日期'];
 const data=i=>[id(i),'演示客户'+i,'MT-'+(103+i),32.14,4,'卷','演示制造','EUR','2025-04-19'];
 async function workbook(name,sheet,head,rows,title=''){
  const f=join(root,name+'.xlsx'),wb=new Workbook(),w=wb.addWorksheet(sheet);
  if(title)w.addRow([title]);
  w.addRow(head);
  for(const r of rows)w.addRow(r);
  await wb.xlsx.writeFile(f);
  return f;
 }
 const dup=await workbook('客户回传','五月',[...heads,'单价'],[[...data(1),25.87],[...data(2),51.02]]);
 const quote=await workbook('客户报价单','出口部',heads,[data(3)]);
 const tax=await workbook('五月附件','订单',[...heads,'折扣金额'],[[...data(4),3.17]]);
 const add=async files=>page.locator('.ws-auto input[type=file]').setInputFiles(files);
 await add([dup,quote,tax]);
 await button('整理到文件夹 · 3 份').waitFor();
 const preview=page.getByTestId('batch-preview'),ready=page.getByTestId('batch-ready');
 await preview.click();
 const modal=page.locator('.bo-dialog');
 await modal.waitFor();
 console.log('Before choosing price column, ready count',await ready.count());
 await snap('initial');
 assert.equal(await ready.count(),0,'A duplicate column, a quotation or a discounted order must not be preselected');
 await modal.getByRole('button',{name:'取消'}).click();
 assert.deepEqual(await call('tradeList'),[]);
 const choice=page.getByTestId('intake-columns');
 const apply=button('按所选列重新识别');
 await choice.waitFor();
 assert.equal(await choice.getByRole('radio').count(),2);
 assert.equal(await apply.isDisabled(),true);
 await choice.getByRole('radio',{name:'五月 单价 J1'}).check();
 await snap('choose');
 await apply.click();
 await choice.waitFor({state:'detached'});
 await preview.click();
 await button('确认新建 2 单').waitFor();
 assert.equal(await ready.count(),2);
 for(const [n,value] of [[1,'103.48'],[2,'204.08']]){
  const row=ready.filter({hasText:id(n)});
  await row.locator('summary').click();
  assert.ok((await row.innerText()).includes('EUR '+value));
  assert.ok((await row.innerText()).includes('J'+(n+1)));
 }
 await button('暂不建单 2').click();
 assert.equal(await page.getByTestId('batch-commit').count(),0);
 assert.match(await modal.innerText(),/非明确销售订单/);
 assert.match(await modal.innerText(),/另有费用、折扣或税费/);
 await snap('blocked');
 await button('返回可建单列表').click();
 await button('确认新建 2 单').click();
 await button('撤销上次建单').waitFor();
 const orders=await call('tradeList');
 assert.equal(orders.length,2);
 for(const [n,total] of [[1,10348],[2,20408]]){
  const order=orders.find(o=>o.number===id(n));
  assert.equal(order.total,total);
  const proof=await call('excelTrace',order.id,true);
  assert.equal(proof.cells.find(c=>c.field==='price').address,'J'+(n+1));
 }
 await button('撤销上次建单').click();await button('确认撤销 2 单').click();
 await modal.waitFor({state:'hidden'});assert.deepEqual(await call('tradeList'),[]);
 const other=await workbook('下一本工作簿','六月',[...heads,'单价'],[[...data(5),99.01]]);
 await add([other]);await choice.waitFor();
 assert.equal(await choice.locator('input:checked').count(),0);
 await page.setViewportSize({width:835,height:720});
 await choice.getByRole('radio',{name:'六月 单价 D1'}).check();
 assert.ok(await choice.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await snap('narrow');
 await apply.click();await choice.waitFor({state:'detached'});
 await preview.click();await button('确认新建 3 单').waitFor();
 assert.match(await ready.filter({hasText:id(5)}).innerText(),/128.56/);
 assert.deepEqual(await call('tradeList'),[]);
 console.log('PASS duplicate price guard, per-sheet sample selection, quotation and discount exclusions, legacy header position, local cell references, undo and next-file isolation');
});
