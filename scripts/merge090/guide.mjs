import {readFileSync,writeFileSync,statSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const scripts=dirname(fileURLToPath(import.meta.url)),base=resolve(scripts,'../../../wenshu-merge-090');
const get=f=>readFileSync(f,'utf8');
const qa=get(join(base,process.argv[2]||'qa-release.log'));
const suite=get(join(base,process.argv[3]||'suite-release.log'));
const dir=qa.match(/^Report (.*)$/m)?.[1];
assert.ok(dir&&dirname(dir)===base);
const results=JSON.parse(get(join(dir,'results.json')));
const sha=createHash('sha256').update(readFileSync(join(base,'merged.asar'))).digest('hex');
const tests=[...readdirSync(scripts).filter(n=>n.endsWith('-test.mjs')).map(n=>n.slice(0,-9)),'check','exit-direct','regression'];
assert.deepEqual(results.tests.map(t=>t.name),tests);
assert.ok(results.tests.every(t=>t.ok&&t.exit===0&&!t.timeout));
assert.equal(results.asar,sha);
assert.ok(qa.includes(tests.length+'/'+tests.length+' passed '+sha));
assert.ok(results.platform==='darwin'&&results.app.endsWith('/Contents/MacOS/Electron'));
const units=suite.match(/\bTests\s+(\d+) passed \((\d+)\)/);
assert.ok(units&&units[1]===units[2]);
const names=[];
const sample=readFileSync(join(base,'文枢演练单据.zip'));
const kitSha=createHash('sha256').update(sample).digest('hex');
assert.ok(get(join(dir,'walkthrough.log')).includes('KIT SHA256 '+kitSha),'Sample archive is not the one tested');
const html=get(join(scripts,'guide.html')).replace('{{units}}',units[1]).replace('{{desktop}}',String(tests.length)).replace('{{sha}}',sha)
 .replace('{{sample}}','data:application/zip;base64,'+sample.toString('base64'))
 .replace(/\{\{img:([a-z-]+)\}\}/g,(_,name)=>{
  const path=join(base,name+'.png');
  assert.ok(statSync(path).mtimeMs>=Date.parse(results.started),'Out of date screenshot '+name);
  const data=readFileSync(path);
  assert.equal(data.toString('ascii',1,4),'PNG');
  names.push(name);
  return 'data:image/png;base64,'+data.toString('base64');
 });
assert.ok(names.length>=8&&!html.includes('{{')&&!html.includes('/Users/'));
const filename=join(base,'文枢实测与上手.html');
writeFileSync(filename,html);
console.log(filename,names.length+' screenshots, '+tests.length+' checks, '+units[1]+' tests');
