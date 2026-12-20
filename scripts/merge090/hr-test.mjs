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
 await page.setViewportSize({width:1260,height:850});
 await page.getByTestId('wb-card-attendance').click();
 const hr=page.locator('.att-modal');
 await hr.locator('.att-day').first().waitFor();
 const snap=async name=>{await page.screenshot({path:'../wenshu-merge-090/'+name+'.png'})};
 await snap('empty');
 await hr.getByPlaceholder('例如 A012').fill('HR-028');
 await hr.getByRole('button',{name:/添加员工/}).click();
 await hr.getByLabel('班制').selectOption({label:'大小周'});
 await snap('staff');
 await page.setViewportSize({width:850,height:700});
 await snap('small');
 assert.deepEqual(errors,[]);
}finally{await app?.close();rmSync(root,{recursive:true,force:true})}
