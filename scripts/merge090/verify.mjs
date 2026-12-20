import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,createWriteStream,mkdirSync,readdirSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const scripts=dirname(fileURLToPath(import.meta.url));
const base=resolve(scripts,'../../../wenshu-merge-090');
const executable=process.env.WS_MAC_APP;
const checksum=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const code=checksum(join(base,'merged.asar'));
if(executable)assert.equal(checksum(resolve(dirname(executable),'../Resources/app.asar')),code,'mac app does not match merged.asar');
const dir=join(base,'qa-'+new Date().toISOString().replace(/\D/g,''));
mkdirSync(dir);
const all=[...readdirSync(scripts).filter(name=>name.endsWith('-test.mjs')).map(n=>n.slice(0,-9)),
 'check','exit-direct','regression'];
const args=process.argv.slice(2),todo=args.length?args:all;
for(const name of todo)assert.ok(all.includes(name),'unknown test '+name);
const result={started:new Date().toISOString(),asar:code,platform:process.platform,app:executable||'merged.asar',tests:[]};
console.log('Report',dir);
for(const name of todo){
 const target=join(scripts,name+(name==='exit-direct'||name==='regression'||name==='check'?'':'-test')+'.mjs');
 const path=join(dir,name+'.log'),file=createWriteStream(path);
 const start=Date.now(),detached=process.platform!=='win32';
 const test=spawn(process.execPath,[target],{cwd:resolve(scripts,'../..'),detached,stdio:['ignore','pipe','pipe']});
 test.stdout.pipe(file,{end:false});test.stderr.pipe(file,{end:false});
 let timeout=false;
 const timer=setTimeout(()=>{
  timeout=true;
  // Own isolated test group only. Never target other Electron or desktop sessions.
  try{if(detached)process.kill(-test.pid,'SIGKILL');else test.kill('SIGKILL')}catch{}
 },name==='regression'?600000:135000);
 const exit=await new Promise(done=>test.once('close',done));
 clearTimeout(timer);
 await new Promise(done=>file.end(done));
 const log=readFileSync(path,'utf8');
 const ok=exit===0&&!timeout&&!log.includes('Debug shutdown timed out');
 result.tests.push({name,exit,timeout,ok,ms:Date.now()-start});
 writeFileSync(join(dir,'results.json'),JSON.stringify(result,null,2));
 console.log(ok?'PASS':'FAIL',name,(Date.now()-start)+'ms');
 if(!ok)console.error(log.slice(-480));
}
assert.equal(code,checksum(join(base,'merged.asar')),'app changed during verification');
const count=result.tests.filter(t=>t.ok).length;
console.log(count+'/'+todo.length,'passed',code);
if(count!==todo.length)process.exitCode=1;
