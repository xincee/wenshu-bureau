import fs from 'node:fs';
import path from 'node:path';
import {it,expect} from 'vitest';
import {Store} from '../src/core/store';
import {WASM} from './helpers';
import {demoLibrary} from './kbhelpers';
import {createProject,saveBoard,getBoard,addFilesToProject,sha256Hex,setArchived} from '../src/core/projects';
import {projectShare} from '../src/core/project-share';
import {currentContext,saveComparison,type LoadedBoard} from '../src/core/comparison-service';
import {placeDecision} from '../src/core/decision-layout';
import {optionFrom,makeReference,cleanComparison,comparisonState,updateComparison,evaluateGoal,goalGap,changedReferences,type CompareAction,type CompareRequest,type Proposal} from '../src/core/board-comparison';

const create=(store:Store)=>{
 const p=createProject(store,'系统切换');
 saveBoard(store,p.id,{items:['夜间更新\n好处：停机影响小\n代价：人力费用','分组替换\n优势：随时可回退\n风险：调度难度较高','维护窗口 · 周六晚'].map((text,i)=>({
  id:'src'+i,type:'note',x:i*280,y:40,w:242,h:182,text
 })),edges:[]});
 return p.id;
};
const load=(store:Store,id:number):LoadedBoard=>{
 const board=getBoard(store,id);
 return {...board,fileState:Object.fromEntries(board.files.map(f=>[f.id,'ok'])),textInfo:{}};
};
function proposal(board:LoadedBoard,source='src2'):Proposal{
 const ctx=currentContext(board);
 return {question:'切换策略',owner:'负责人丙',due:'2028-05-10',condition:'窗口提前则停止变更',
  options:['src0','src1'].map(id=>optionFrom(ctx.items.find(i=>i.id===id)!,ctx)!),
  goal:{name:'失败率',test:'不超过',target:'1.5',unit:'%'},
  basis:makeReference(ctx.items.find(i=>i.id===source)!,ctx)};
}
const decide=(p:Proposal):CompareAction=>({kind:'decide',proposal:p,verified:true,selected:'src1',reason:'需要保留回退通道'});
const request=(p:Proposal,projectId:number):CompareRequest=>({projectId,action:decide(p),expected:'',id:''});
it('supports numeric boundaries and manual outcomes without guessing or rounding',()=>{
 const goal={name:'运行时长',test:'不少于' as const,target:'999999999999.999999',unit:'小时'};
 expect(evaluateGoal(goal,'999999999999.999998')).toBe(false);
 expect(goalGap(goal,'999999999999.999998')).toBe('还差 0.000001小时');
 expect(goalGap({...goal,target:'-1.12',test:'不超过'},'1.5')).toBe('超出上限 2.62小时');
 expect(goalGap({...goal,target:'3'},'3.000')).toBe('刚好达标');
 expect(goalGap({...goal,test:'人工判断'},'优秀')).toBe('');
 expect(evaluateGoal(goal,goal.target)).toBe(true);
 expect(evaluateGoal(goal,'NaN')).toBeUndefined();
 expect(evaluateGoal({...goal,test:'不超过',target:'0'},'-1.25')).toBe(true);
 expect(evaluateGoal({...goal,test:'人工判断'},'已完成')).toBeUndefined();
 expect(evaluateGoal({...goal,test:'人工判断'},'已完成',true)).toBe(true);
});
it('a follow-up never converts a missed target to a pass and restarts if evidence changes',async()=>{
 const store=await Store.open(null,WASM),id=create(store),b=load(store,id),ctx=currentContext(b);
 const c=updateComparison(undefined,decide(proposal(b)),ctx,100);
 const follow={kind:'follow' as const,summary:'调整方案后已复测'};
 expect(()=>updateComparison(c,follow,ctx,115)).toThrow();
 const reviewed=updateComparison(c,{kind:'review',outcome:{met:true,at:1,note:'安排复测',value:'1.8'}},ctx,120);
 expect(()=>updateComparison(reviewed,{...follow,summary:'  '},ctx,125)).toThrow();
 const updated=updateComparison(reviewed,follow,ctx,130);
 expect(updated.result?.met).toBe(false);
 expect(comparisonState(updated,ctx)).toBe('已跟进');
 expect(()=>updateComparison(updated,follow,ctx,135)).toThrow();
 const next=updateComparison(updated,decide(proposal(b)),ctx,136);
 expect(next.history[0]).toMatchObject({followed:follow.summary,note:'安排复测',outcome:'未达标 · 1.8%'});
 ctx.items[2].text='维护日已修改';
 expect(comparisonState(updated,ctx)).toBe('待复查');
 expect(()=>updateComparison(reviewed,follow,ctx,140)).toThrow(/变化/);
 store.close();
});
it('uses a distinct evidence card and never treats a changed source, missing fact or moved node as proof',async()=>{
 const store=await Store.open(null,WASM),id=create(store),b=load(store,id),p=proposal(b),ctx=currentContext(b);
 expect(p.options[0].benefit).toBe('停机影响小');
 expect(p.options[1].cost).toBe('调度难度较高');
 for(const patch of [{basis:p.options[0]},{basis:undefined},{condition:''},{options:[p.options[0],p.options[0]]}]){
  expect(()=>updateComparison(undefined,decide({...p,...patch}),ctx,101)).toThrow();
 }
 const c=updateComparison(undefined,decide(p),ctx,100);
 expect(comparisonState(c,ctx,'2028-05-09')).toBe('已决定');
 expect(comparisonState(c,ctx,'2028-05-10')).toBe('待复盘');
 ctx.items[1].x+=100;
 expect(changedReferences(c,ctx)).toEqual([]);
 ctx.items[2].text='维护窗口变化';
 expect(comparisonState(c,ctx)).toBe('待复查');
 expect(()=>updateComparison(c,{kind:'review',outcome:{value:'0.8',met:false,at:5,note:''}},ctx,200)).toThrow(/变化/);
 ctx.items.pop();
 expect(changedReferences(c,ctx)[0]).toContain('移除');
 expect(cleanComparison({...c,verdict:{...c.verdict,selected:'other'}})).toBeUndefined();
 store.close();
});
it('persists only the comparison, preserves user links, recalculates the outcome and keeps private choices out of sharing',async()=>{
 const store=await Store.open(null,WASM),projectId=create(store);
 const board=()=>load(store,projectId);
 const input=request(proposal(board()),projectId);
 const {item,links}=saveComparison(store,board(),input);
 expect(links).toHaveLength(3);
 const saved=()=>board().items.find(i=>i.id===item.id)!.meta!.comparison!;
 expect(saved()).toEqual(item.meta!.comparison);
 const current=board();
 saveBoard(store,projectId,{items:current.items,edges:[...current.edges,{id:'hand',from:'src1',to:item.id,label:'用户手绘'}]});
 const review:CompareRequest={projectId,id:item.id,expected:sha256Hex(JSON.stringify(saved())),
  action:{kind:'review',outcome:{value:'1.6',note:'下周继续跟踪',at:5,met:true}}};
 saveComparison(store,board(),review);
 expect(saved().result?.met).toBe(false);
 expect(board().edges).toHaveLength(4);
 expect(()=>saveComparison(store,board(),review)).toThrow(/变化/);
 expect(JSON.stringify(projectShare(store,projectId))).not.toMatch(/需要保留回退通道|负责人丙|下周继续跟踪|关键依据|备选方案/);
 const next={...input,id:item.id,expected:sha256Hex(JSON.stringify(saved()))};
 saveComparison(store,board(),next);
 expect(saved().history[0].outcome).toContain('未达标');
 expect(saved().result).toBeUndefined();
 setArchived(store,projectId,true);
 expect(()=>saveComparison(store,board(),input)).toThrow(/只读/);
 store.close();
});
it('refuses a changed attachment even before reindexing the folder',async()=>{
 const {store,root,rescan,file}=await demoLibrary();
 const fid='回签窗口.txt';
 fs.writeFileSync(path.join(root,fid),'周五晚');
 await rescan();
 const id=create(store),ref=addFilesToProject(store,id,[file(fid).id]).itemIds[0];
 const board=load(store,id),p=proposal(board,ref);
 expect(p.basis?.title).toBe(fid);
 fs.writeFileSync(path.join(root,fid),'新的确认时间为周一晚');
 expect(()=>saveComparison(store,board,request(p,id))).toThrow(/变化/);
 expect(getBoard(store,id).items).toHaveLength(4);
 store.close();
});
it('places a hub across the short axis and keeps user card positions intact',async()=>{
 const store=await Store.open(null,WASM),items=load(store,create(store)).items;
 const ids=new Set(items.map(i=>i.id));
 const original=JSON.stringify(items);
 const row=placeDecision(items,ids,340,246);
 expect(row.y).toBeGreaterThan(222);expect(row.x).toBeGreaterThan(60);
 expect(JSON.stringify(items)).toEqual(original);
 const column=placeDecision(items.map((i,n)=>({...i,x:50,y:n*230})),ids,340,246);
 expect(column.x).toBeGreaterThan(292);
 store.close();
});
