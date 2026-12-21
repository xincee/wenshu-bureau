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
 const el=(id)=>page.getByTestId(id);
 const side=page.locator('.ws-sidebar');
 await page.setViewportSize({width:1140,height:760});
 await side.waitFor();await el('nav-workbench').click();
 assert.equal(await side.locator('.ws-pinned > :visible').count(),5);
 await page.screenshot({path:'../wenshu-merge-090/sidebar.png'});
 await el('section-more').click();
 await el('nav-contacts').focus();
 await page.keyboard.press('Enter');
 await page.locator('.customer-log').waitFor();
 await page.keyboard.press('Escape');
 await el('nav-business').click();
 await button('新增销售订单').waitFor();
 await page.keyboard.press('Escape');
 const verify=async(group,ids)=>{
  await el('section-'+group).click();
  for(const id of ids)await el('nav-'+id).waitFor();
  assert.equal(await side.locator('dialog[open]').count(),1);
 };

 await verify('files',['home','inbox']);
 await el('side-toggle-folders').click();
 await page.keyboard.press('Escape');
 await verify('more',['knowledge','worklog','rules','versions','batches','admin','attendance','payroll','radar','social']);
 await page.screenshot({path:'../wenshu-merge-090/sidebar-open.png'});
 await el('nav-attendance').click();await page.locator('.att-calendar').waitFor();
 await page.keyboard.press('Escape');
 await el('nav-overview').click();await el('overview-page').waitFor();
 await page.evaluate(()=>window.suku.call('createProject','验证项目','',[]));
 await page.reload();
 await el('nav-project').filter({hasText:'验证项目'}).click();
 await el("empty-tools").click();
 await el('lattice-open').waitFor();
 assert.deepEqual(errors,[]);
 console.log('PASS five pinned items, keyboard, customers, sales, two directories, attendance, overview, project');
}finally{await app?.close();rmSync(root,{recursive:true,force:true})}
