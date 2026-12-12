import {expect,it} from 'vitest';
import {costScenario,decisionFocus} from '../src/core/decision-focus';
import {shareStats} from '../src/core/share-stats';
import type {Report} from '../src/core/lattice';
import {shareDocx} from '../src/core/project-share';
import {unzipSync} from 'fflate';

it('只将可定位反证提前，跳过已驳回判断，优先复查受影响项',()=>{
  const report={models:[],sources:[{id:'S1',text:'保修期另算费用'}],rows:['凭空捏造','保修期另算费用',''].map(quote=>({
    citations:[],counterCitations:[{ref:'S1',quote}],counter:'',judgment:'采购'
  }))} as unknown as Report;
  expect(decisionFocus(report)[0].index).toBe(1);
  expect(decisionFocus(report,[{index:1,action:'驳回',text:''}],[2]).map(r=>r.index)).toEqual([2,0]);
});
it('推演维护费使用十进制定点运算，拒绝非法年限和精度',()=>{
  expect(costScenario('100000.01','0.10','3')).toEqual({extra:'0.3',total:'100000.31'});
  expect(costScenario('10','1.555','2')).toBeUndefined();
  expect(costScenario('10','20','0')).toBeUndefined();
});
it('按选择重算小计、比例与待复查数量，Word 使用同一范围',async()=>{
  const parts=['80000','20000','10000'].map((yuan,id)=>({id,label:'明细'+id,text:'[金额]',sensitive:true,pending:id===2,budget:{yuan,key:String(id),project:'x'}}));
  const stats=shareStats(parts.slice(0,2));
  expect(stats?.heading).toContain('2 项小计 100000 元');
  expect(stats?.bars?.[0]).toContain('80%');
  expect(shareStats(parts)?.heading).toContain('110000 元（含 1 项待复查）');
  expect(shareStats([...parts,parts[0]])?.heading).toBeUndefined();
  expect(shareStats([{...parts[0],budget:{}}])?.heading).toBeUndefined();
  const doc=await shareDocx({title:'预算',parts,hash:'t'},{hash:'t',include:[0,1],confirmed:[0,1],acceptedOnly:true,showBudget:true});
  const xml=Buffer.from(unzipSync(doc)['word/document.xml']).toString();
  expect(xml).toContain(stats!.heading);
  expect(xml).not.toContain('明细2');
});

import {officeFlows,officeQuestion,reconcileOffice} from '../src/core/office-workflows';
import {protect,checkTasks,addCheckTasks,addReport,type Preview} from '../src/core/lattice';
import {revisionRun} from '../src/core/report-revision';
import {categoryFor,templates} from '../src/core/budget-ledger';
const officeReport:Report={
  sources:[{id:'S1',card:'n1',layer:'选中',sensitive:true,text:'应发10000.01元，扣减500元，实发9400元。应付20元，已付12元，未付8元。'}],
  question:officeQuestion(officeFlows.find(f=>f.name==='离职交接')!.roles.join('、')),
  rows:[{model:'m',judgment:'需要核对',check:'需人工复核',counter:'',citations:[{ref:'S1',quote:'应发10000.01元'}],evidence:'原文匹配'}],
  models:[{id:'m',name:'数据',method:'',limit:'',version:1}],sourceHash:'x',key:'r',mode:'ordinary',summary:'待复核',disagreement:''
};
it('人事离职同时覆盖财务结算，工资差额只建立一个可追踪任务',()=>{
  expect(reconcileOffice(officeReport).map(r=>r.difference)).toEqual(['100.01','0.00']);
  const board=addReport({items:[],edges:[]},officeReport,()=> 'edge');
  const id=board.items.at(-1)!.id;
  const tasks=checkTasks(board,id,officeReport);
  expect(tasks.some(t=>t.text.includes('财务核清'))).toBe(true);
  const auto=tasks.filter(t=>t.automatic);
  expect(auto).toHaveLength(1);
  const next=addCheckTasks(board,id,[auto[0].id],()=> 'taskedge');
  expect(checkTasks(next,id,officeReport).find(t=>t.automatic)?.status).toBe('待核查');
});
it('缺失字段、混合币种或多笔合并不推断差额',()=>{
  for(const text of ['应发100元，实发80元','应付100美元，已付30元，未付50元','应发10元，应发20元，扣减2元，实发8元']){
    expect(reconcileOffice({sources:[{...officeReport.sources[0],text}]})[0].difference).toBeUndefined();
  }
  expect(categoryFor('招聘',templates.人事成本)).toBe('招聘');
  expect(categoryFor('差旅',templates.财务费用)).toBe('差旅');
});
it('云端输入遮盖身份和薪酬，本地保留原文',()=>{
  const raw='姓名：李某，工号：A012，工资12000元';
  expect(protect(raw,false).text).not.toMatch(/李某|A012|12000/);
  expect(protect(raw,true)).toEqual({text:raw,sensitive:true});
});
it('自动复查沿用已授权的普通资料，不加入新邻居或继承敏感确认',()=>{
  const m={...officeReport.sources[0],text:'设备检查',sensitive:false};
  const pre={ready:true,local:false,authorized:true,hash:'test',materials:[m,{...m,id:'S2',card:'n2'}]} as Preview;
  const report={...officeReport,sources:[m]};
  expect(revisionRun(report,pre)).toMatchObject({include:['S1'],confirmed:[],grant:false});
  expect(revisionRun(report,{...pre,authorized:false})).toBeUndefined();
  expect(revisionRun(officeReport,pre)).toBeUndefined();
  expect(revisionRun(report,{...pre,materials:officeReport.sources})).toBeUndefined();
});

import {revisionQueue,refreshRevisionTasks} from '../src/core/report-revision';
import {computeSourceHash,sha256Hex} from '../src/core/projects';
it('敏感来源变化时只在本地复查相关任务，完成后同版本不重开',()=>{
  const source={...addReport({items:[],edges:[]},officeReport,()=> 'a').items[0],id:'n1',text:'之前的材料',meta:null};
  const context={files:[],kb:[],items:[source]};
  const report={...officeReport,question:'',sourceVersions:{n1:computeSourceHash(context,['n1'])},rows:[{...officeReport.rows[0],check:'核实凭证'}]};
  const board=addReport({items:[source],edges:[]},report,()=> 'b');
  const parent=board.items.at(-1)!;
  parent.meta!.findingReviews={digest:sha256Hex(parent.meta!.latticeSnapshot!),entries:[{index:0,action:'采纳',text:''}]};
  const queue=()=>revisionQueue({...context,items:board.items},new Map([[parent.id,true]]),{});
  expect(queue()).toHaveLength(0);
  source.text='新版本';
  const job=queue()[0];
  expect(job.selection).toBeUndefined();
  const changed=refreshRevisionTasks(board,job,()=> 'c');
  expect(changed.items).toHaveLength(3);
  changed.items[2].meta!.taskDone=true;
  board.items=changed.items;
  expect(refreshRevisionTasks(changed,queue()[0],()=> 'd')).toBe(changed);
  source.text='又一版本';
  expect(refreshRevisionTasks(changed,queue()[0],()=> 'e').items[2].meta!.taskDone).toBe(false);
});
