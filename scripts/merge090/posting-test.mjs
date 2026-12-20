import {desktopTest} from './desktop-fixture.mjs';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import ExcelJS from 'exceljs';
import assert from 'node:assert/strict';

await desktopTest('posting',async({page,root,button,call,snap})=>{
 const number='NB-4693',party='白鹭实业',model='GC-717',currency='USD';
 const id=await call('tradeSave',{kind:'销售',number,party,owner:'林青',company:'宁波云禾',currency,date:'2026-03-02',
  sale:{},lines:[{model,unit:'箱',price:'106.05',quantity:'9'}]});
 const read=async()=>(await call('tradeList')).find(o=>o.id===id);
 const order=await read();
 async function ship(tracking,quantity){
  const token=randomUUID();
  await call('tradeShip',id,{token,date:'2026-03-14',time:'13:13',carrier:'陆运',tracking,items:[{line:order.lines[0].id,quantity}]});
  return token;
 }
 async function paid(reference){
  const token=randomUUID();
  await call('tradeTransfer',id,{token,amount:'145.68',paymentKind:'首付款',date:'2026-03-08',reference});
  return token;
 }
 const transfer=await paid('TS2026-7312');
 await paid('TS2026-7132');
 const shipment=await ship('YD14115','3');
 await ship('YD14151','4');
 const before=await read();
 assert.equal(before.paid,29136);assert.equal(before.lines[0].shipped,7);
 await page.reload();await page.getByTestId('nav-workbench').click();
 const upload=path=>page.locator('.ws-auto input[type=file]').setInputFiles(path);
 const receipt=(no,amount)=>'银行回单\n订单号：'+number+'\n客户：'+party+'\n银行流水号：'+no+'\n到账金额：USD '+amount+'\n到账日期：2026-03-08';
 const send=async(name,text)=>{
  const path=join(root,name+'.txt');
  writeFileSync(path,text);await upload(path);return path;
 };
 const panel=page.getByTestId('posting-review');
 const state=title=>panel.getByText(title,{exact:true}).waitFor({timeout:5000});
 await send('3 月回款凭证',receipt('TS2026-7312','145.86'));
 await state('本笔金额不一致');
 await state('原件比登记多 USD 0.18');
 assert.equal(await button('带入记单').count(),0);
 assert.doesNotMatch(await panel.innerText(),/291\.36/);
 await snap('receipt');
 await panel.getByText('生成核实消息').click();
 const note=panel.getByRole('textbox',{name:'核实消息'});
 assert.match(await note.inputValue(),/TS2026-7312.*145\.86.*145\.68/);
 await note.fill('请只核实这笔回款。');
 await panel.getByText('收起问询').click();
 await button('流水号 TS2026-7312').click();
 await page.locator('.ws-quote').getByText(/第 4 行/).waitFor();
 await button('收起依据').click();
 await button('标为看过').click();
 await button('撤销看过').waitFor();
 assert.deepEqual(await read(),before);
 await call('tradeVoid',id,transfer,'原回单冲正');
 await button('刷新核对').click();await state('仅找到已作废记录');
 await button('标为看过').waitFor();
 const sheet=join(root,'到账明细.xlsx'),file=new ExcelJS.Workbook();
 file.addWorksheet('三月回单').addRows([
  ['Order No.','Customer','Transaction ID','Amount Received','Currency','Payment Date','Transaction Direction','Payment Status'],
  [number,party,'TS2026-7132',145.68,currency,'2026-03-08','Incoming','Settled'],
 ]);
 await file.xlsx.writeFile(sheet);await upload(sheet);
 await state('流水号与金额相符');
 await button('流水号 TS2026-7132').click();
 await page.locator('.ws-quote').getByText(/C2/).waitFor();
 await button('收起依据').click();
 const saved=await read();
 await send('复印件',receipt('TS2026-7132','145.68'));
 await state('资料编号重复');assert.match(await panel.innerText(),/2 份资料/);
 await send('回单待查',receipt('TS2026-7133','145.68'));
 await state('未找到对应流水号');
 const bill='发货单\n订单号：'+number+'\n客户：'+party+'\n物流单号：YD14115\n型号：'+model+'\n发货数量：3 箱\n发货日期：2026-03-14';
 await send('分批发货单',bill);
 await state('运单号与本批数量相符');
 assert.match(await panel.innerText(),/3箱/);assert.doesNotMatch(await panel.innerText(),/7箱|9箱/);
 assert.deepEqual(await read(),saved);
 await call('tradeShipVoid',id,shipment,'撤销这批发货');
 await button('刷新核对').click();await state('仅找到已作废记录');
 const last=await read();
 const path=await send('第二批',bill.replace('YD14115','YD14151'));
 await state('本批数量不一致');await state('原件比登记少 1箱');
 assert.equal(await page.getByTestId('batch-preview').count(),0);
 await page.getByLabel('搜索单据').fill('ts2026-7312');
 await state('仅找到已作废记录');
 await page.getByLabel('搜索单据').fill('ＹＤ１４１５１');
 await state('本批数量不一致');
 await page.getByLabel('搜索单据').fill('');
 await state('本批数量不一致');
 await page.setViewportSize({width:855,height:755});
 await panel.scrollIntoViewIfNeeded();
 assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await snap('parcel');
 writeFileSync(path,bill+'\n更换了原件');
 await button('刷新核对').click();
 await state('无法核验完整原件，已暂停比对');
 assert.equal(await panel.locator('.ws-post-pair').count(),0);
 assert.deepEqual(await read(),last);
 const outgoing=new ExcelJS.Workbook(),other=join(root,'另一份流水.xlsx');
 outgoing.addWorksheet('支票明细').addRows([
  ['订单号','客户','交易流水号','到账金额','币种','收支方向'],
  [number,party,'TS2026-7132',145.68,'USD','支出'],
 ]);
 await outgoing.xlsx.writeFile(other);await upload(other);
 await state('不能确定是收款，请核对收支方向');
 await send('作废回单',receipt('TS2026-7132','145.68'));
 await state('重复文件名提示撤销、退回或支出，请核实');
 assert.equal(await page.getByLabel('选择原始单据').locator('option').count(),7);
 await page.getByText(/与「作废回单.txt」内容相同/).waitFor();
 await send('作废通知',receipt('TS2026-7132','145.68')+'\n备注：另一个文件');
 await state('含撤销、退回或支出信息，请核对原件');
 assert.deepEqual(await read(),last);
 console.log('PASS same-amount transfers, individual waybill, reversal/reopen, XLSX transaction cell, duplicate source, editable question, replaced source and unchanged ledger');
});
