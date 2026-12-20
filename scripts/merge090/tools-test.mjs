import {_electron as electron} from 'playwright-core';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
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
  page.setDefaultTimeout(5000);
  await page.getByTestId('nav-workbench').click();
 await page.evaluate(async()=>{await window.suku.call('createProject','验证工具','',[])});
 await page.reload();
 await page.getByTestId('nav-project').filter({hasText:'验证工具'}).click();
 await page.getByTestId('project-tools').click();
 await page.getByText('图表、情景推演与语义关联',{exact:true}).waitFor();
 await page.locator('.modal-mask').getByText('把这个项目的材料放到画布上',{exact:true}).waitFor();
 assert.deepEqual(errors,[]);
 try{
  await page.keyboard.press('Escape');
  await page.getByText('图表、情景推演与语义关联',{exact:true}).waitFor({state:'detached'});
  const expand=page.getByTestId('empty-tools');
  await expand.waitFor();
  assert.equal(await expand.getAttribute('aria-expanded'),'false');
  assert.equal(await page.getByTestId('lattice-open').count(),0);
  await expand.click();
  await page.getByTestId('lattice-open').waitFor();
  assert.equal(await page.getByTestId('lattice-open').isDisabled(),true);
  await expand.click();
  await page.getByTestId('empty-note').click();
  const message='对比交付时间和备用产线';
  await page.locator('.pb-edit').fill(message);
  await page.locator('.pb-edit').blur();
  await page.getByTestId('lattice-open').waitFor();
  assert.equal(await page.getByTestId('lattice-open').isEnabled(),true);
  await page.getByTestId('lattice-open').click();
  await page.getByTestId('lattice-run').waitFor();
  await page.keyboard.press('Escape');
  await page.getByTestId('lattice-run').waitFor({state:'detached'});
  await page.getByTestId('project-tools').click();
  await page.locator('.modal-mask').getByText(message,{exact:true}).first().waitFor();
  await page.keyboard.press('Escape');
  await page.getByTestId('lattice-open').waitFor();
  await page.getByText(message,{exact:true}).first().waitFor();
  assert.equal(await page.getByTestId('empty-tools').count(),0);
  assert.deepEqual(errors,[]);
 }catch(err){
  console.error(errors,(await page.locator('body').innerText()).slice(-1000));
  await page.screenshot({path:path.resolve('../wenshu-merge-090/tools-close-error.png')});
  throw err;
 }
 console.log('PASS project tools, stable empty state, note handoff, analysis preview and return to the populated board')
}finally{await app?.close();rmSync(root,{recursive:true,force:true})}
