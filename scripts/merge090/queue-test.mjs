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
 const {mkdirSync}=await import('node:fs');
 const doc=(dir,name,text)=>{
  mkdirSync(path.join(root,dir),{recursive:true});
  const file=path.join(root,dir,name+'.txt');writeFileSync(file,text);return file;
 };
 const order='订单号：HB-497\n客户：青禾实业\n型号：BD-2\n数量：10\n单价：50\n合计：';
 const a=doc('one','订单',order+'500'),b=doc('two','订单',order+'510');
 const c=doc('three','客户备注','下周确认发货时间');
 const d=doc('four','确认单',order.replace('HB-497','KS-314').replace('青禾实业','远洲贸易')+'500');
 await page.locator('.ws-auto input[type=file]').setInputFiles([a,b,c,d]);
 await button('整理到文件夹 · 4 份').waitFor();
 const nav=page.locator('.ws-result-nav button');
 assert.match(await nav.first().innerText(),/合计不一致/);
 assert.match(await nav.nth(1).innerText(),/单号缺失/);
 const names=await page.getByLabel('选择原始单据').locator('option').allTextContents();
 assert.equal(new Set(names).size,2);
 await page.locator('.ws-auto-list').getByText('合计不一致',{exact:true}).click();
 await page.locator('.ws-compare blockquote').nth(1).waitFor();
 await page.screenshot({path:'../wenshu-merge-090/queue.png'});
 await page.setViewportSize({width:860,height:740});
 await page.screenshot({path:'../wenshu-merge-090/queue-narrow.png'});
 assert.ok(await page.locator('.ws-auto').evaluate(e=>e.scrollWidth<=e.clientWidth+2));
 await page.getByLabel('搜索单据').fill('无人匹配');
 await button('查看全部').click();
 await nav.nth(2).click();
 await button('带入记单').click();
 await page.getByLabel('订单原文').waitFor({state:'visible'});
 assert.match(await page.getByLabel('订单原文').inputValue(),/KS-314/);
 console.log('PASS order priority, duplicate names, narrow view, search reset, direct adoption');
}catch(e){console.error(e);throw e}finally{if(app)await app.evaluate(({app})=>{setTimeout(()=>app.exit(0),20)}).catch(()=>{});rmSync(root,{recursive:true,force:true})}
