import {expect,it} from 'vitest';
import {addReport,projectChecks,type Material,type Report} from '../src/core/lattice';
import {sanitizeItemMeta,type Board} from '../src/core/projects';
import {followRisks} from '../src/core/risk-tasks';
import {checkRisks} from '../src/core/risk-facts';

type Snap=Pick<Board,'items'|'edges'>;
const empty:Snap={items:[],edges:[]};
let serial=0;
const next=()=> 'e'+(++serial);
function report(amount='16万元',date='2027-01-03',other='14万元'):Report {
  const sources:Material[]=[other,amount].map((value,i)=>({id:'S'+(i+1),card:'c'+i,fileScope:'indexed',
    layer:'选中',sensitive:true,fileVersion:{id:i+1,revision:serial+1},
    text:'[文件卡] 合同.txt\n正文摘要：项目编号：P-42，甲预算'+value+'。乙交付日'+(i?date:'2026-12-31')+'。'}));
  return {key:next(),sources,models:[],rows:[],sourceHash:'a',summary:'风险',question:'核实',disagreement:''};
}
async function apply(board:Snap,r:Report,budget:string|null='15',date:string|null='2027-01-01') {
  const checks=await checkRisks(r,async kind=>({limit:kind==='budget'?budget:date}));
  const saved=addReport(board,r,next);
  return followRisks(saved,saved.items.at(-1)!.id,checks,next);
}
it('仅对有超限证据的分歧生成核实任务，任务不复制敏感原文',async()=>{
  const plain=await apply(empty,report(),null,null);
  expect(plain.created).toBe(0);
  const first=await apply(empty,report());
  expect(first.created).toBe(2);
  const tasks=projectChecks(first.board.items,new Map());
  expect(tasks.map(t=>t.evidence?.rows.length)).toEqual([2,2]);
  expect(tasks.every(t=>!t.warning && !t.done)).toBe(true);
  expect(JSON.stringify(first.board.items.slice(1))).not.toContain('16万元');
  const meta=first.board.items[1].meta!;
  expect(sanitizeItemMeta(meta)?.risk).toEqual(meta.risk);
  expect(sanitizeItemMeta({...meta,risk:{...meta.risk,issue:'bad'}})?.risk).toBeUndefined();
});
it('跨报告更新依据，换序、同日格式和未越线来源变动不重复提醒',async()=>{
  const first=await apply(empty,report());
  const task=first.board.items[1];
  task.text='人工补充';
  const revision=report('16.00万元','2027年1月3日','13万元');
  revision.sources.reverse();
  const update=await apply(first.board,revision);
  expect([update.created,update.changed]).toEqual([0,0]);
  expect(update.board.items[1].text).toBe('人工补充');
  expect(update.board.items[1].meta?.taskSource).not.toBe(task.meta?.taskSource);
  expect(update.board.edges.filter(e=>e.label==='更新依据')).toHaveLength(2);
  const more=await apply(update.board,report('18万元'));
  expect([more.created,more.changed]).toEqual([0,1]);
});
it('已完成事项遇到实质变更另起跟进，保留原结论，单改规则不触发',async()=>{
  const first=await apply(empty,report());
  first.board.items[1].meta!.taskDone=true;
  const old=JSON.stringify(first.board.items[1]);
  expect((await apply(first.board,report(),'12')).created).toBe(0);
  const again=await apply(first.board,report('17万元'));
  expect(again.created).toBe(1);
  expect(JSON.stringify(again.board.items[1])).toBe(old);
  expect(again.board.edges.some(e=>e.label==='再次跟进')).toBe(true);
  expect((await apply(again.board,report('17万元'))).created).toBe(0);
});

import {pendingDeadlines,deadlineNotice} from '../src/core/risk-deadlines';
it('仅展示有效来源且尚未完成的核实任务的近期最晚日期',async()=>{
  const {board}=await apply(empty,report());
  const stale=new Map([[board.items[0].id,false]]);
  const pending=pendingDeadlines(board.items,stale);
  expect(pending).toHaveLength(1);
  expect(pending[0].scopes).toHaveLength(2);
  expect(pendingDeadlines(board.items,new Map())).toEqual([]);
  expect(pendingDeadlines(board.items,new Map([[board.items[0].id,true]]))).toEqual([]);
  board.items[2].meta!.taskDone=true;
  expect(pendingDeadlines(board.items,stale)).toEqual([]);
  expect(deadlineNotice('2026-12-29',[null,'2027-01-02'])).toBeUndefined();
  expect(deadlineNotice('2026-12-29',['2027-01-02','2027-01-01'])?.days).toBe(3);
  expect(deadlineNotice('2027-01-01',['2027-01-01'])?.label).toBe('今天是最晚日期');
  expect(deadlineNotice('2027-01-02',['2027-01-01'])?.days).toBe(-1);
});
it('人工判断绑定保存时的分析卡，事实变化后展示旧依据，删除来源后保留警告',async()=>{
  const {board}=await apply(empty,report());
  const item=board.items[1];
  const source=item.meta!.taskSource!;
  item.meta!.checkRecord={riskSource:source,outcome:'支持',claim:'核对过原预算',basis:'原始记录',recordedAt:100};
  item.meta=sanitizeItemMeta(item.meta)!;
  const same=await apply(board,report('16.00万元'));
  expect(projectChecks(same.board.items,new Map())[0].warning).toBe('');
  const update=await apply(same.board,report('18万元'));
  const task=projectChecks(update.board.items,new Map())[0];
  expect(task.recordWarning).toContain('已变化');
  expect(task.previous?.rows[1].quote).toContain('16万元');
  expect(task.evidence?.rows[1].quote).toContain('18万元');
  expect(task.record?.basis).toBe('原始记录');
  const missing=projectChecks(update.board.items.filter(i=>i.id!==source),new Map())[0];
  expect(missing.previous).toBeUndefined();
  expect(missing.recordWarning).toContain('无法核对');
});

it('追加佐证沿用任务，不重发相同风险，不合并来源无关的同名事项',async()=>{
  const first=await apply(empty,report());
  const r=report();
  r.sources.push({...r.sources[1],id:'S3',card:'c3',fileVersion:{id:3,revision:1}});
  const update=await apply(first.board,r);
  expect([update.created,update.changed]).toEqual([0,0]);
  expect(projectChecks(update.board.items,new Map()).map(t=>t.evidence?.rows.length)).toEqual([3,3]);
  const independent=report();
  independent.sources.forEach(s=>s.card='other'+s.card);
  expect((await apply(update.board,independent)).created).toBe(2);
});
it('已完成任务新增越线金额后再次跟进',async()=>{
  const first=await apply(empty,report());
  first.board.items[1].meta!.taskDone=true;
  const r=report();
  r.sources.push({...r.sources[1],id:'S3',card:'c3',fileVersion:{id:3,revision:1},text:r.sources[1].text.replace('16万元','19万元')});
  expect((await apply(first.board,r)).created).toBe(1);
});
