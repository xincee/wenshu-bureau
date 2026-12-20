import {_electron as electron} from 'playwright-core';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {readFileSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
const root=mkdtempSync(path.join(tmpdir(),'bureau-business-'));
let app;
try{
  app=await electron.launch({executablePath:process.env.WS_MAC_APP||createRequire(import.meta.url)('electron'),args:process.env.WS_MAC_APP?[]:[path.resolve('../wenshu-merge-090/merged.asar')],
    env:{...process.env,SUKU_E2E:'1',SUKU_DATA_DIR:root,LANG:'zh_CN.UTF-8'}});
  const page=await app.firstWindow();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(25000);
  const button=(name)=>page.getByRole('button',{name,exact:true});
  await page.getByTestId('nav-workbench').click();
 const {renameSync,statSync,utimesSync}=await import('node:fs');
 const dir=path.join(root,'orders');mkdirSync(dir);
 const file=path.join(dir,'销售订单.txt');
 const memo='订单号：AX-792\n客户：秋枫贸易\n型号：EF-09\n数量：13\n单价：100\n合计：1300';
 writeFileSync(file,memo);
 const call=(...args)=>page.evaluate(a=>window.suku.call(...a),args);
 const r=await call('addRoot',dir,'readonly','ocr');
 await call('orderSources',r.id);
 async function ready(previous){
  for(let i=0;i<120;i++){
   const d=(await call('orderSources')).docs[0];
   if(d?.status==='ok'&&d.version!==previous)return d;
   await page.waitForTimeout(200);
  }
  throw Error(JSON.stringify(await call('orderSources')));
 }
 const doc=await ready();
 const read=(d=doc)=>call('orderSourceText',d.id,d.version);
 assert.match(await read(),/1300/);
 renameSync(dir,dir+'-off');
 await assert.rejects(read());
 renameSync(dir+'-off',dir);
 const stamp=statSync(file).mtimeMs;
 writeFileSync(file,memo.replace('1300','1400'));
 utimesSync(file,new Date(),(stamp+450)/1000);
 await assert.rejects(read());
 await call('rescan',r.id);
 const next=await ready(doc.version);
 assert.match(await read(next),/1400/);
 await assert.rejects(read());
 await call('orderSources',0);
 await assert.rejects(read(next));
 await call('orderSources',r.id);
 assert.match(await read(next),/1400/);
 rmSync(file);
 await assert.rejects(read(next));
 console.log('PASS offline, rapid same-size replacement, rescan, stale version, disconnect, reconnect, deletion');
}finally{await app?.close();rmSync(root,{recursive:true,force:true})}
