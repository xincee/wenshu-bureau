import {desktopTest} from './desktop-fixture.mjs';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

await desktopTest('shipment',async({page,root,button,call,snap})=>{
 const item={model:'GX-26',unit:'箱',quantity:'32',price:'10.21'};
 const input={kind:'销售',number:'JY-E3992',party:'棠山商贸',owner:'张晴',company:'锦业机械',currency:'EUR',date:'2025-12-05',
  sale:{shipBy:'2026-12-20',deposit:'120.65',freight:'10.00'},lines:[item,{...item,model:'GX-27',quantity:'1',price:'50'}]};
 const id=await call('tradeSave',input);
 const read=async()=>(await call('tradeList')).find(o=>o.id===id);
 const order=await read();
 const ship=async n=>{
  const token=randomUUID();
  await call('tradeShip',id,{token,date:'2026-01-05',time:'11:41',items:[{line:order.lines[0].id,quantity:String(n)}]});
  return token;
 };
 const pay=async(amount,paymentKind)=>{
  const token=randomUUID();
  await call('tradeTransfer',id,{token,amount,paymentKind,date:'2026-01-05',reference:randomUUID()});
  return token;
 };
 await ship(14);
 const deleted=await ship(3);
 await call('tradeShipVoid',id,deleted,'撤销模拟发货');
 await pay('66.02','首付款');await pay('60.00','尾款');
 await call('tradeVoid',id,await pay('2.00','首付款'),'撤销模拟流水');
 const original=await read();
 assert.equal(original.total,38672);
 assert.equal(original.lines[0].shipped,14);
 const files=['回签单','配货单'].map((n,i)=>{
  const f=join(root,n+'.txt');
  writeFileSync(f,'订单号：'+input.number+'\n客户：'+input.party+'\n型号：'+item.model+'\n数量：'+[11,26][i]+' 箱\n单价：EUR '+item.price);
  return f;
 });
 await page.reload();
 await page.getByTestId('nav-workbench').click();
 await page.locator('.ws-auto input[type=file]').setInputFiles(files);
 await page.locator('.ws-auto-list').getByText('数量不一致',{exact:true}).click();
 const trial=page.getByTestId('shipment-trial');
 await trial.getByText('已发 14箱').waitFor();
 for(const text of ['首付差 EUR 54.63','超发 3箱','还需发 12箱','整单 EUR 172.31','未收 199.44'])
  assert.ok((await trial.innerText()).includes(text),text);
 await snap('compare');
 await page.getByTestId('decision-send').click();
 await button('确认加入看板').click();
 await button('去看板处理').click();
 await page.getByTestId('order-desk').click();
 await trial.getByText('已发 14箱').waitFor();
 await snap('desk');
 await page.getByTestId('decision-editor').getByTestId('open-trial-order').click();
 await page.locator('.ws-business #ws-payment').waitFor();
 assert.ok((await page.locator('.ws-business').innerText()).includes(input.number));
 await page.keyboard.press('Escape');
 await page.locator('.ws-business').waitFor({state:'detached'});
 await trial.getByText('已发 14箱').waitFor();
 assert.deepEqual(original,await read());
 await ship(1);
 const unknown=await pay('9.99','未分类');
 await button('刷新试算').click();
 await trial.getByText('已发 15箱').waitFor();
 await trial.getByText(/另有 EUR 9.99 未分类/).waitFor();
 await call('tradeVoid',id,unknown,'更正分类');
 await pay('54.63','首付款');
 await button('刷新试算').click();
 await trial.getByText('首付已登记齐').waitFor();
 await trial.locator('summary').click();
 await trial.evaluate(el=>el.scrollIntoView({block:'center'}));
 await snap('refresh');
 await call('tradeSave',{...input,company:'同号另一家公司'});
 await button('刷新试算').click();
 await page.getByTestId('shipment-notice').getByText(/多家公司/).or(page.getByTestId('shipment-notice').filter({hasText:'多家公司'})).first().waitFor();
 assert.equal(await trial.count(),0);
 console.log('PASS shipping preview, 2 lines and fees, net posted amounts, receipts with missing category, shipment cancellation, order ambiguity and refresh');
});
