import {expect,it} from 'vitest';
import type {Material} from '../src/core/lattice';
import {budgetLedger,categoryFor,sumYuan,templates} from '../src/core/budget-ledger';

const file=(id:number,body:string,code='P-1'):Material=>({
  id:'S'+id,layer:'选中',fileScope:'indexed',fileVersion:{id,revision:1},sensitive:true,
  text:'[文件卡] 报价.txt\n正文摘要：项目编号：'+code+'，'+body
});
const categories=templates['跨境电商'];
it('同编号同值自动去重，汇总行不参与计算，不同编号分别保留',()=>{
  const a=file(1,'采购单号A1预算6万元。采购单号A2预算4万元。采购合计预算10万元。');
  const b=file(2,'采购单号A1预算60000元。物流预算500.01元。');
  const [ledger]=budgetLedger([a,a,b],categories);
  expect(ledger.lines).toHaveLength(3);
  expect(ledger.lines[0].rows).toHaveLength(2);
  expect(ledger.breakdown).toEqual([{category:'采购',amount:'100000'},{category:'物流',amount:'500.01'}]);
  expect(ledger.total).toBe('100500.01');
});
it('同名同价无编号或不同版本等候确认，分类调整不改变总额',()=>{
  const sources=[file(1,'物流预算20元。采购预算10万元。'),file(2,'物流预算20元。采购预算12万元。')];
  const [ledger]=budgetLedger(sources,categories);
  expect(ledger.pending).toBe(2);
  expect(ledger.total).toBe('0');
  const [first,second]=ledger.lines;
  const choices={[first.key]:'all',[second.key]:'S2'};
  const [review]=budgetLedger(sources,categories,choices,{[second.key]:'包装'});
  expect(review.pending).toBe(0);
  expect(review.total).toBe('120040');
  expect(review.breakdown[1]).toEqual({category:'包装',amount:'120000'});
});
it('按项目隔离，跳过节选，跨类与不明事项待分类',()=>{
  const a=file(1,'采购物流预算16元。');
  const b=file(2,'甲预算10元。','P-2');
  expect(budgetLedger([a,b,{...a,truncated:true}],categories).map(l=>l.total)).toEqual(['16','10']);
  expect(categoryFor('采购物流',categories)).toBe('待分类');
  expect(categoryFor('甲',categories)).toBe('待分类');
  expect(sumYuan(['9007199254740992.31','0.69'])).toBe('9007199254740993');
});
it('允许与内置属性同名的自定义分类',()=>{expect(categoryFor('物流',['constructor'])).toBe('待分类');});

import {ledgerVersions} from '../src/core/ledger-version';
import {ledgerSettings} from '../src/core/ledger-settings';
import {Store} from '../src/core/store';
import {createProject,deleteProject} from '../src/core/projects';
import {WASM} from './helpers';

it('来源重新排序不影响版本，文件修订和金额变更都会使计入选择失效',()=>{
  const a=file(1,'采购预算20元。'),b=file(2,'采购预算30元。');
  const version=(sources:Material[])=>ledgerVersions(sources,budgetLedger(sources,[]))[0];
  const original=version([a,b]);
  const reordered=version([{...b,id:'S1'},{...a,id:'S2'}]);
  expect(original.version).toBe(reordered.version);
  expect(original.refs[0].digest).toBe(reordered.refs[1].digest);
  expect(version([a,{...b,fileVersion:{id:2,revision:2}}]).version).not.toBe(original.version);
  expect(version([a,file(2,'采购预算31元。')]).version).not.toBe(original.version);
});
it('试算按项目隔离，局部保存保留其他明细，归档禁写，删除清理',async()=>{
  const db=await Store.open(null,WASM);
  const a=createProject(db,'甲').id,b=createProject(db,'乙').id;
  const row={key:'a'.repeat(64),version:'b'.repeat(64),choice:'all',category:'物料'};
  const patch={template:'跨境电商' as const,custom:['物料'],rows:[row]};
  ledgerSettings(db,a,patch);
  expect(ledgerSettings(db,b).settings.rows).toEqual([]);
  ledgerSettings(db,a,{...patch,rows:[{...row,key:'c'.repeat(64)}]});
  expect(ledgerSettings(db,a).settings.rows).toHaveLength(2);
  expect(()=>ledgerSettings(db,a,{...patch,rows:[{...row,choice:'S2'}]})).toThrow();
  db.run("UPDATE projects SET status='archived' WHERE id=?",[a]);
  expect(()=>ledgerSettings(db,a,patch)).toThrow();
  deleteProject(db,a);
  expect(db.getKv('ledger.settings.'+a)).toBeUndefined();
});

it('同份报价不同金额归为一个待确认事项，逐句定位且只计选中的记录',()=>{
  const a=file(1,'物流预算500元。采购预算10万元。采购预算12万元。');
  const [p]=budgetLedger([a],categories);
  expect([p.total,p.pending]).toEqual(['500',1]);
  const line=p.lines[1];
  expect(line.rows.map(r=>a.text.slice(r.start,r.start+r.text.length))).toEqual(['采购预算10万元','采购预算12万元']);
  expect(budgetLedger([a],categories,{[line.key]:line.rows[1].choice})[0].total).toBe('120500');
  const [v]=ledgerVersions([a],[p]).slice(1);
  expect(v.refs[0].digest).not.toBe(v.refs[1].digest);
});
it('估算和混合币种不静默丢失，不检查不完整文件',()=>{
  const omitted:import('../src/core/budget-conflicts').Omission[]=[];
  const a=file(1,'物流预算500元。采购预算约10万元。');
  const b=file(2,'物流预算500元。采购预算10万元。差旅预算300美元。');
  expect(budgetLedger([a,b,{...a,truncated:true,fileVersion:{id:3,revision:1}}],categories,{},{},omitted)[0].total).toBe('500');
  expect(omitted.map(o=>o.text)).toEqual(['采购预算约10万元','差旅预算300美元']);
  expect(omitted[0].reason).toContain('估算');
  expect(omitted[1].reason).toContain('币种');
});
