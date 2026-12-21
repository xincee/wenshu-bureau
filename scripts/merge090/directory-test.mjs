import {desktopTest} from './desktop-fixture.mjs';
import assert from 'node:assert/strict';
await desktopTest('directory',async({page,snap,call})=>{
 const el=id=>page.getByTestId(id);
 const home=()=>el('nav-workbench').click();
 const capture=async label=>{
   await page.waitForTimeout(220);
   const summary=await page.evaluate(()=>{
     const root=document.querySelector('.modal-mask .modal')||document.querySelector('.page')||document.querySelector('.main');
     return {overflow:document.documentElement.scrollWidth-innerWidth,summary:root?.innerText?.trim().replace(/\s+/g,' ').slice(0,65)};
   });
   console.log(label,summary.overflow,summary.summary);
   await snap(label);
   assert.ok(summary.overflow<=1,label+' has window overflow');
 };
 await page.setViewportSize({width:1180,height:790});
 const search=page.getByRole('searchbox',{name:'查找功能'});
 await search.fill('报销');await el('wb-card-expenses').waitFor();
 assert.equal(await el('wb-card-attendance').isVisible(),false);
 await search.press('Escape');
 await el('wb-card-attendance').waitFor();
 await capture('workbench');
 for(const id of ['projects','knowledge','worklog','admin','business','hr','attendance','payroll','expenses','commitments','procurement','seal-studio','social','reminders','rules','versions','dupes','batches','vault']){
   await home();
   await el('wb-card-'+id).click();
   await capture(id);
   if(id==='admin'){
    const tabs=await page.locator('[data-testid^=admin-tab-]').evaluateAll(nodes=>nodes.map(n=>n.dataset.testid));
    assert.ok(tabs.length===15);
    for(const tab of tabs){
      if(!await el(tab).isVisible()){
        const index=await el(tab).evaluate(n=>Array.from(n.parentElement.parentElement.children).indexOf(n.parentElement)-1);
        await page.locator('.ws-domains button').nth(index).click();
      }
      await el(tab).click();
      if(tab==='admin-tab-invoices')await el('invoice-export-csv').waitFor();
      assert.equal(await el(tab).getAttribute('class'),'on');
      await capture(tab);
    }
   }
   if(await page.locator('.modal-mask:visible').count())await page.keyboard.press('Escape');
   if(await page.locator('.modal-mask:visible').count())await page.reload();
 }
 for(const id of ['home','inbox','all','radar','overview']){
   await home();
   if(id!=='overview')await el(id==='radar'?'section-more':'section-files').click();
   if(id==='home')await capture('files');
   await el('nav-'+id).click();
   await capture('nav-'+id);
 }
 await home();
 await page.locator('.ws-bottom .ws-entry').last().click();
 const settings=page.locator('.settings-nav button');
 await settings.first().waitFor();
 for(let i=0;i<await settings.count();i++){
   const tab=settings.nth(i);
   await tab.click();
   if(await tab.getAttribute('data-testid')==='settings-tab-backup'){
     await el('backup-keep-select').selectOption('14');
     await page.waitForFunction(async()=> (await window.suku.call('getState')).config.autoBackupKeep===14);
     await el('check-db').click();await page.getByText(/数据库正常/).waitFor();
   }
   await capture(await tab.getAttribute('data-testid'));
 }
 await page.keyboard.press('Escape');
 await page.setViewportSize({width:900,height:660});
 await call('saveConfig',{theme:'hazard-dark'});
 await page.reload();await home();
 await capture('narrow-dark');
 await el('wb-card-admin').click();await capture('narrow-admin');
 await home();
 await el('section-files').click();await capture('narrow-files');
 await page.keyboard.press('Escape');
 await el('wb-card-attendance').click();await capture('narrow-attendance');
 await page.keyboard.press('Escape');
 await call('saveConfig',{theme:'hazard-light'});await page.reload();await home();
 await capture('narrow-light');
 await el('lang-toggle').click();await capture('narrow-english');
});
