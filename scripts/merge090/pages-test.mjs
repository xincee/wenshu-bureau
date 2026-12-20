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
 await page.setViewportSize({width:1180,height:820});
 for(const id of ['admin','social','reminders','worklog','knowledge']){
  await page.getByTestId('nav-workbench').click();
  await page.getByTestId('wb-card-'+id).click();
  await page.waitForTimeout(350);
  await page.screenshot({path:'../wenshu-merge-090/panel-'+id+'.png'});
  console.log(id,await page.evaluate(()=>Array.from(document.querySelectorAll('button,input,select,textarea')).filter(el=>el.offsetWidth&&getComputedStyle(el).fontFamily.includes('Arial')).slice(0,6).map(el=>el.outerHTML.slice(0,75))));
 }
 assert.deepEqual(errors,[]);
}finally{await app?.close();rmSync(root,{recursive:true,force:true})}
