import {_electron as electron} from 'playwright-core';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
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
  await page.getByTestId('wb-card-business').click();
 await page.waitForTimeout(900);
 await button("新增销售订单").click();
 const editor=page.locator('.trade-editor:visible');
 for(const [label,v] of Object.entries({'公司':'测试公司','客户':'采购客户','订单号（留空自动编号）':'MY-002','业务员':'小张','型号 1':'RX-20','数量 1':'4','单价 1':'192','运费':'30','约定预付款':'100','成交时间':'2026-01-02T12:34'}))await editor.getByLabel(label,{exact:true}).fill(v);
 await button('添加一行产品').click();
 for(const [label,v] of Object.entries({'型号 2':'A','数量 2':'2','单价 2':'10'}))await editor.getByLabel(label,{exact:true}).fill(v);
 await button('保存销售订单').click();
 await page.waitForTimeout(450);
 console.log((await page.locator('body').innerText()).slice(-300));
 const result=await page.evaluate(async()=>{
 const a=window.suku.call,[o]=await a('tradeList');
 await a('tradeShip',o.id,{token:crypto.randomUUID(),date:'2026-01-07',time:'10:54',items:[{line:o.lines[0].id,quantity:'2'}]});
 for(const [paymentKind,amount] of [['首付款','100'],['尾款','718']])await a('tradeTransfer',o.id,{paymentKind,amount,token:crypto.randomUUID(),date:'2026-01-08',reference:paymentKind});
 const [v]=await a('tradeList');
 const rows=await a('customerLog',{id:crypto.randomUUID(),customer:v.party,contact:'',phone:'',owner:'小张',orderId:v.id,date:'2026-01-09',method:'电话',stage:'初次接洽',content:'已回款',next:'',action:''});
 const p=await a('createProject','模拟项目','',[]);
 return [v.sale.closedAt,v.total,v.balance,v.shipments[0].time,v.transfers.map(t=>t.paymentKind).sort(),rows.length,!!await a('attendanceMonth',null,'2026-01'),!!await a('getBoard',p.id)]
 });
 assert.deepEqual(result,['2026-01-02T12:34',81800,0,'10:54',['首付款','尾款'].sort(),1,true,true]);
 const file=path.join(root,'export.xlsx');
 await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({filePath:file,canceled:false})},file);
 await page.evaluate(async()=>{const a=window.suku.call;await a('tradeExport','销售',(await a('tradeList')).map(o=>o.id))});
 const book=new (createRequire(import.meta.url)('exceljs').Workbook)();
 await book.xlsx.readFile(file);
 assert.deepEqual(book.worksheets[0].getRow(2).values.slice(-2),[100,718]);
 assert.equal(book.worksheets[3].getRow(2).values.at(-1),'10:54');
 await page.locator('.business-tabs').getByText('客户跟进').click();
 await page.getByText('已回款',{exact:true}).first().waitFor();
 await button('MY-002').click();
 await page.locator('#ws-payment').waitFor();
 assert.deepEqual(errors,[]);
 console.log('OK',result)
}finally{await app?.close();rmSync(root,{recursive:true,force:true})}
