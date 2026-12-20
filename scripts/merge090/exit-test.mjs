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
  const {readFileSync}=await import('node:fs');
  const log=path.join(root,'lifecycle.log');
  await app.evaluate(({app,BrowserWindow},file)=>{
   const write=(str)=>process.getBuiltinModule('fs').appendFileSync(file,Date.now()+' '+str+'\n');
   for(const event of ['before-quit','window-all-closed','will-quit','quit'])app.on(event,()=>write(event));
   for(const w of BrowserWindow.getAllWindows()){
    const id=w.id;
    w.on('close',()=>write('close '+id));
    w.on('closed',()=>write('closed '+id));
   }
   write('ready');
  },log);
  const start=Date.now();
  const done=new Promise(resolve=>app.once('close',resolve));
  if(process.argv.includes('--native'))await app.evaluate(({app})=>{setTimeout(()=>app.quit(),100)});
  else void app.close().catch(e=>console.error(e));
  let timer;
  try{
   await Promise.race([done,new Promise((_,fail)=>{timer=setTimeout(()=>fail(Error('Exit timeout')),25000)})]);
   console.log('PASS exit',Date.now()-start);
  }finally{clearTimeout(timer);console.log(readFileSync(log,'utf8'))}
  app=null;
}finally{
 if(app)await app.evaluate(({app})=>{setTimeout(()=>app.exit(1),10)}).catch(()=>{});
 rmSync(root,{recursive:true,force:true});
}
