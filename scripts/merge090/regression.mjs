import {readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
for(const name of ['long-document','lattice-desktop']){
 const target='scripts/merge090/'+name+'.generated.mjs';
 const raw=readFileSync('e2e/'+name+'.mjs','utf8');
 const code=process.env.WS_MAC_APP?
  raw.replace(/executablePath:\s*(?:createRequire\(import.meta.url\)|require)\('electron'\),\s*args:\s*\[path.resolve\('\.'\)\]/,
   'executablePath:process.env.WS_MAC_APP,args:[]'):
  raw.replace("path.resolve('.')","path.resolve('../wenshu-merge-090/merged.asar')");
 if(code===raw||code.includes("args:[path.resolve('.')]" ))throw Error('Cannot select isolated desktop target');
 const isolated=code.replace('await app.firstWindow();',"await app.firstWindow();await (await import('./isolated-ai.mjs')).noKeyFixture(app,profile);");
 if(isolated===code)throw Error('Cannot isolate the loopback AI test');
 writeFileSync(target,isolated);
 try{execFileSync(process.execPath,[target],{stdio:'inherit'})}finally{unlinkSync(target)}
}
