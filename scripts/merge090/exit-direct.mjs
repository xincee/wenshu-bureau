import {mkdtempSync,cpSync,rmSync,appendFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const root=mkdtempSync(join(tmpdir(),'wenshu-exit-')),app=join(root,'app');
try{
 cpSync('../wenshu-merge-090/merged',app,{recursive:true});
 appendFileSync(join(app,'dist/main.js'),`
;require('electron').app.once('browser-window-created',(_,win)=>{
 win.webContents.once('did-finish-load',()=>setTimeout(()=>{
 console.log('DIRECT_QUIT',Date.now());require('electron').app.quit()
 },1600));
});
require('electron').app.on('quit',()=>console.log('DIRECT_EVENT',Date.now()));
`);
 const child=spawn(createRequire(import.meta.url)('electron'),[app],{env:{...process.env,SUKU_E2E:'1',SUKU_NO_OCR:'1',SUKU_DATA_DIR:join(root,'data')},stdio:['ignore','pipe','pipe']});
 const timer=setTimeout(()=>child.kill('SIGKILL'),65000);
 let log='';
 child.stdout.on('data',buf=>log+=buf);child.stderr.resume();
 const code=await new Promise(resolve=>child.on('close',resolve));
 clearTimeout(timer);console.log(log.slice(-360),'exit',code,Date.now());
 assert.equal(code,0);assert.match(log,/DIRECT_EVENT/);
}finally{rmSync(root,{recursive:true,force:true})}
