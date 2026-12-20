import {chromium} from 'playwright-core';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base=resolve('../wenshu-merge-090');
const browser=await chromium.launch({executablePath:process.env.WS_CHROMIUM||chromium.executablePath(),headless:true});
try{
 for(const [width,height,colorScheme] of [[1220,900,'light'],[360,810,'light'],[740,920,'dark']]){
  const page=await browser.newPage({viewport:{width,height},colorScheme,offline:true});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('Non-local request')});
  await page.goto(pathToFileURL(resolve(base,'文枢实测与上手.html')).href);
  const [kit]=await Promise.all([page.waitForEvent('download'),page.locator('a[download]').click()]);
  assert.equal(kit.suggestedFilename(),'文枢演练单据.zip');
  assert.deepEqual(readFileSync(await kit.path()),readFileSync(resolve(base,kit.suggestedFilename())));
  await kit.delete();
  const nav=page.locator('nav a');
  assert.equal(await nav.count(),6);
  for(const link of await nav.all()){
   const id=await link.getAttribute('href');
   await link.click();
   assert.equal(await page.locator(id).count(),1);
   assert.equal(new URL(page.url()).hash,id);
  }
  await page.locator('a.back').click();
  for(const s of await page.locator('summary').all())await s.click();
  const state=await page.evaluate(()=>({
   width:document.documentElement.scrollWidth,
   total:document.images.length,ok:[...document.images].every(i=>i.complete&&i.naturalWidth>0&&i.alt),
   open:[...document.querySelectorAll('details')].every(d=>d.open)
  }));
  assert.ok(state.ok&&state.total===16&&state.open);
  assert.equal(state.width,width);
  assert.deepEqual(errors,[]);
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:resolve(base,'guide-preview-'+width+'.png')});
  await page.close();
  console.log('PASS local guide',width,colorScheme,state.total+' embedded screenshots, all chapters, no network');
 }
}finally{await browser.close()}
