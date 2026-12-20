// Local fixture only. No model endpoint is needed to inspect the consent boundary.
import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import {createServer} from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root=mkdtempSync(path.join(tmpdir(),'wenshu-long-'));
const profile=path.join(root,'profile'), library=path.join(root,'files');
mkdirSync(profile); mkdirSync(library);
const file=path.join(library,'采购合同.txt');
const tail='尾页唯一条款：质保期满才可结清尾款。';
writeFileSync(file,'采购合同正文。'.repeat(700)+tail);
const server=createServer(async(req,res)=>{
  const bytes=[];
  for await(const part of req) bytes.push(part);
  const request=JSON.parse(Buffer.concat(bytes).toString());
  const input=JSON.parse(request.messages[1].content);
  const repeated=items=>items.filter(p=>p.text==='采购合同正文。').at(-1);
  const answer=input.chunk ? {ids:input.chunk.some(p=>p.text===tail) && repeated(input.chunk)
    ? [repeated(input.chunk).id] : []} : {
      summary:'核对正文',disagreement:'尚待确认',
      rows:[{category:'事实',judgment:'采购合同包含正文',check:'核对尾页',ref:repeated(input.materials)?.id}]
    };
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(answer)}}]}));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let app;
try {
  app=await electron.launch({
    executablePath:createRequire(import.meta.url)('electron'), args:[path.resolve('.')],
    env:{...process.env,SUKU_DATA_DIR:profile,SUKU_E2E:'1',SUKU_NO_OCR:'1',LANG:'zh_CN.UTF-8'}
  });
  const page=await app.firstWindow();
  page.setDefaultTimeout(8000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const call=(method,...args)=>page.evaluate(([m,a])=>window.suku.call(m,...a),[method,args]);
  await page.waitForFunction(()=>!!window.suku);
  await call('aiSaveConfig',{enabled:true,model:'fixture',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1'});
  await call('addRoot',library,'readonly','text');
  const project=await call('createProject','分块范围专项');
  let id;
  for(let i=0;i<100;i++){
    [id]=(await call('fileIdsByPaths',[file])).ids;
    if(id && (await call('getFileText',id)).text?.includes(tail)) break;
    await delay(100);
  }
  assert.ok(id && (await call('getFileText',id)).text?.includes(tail));
  assert.equal((await call('addToProject',project.id,[id])).added,1);
  async function preview(){
    await page.reload();
    await page.getByTestId('nav-project').filter({hasText:project.name||'分块范围专项'}).click();
    await page.getByTestId('lattice-open').click();
    await page.locator('.lattice article').first().waitFor();
  }
  await preview();
  const mode=page.locator('.am-modes button').last();
  const scope=page.getByRole('region',{name:'长文件阅读范围'});
  const check=page.locator('.lattice article input[type=checkbox]').first();
  const body=page.locator('.lattice .lg-source').first();
  assert.equal(await mode.getAttribute('aria-pressed'),'true');
  assert(!(await body.innerText()).includes(tail));
  const search=page.getByTestId('snapshot-search');
  await search.locator('summary').first().click();
  const keywords=search.getByRole('searchbox');
  await keywords.fill('质保期满 尾款');
  await search.getByText(/已收录片段中未找到/).waitFor();
  await check.uncheck();
  await scope.getByRole('button',{name:'切换到普通分析并预览分块'}).click();
  await scope.getByText('退出分块阅读').waitFor();
  assert.match(await page.getByTestId('reading-progress').innerText(),/共 [1-9]\d* 块 · 可复用 0 块/);
  assert(await mode.isDisabled());
  assert.equal(await mode.getAttribute('aria-pressed'),'false');
  assert((await body.innerText()).includes(tail));
  await search.getByText(/找到 1 句/).waitFor();
  await search.locator('details summary').first().click();
  assert.deepEqual(await search.locator('mark').allTextContents(),['质保期满','尾款']);
  assert.equal(await page.getByLabel('分析问题',{exact:true}).inputValue(),'');
  assert(await body.evaluate(el=>el.scrollHeight>el.clientHeight));
  assert(!await check.isChecked());
  assert(await page.getByTestId('lattice-run').isDisabled());
  await check.check();
  assert(await page.getByTestId('lattice-run').isEnabled());
  await scope.getByText('退出分块阅读').click();
  await scope.getByText('预览完整索引并分块阅读').waitFor();
  assert(!(await body.innerText()).includes(tail));
  await search.getByText(/已收录片段中未找到/).waitFor();
  assert.equal(await search.locator('mark').count(),0);
  await mode.click();
  assert.equal(await mode.getAttribute('aria-pressed'),'true');
  await scope.getByRole('button',{name:'切换到普通分析并预览分块'}).click();
  await scope.getByText('退出分块阅读').waitFor();
  await page.getByTestId('lattice-run').click();
  await page.getByTestId('lattice-report').waitFor();
  await page.getByRole('button',{name:'定位引文',exact:true}).first().click();
  const hit=page.locator('.lg-metric-hit:focus');
  await hit.waitFor();
  assert.equal(await hit.innerText(),'采购合同正文。');
  assert((await hit.evaluate(el=>el.nextSibling?.textContent??'')).startsWith(tail));
  console.log('PASS: jump to last occurrence of 700 equal sentences');
  await call('aiSaveConfig',{baseUrl:'https://example.invalid/v1'});
  await preview();
  assert.equal(await scope.count(),0);
  assert(!await check.isChecked());
  assert(await page.getByTestId('lattice-run').isDisabled());
  assert.deepEqual(errors,[]);
  console.log('PASS: local chunk preview, last clause, exclusions, mode reset and remote consent');
} finally {
  server.close();
  await app?.close();
  rmSync(root,{recursive:true,force:true});
}
