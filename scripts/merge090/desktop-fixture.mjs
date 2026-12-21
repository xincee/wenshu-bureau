import {_electron as electron} from 'playwright-core';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

export async function desktopTest(name,test){
 const root=mkdtempSync(path.join(tmpdir(),'wenshu-'+name+'-'));
 const data=path.join(root,'data'),output=path.resolve('../wenshu-merge-090');
 mkdirSync(data);
 let app,page;
 const errors=[];
 try{
  const executablePath=process.env.WS_MAC_APP||createRequire(import.meta.url)('electron');
  app=await electron.launch({executablePath,args:[...(process.env.WS_MAC_APP?[]:[path.join(output,'merged.asar')]),...(process.platform==='darwin'?['--use-mock-keychain']:[])],
   env:{...process.env,SUKU_E2E:'1',SUKU_NO_OCR:'1',SUKU_DATA_DIR:data,LANG:'zh_CN.UTF-8'}});
  assert.equal(await app.evaluate(({app})=>app.getPath('userData')),data);
  page=await app.firstWindow();
  page.setDefaultTimeout(14000);
  page.on('pageerror',e=>errors.push(e.message));
  const button=name=>page.getByRole('button',{name,exact:true});
  const snap=label=>page.screenshot({path:path.join(output,name+'-'+label+'.png')});
  const call=(...args)=>page.evaluate(a=>window.suku.call(...a),args);
  await page.getByTestId('nav-workbench').click();
  await test({app,page,root,output,button,snap,call});
  assert.deepEqual(errors,[]);
 }catch(e){
  if(page&&!page.isClosed()){
   console.log((await page.locator('body').innerText({timeout:2000}).catch(()=>'' )).slice(-900),errors);
   await page.screenshot({path:path.join(output,name+'-error.png'),timeout:3000}).catch(()=>{});
  }
  console.error(e);throw e;
 }finally{
  if(app){
   const child=app.process();
   const trace=path.join(root,'quit-events.log');
   if(process.env.WS_EXIT_PROBE){
    await app.evaluate(({app},file)=>{
     if(process.env.SUKU_E2E!=='1'||app.getPath('userData')!==process.env.SUKU_DATA_DIR)throw Error('Expected temporary test profile');
     const fs=process.getBuiltinModule('fs');
     for(const e of ['before-quit','will-quit','quit'])app.once(e,()=>fs.appendFileSync(file,e+' '+Date.now()+'\n'));
    },trace);
   }
   const start=Date.now();
   const timer=setTimeout(()=>{
    if(child.exitCode===null&&!child.signalCode){
     console.warn('Debug shutdown timed out, ending this isolated test process only',child.pid);
     child.kill('SIGKILL');
    }
   },25000);
   try{await app.close()}finally{
    clearTimeout(timer);
    if(process.env.WS_EXIT_PROBE)console.log('SHUTDOWN',name,start,existsSync(trace)?readFileSync(trace,'utf8').trim():'no events',
     'elapsed',Date.now()-start,'ms','exit',child.exitCode,'signal',child.signalCode);
   }
  }
  rmSync(root,{recursive:true,force:true});
 }
}
