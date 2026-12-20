import {desktopTest} from './desktop-fixture.mjs';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';

await desktopTest('continuous',async({root,page,snap,button,call})=>{
 const add=async docs=>{
  const files=docs.map(([fileName,number,party,fields])=>{
   const f=join(root,fileName+'.txt');
   writeFileSync(f,[number&&'订单号：'+number,'客户：'+party,...fields].filter(Boolean).join('\n'));
   return f;
  });
  await page.locator('.ws-auto input[type=file]').setInputFiles(files);
 };
 const find=page.getByLabel('搜索单据'),panel=page.locator('.ws-review-detail');
 const group=panel.locator('h3'),tabs=panel.locator('.ws-compare .ws-switches');
 const nav=page.locator('.ws-result-nav button');
 const progress=panel.locator('.ws-review-bar [role=status]');
 const draft=await call('salesInbox');
 await add([
  ['补充材料','','海棠商行',['明天送样']],
  ['发出版本','XT-332','朗达物资',['合计：1500']],
  ['确认版本','XT-332','朗达物资',['合计：1580']],
  ['订单一','BR-884','启林制造',['型号：P-28','数量：7','交期：2027/2/9']],
  ['订单二','BR-884','启林制造',['型号：P-28','数量：9','交期：2027/2/10']],
 ]);
 await button('整理到文件夹 · 5 份').waitFor();
 await button('待核对 3').click();
 await button('对照差异').click();
 await button('看过，下一项').waitFor();
 assert.match(await tabs.locator('[aria-pressed=true]').innerText(),/交期/);
 await button('看过，下一项').click();
 await panel.getByText(/第 4 行.*数量：7/).waitFor();
 assert.match(await progress.innerText(),/1 \/ 4/);
 await snap('wide');
 await button('跳过').click();
 await button('看过，下一项').waitFor();
 assert.match(await group.innerText(),/朗达物资/);
 await button('看过，下一项').click();
 await panel.getByText('海棠商行',{exact:true}).first().waitFor();
 assert.match(await progress.innerText(),/2 \/ 4/);
 await button('看过，下一项').click();
 await button('标为看过').waitFor();
 assert.match(await group.innerText(),/启林制造/);
 assert.equal(await tabs.locator('[aria-pressed=true]').innerText(),'数量 · P-28');
 await page.setViewportSize({width:850,height:740});
 await snap('narrow');
 assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await button('返回工作台').click();
 await button('查看 5 份资料').click();
 await button('标为看过').waitFor();
 assert.equal(await button('待核对 3').getAttribute('aria-pressed'),'true');
 await find.fill('BR-884');
 assert.equal(await nav.count(),1);
 assert.match(await progress.innerText(),/1 \/ 2/);
 await button('标为看过').click();
 await panel.getByText('本次已全部看过').waitFor();
 await button('撤销看过').click();
 assert.match(await progress.innerText(),/1 \/ 2/);
 await button('标为看过').click();
 await find.fill('');
 assert.equal(await nav.count(),3);
 assert.equal(await nav.filter({hasText:'已看过'}).count(),3);
 await add([['新交期','BR-884','启林制造',['交期：2027/2/15']]]);
 await button('整理到文件夹 · 6 份').waitFor();
 await button('对照差异').click();
 await panel.getByText(/第 3 行.*2027\/2\/15/).waitFor();
 await button('标为看过').waitFor();
 assert.match(await progress.innerText(),/3 \/ 4/);
 assert.equal(await tabs.locator('[aria-pressed=true]').innerText(),'交期');
 assert.deepEqual(await call('tradeList'),[]);
 assert.deepEqual(await call('salesInbox'),draft);
 console.log('PASS per-model and per-field marks, skip, wrap, scoped search, undo, re-entry, new revision and no writes');
});
