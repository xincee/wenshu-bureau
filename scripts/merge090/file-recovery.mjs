import {desktopTest} from './desktop-fixture.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
await desktopTest('file-recovery',async({page,app,call,root,snap})=>{
 const folder=root+'/files';mkdirSync(folder);
 for(const file of ['test1.txt','test2.txt','broken.docx'])writeFileSync(folder+'/'+file,'sample text');
 const dir=await call('addRoot',folder,'readonly','ocr');await call('orderSources',dir.id);
 await page.waitForTimeout(1500);await page.reload();const el=id=>page.getByTestId(id);
 await el('section-files').click();await el('nav-all').click();await page.waitForTimeout(450);
 console.log(await call('contentStatus'),await page.locator('.card').count());
 await snap('grid');
 await el('content-errors').waitFor();{await el('content-errors').getByRole('button').click();await page.waitForTimeout(200);assert.match(await el('content-errors').innerText(),/已排队 1/)}
 const cards=page.locator('.grid-scroll .card');
 await cards.first().click();await cards.nth(1).click({modifiers:['Meta']});
 console.log('selected',await page.locator('.card.selected').count());
 await app.evaluate(({ipcMain})=>{ipcMain.removeAllListeners('suku:drag');ipcMain.once('suku:drag',(_,ids)=>globalThis.capturedIds=ids)});
 await cards.first().dispatchEvent('dragstart');await page.waitForTimeout(200);
 const ids=await app.evaluate(()=>globalThis.capturedIds);console.log('ids',ids);assert.equal(ids.length,2);
});
