import {it,expect} from 'vitest';
import {Store} from '../src/core/store';
import {createProject,saveBoard,getBoard,sha256Hex,type BoardItem} from '../src/core/projects';
import {addReport,readSnapshot} from '../src/core/lattice';
import {previewLattice,runLattice} from '../src/core/lattice-service';
import {optionFrom,makeReference,type Proposal} from '../src/core/board-comparison';
import {comparisonPrompt,reportAdvice} from '../src/core/comparison-analysis';
import {currentContext} from '../src/core/comparison-service';
import {WASM} from './helpers';

async function example(){
 const store=await Store.open(null,WASM);
 try{
  const id=createProject(store,'室外布展').id;
  const items=['方案甲\n室外场地周五可用','方案乙\n室内场地能容纳三十人','主办方回复\n周五下午闭馆','不参与对比的便签'].map((text,i)=>({
   id:'n'+i,type:'note' as const,x:i*320,y:50,w:284,h:160,z:i+1,text
  }));
  saveBoard(store,id,{items,edges:[]});
  const cfg={baseUrl:'http://localhost:11434/v1',model:'test',enabled:true,budgetChars:12000};
  const selection={ids:['n0','n1','n2'],question:comparisonPrompt('展览在哪办？')};
  const pre=previewLattice(store,null,id,selection,cfg);
  const included=pre.materials.filter(s=>s.layer==='选中'||s.layer==='问题');
  const source=(card:string)=>included.find(m=>m.card===card)!.id;
  const run={...selection,hash:pre.hash,include:included.map(m=>m.id),confirmed:included.filter(m=>m.sensitive).map(m=>m.id),grant:true};
  const {report}=await runLattice(store,null,id,run,cfg,async()=>JSON.stringify({summary:'需要确认',disagreement:'开放时间可能有误',rows:[
   {model:'dependency',judgment:'确认周五时段',ref:source('n0'),quote:'室外场地周五可用',counter:'下午可能无法进场',counterRef:source('n2'),counterQuote:'周五下午闭馆'},
   {model:'alternatives',judgment:'不要显示无依据判断',ref:source('n1'),quote:'能容纳一百人'}
  ]}));
  const board=getBoard(store,id);
  const after=addReport(board,report!,()=>'ref');
  const ctx=currentContext({...board,items:after.items,fileState:{},textInfo:{}});
  const p:Proposal={question:'展览在哪办？',owner:'筹备组',due:'2027-10-15',condition:'天气变化时重新评估',
   goal:{name:'现场反馈',test:'人工判断',target:'',unit:''},options:['n0','n1'].map(i=>optionFrom(ctx.items.find(a=>a.id===i)!,ctx)!),
   basis:makeReference(ctx.items.find(a=>a.id==='n2')!,ctx)};
  const card=ctx.items.find(x=>x.meta?.latticeSnapshot)!;
  const snapshot=card.meta!.latticeSnapshot!;
  const read=(replace:BoardItem)=>reportAdvice(p,{...ctx,items:ctx.items.map(x=>x===card?replace:x)});
  return {p,ctx,card,snapshot,read};
 }finally{store.close()}
}

it('shows both sides of a grounded comparison and honors reviews tied to that snapshot',async()=>{
 const {card,snapshot,read}=await example();
 expect(readSnapshot(snapshot)?.rows.length).toBeGreaterThan(1);
 const advice=read(card)!;
 expect(advice.stale).toBe(false);
 expect(advice.points).toHaveLength(1);
 expect(advice.points[0].quotes.map(q=>q.quote)).toEqual(['室外场地周五可用','周五下午闭馆']);
 expect(JSON.stringify(advice)).not.toContain('无依据判断');
 const reviewed=(action:'修改'|'驳回',digest=sha256Hex(snapshot))=>read({...card,meta:{...card.meta,findingReviews:{digest,entries:[{index:0,text:'以场地方通知为准',action}]}}});
 expect(reviewed('驳回')?.points).toHaveLength(0);
 expect(reviewed('修改')?.points[0].judgment).toBe('以场地方通知为准');
 expect(reviewed('修改','0'.repeat(64))?.points[0].judgment).toBe('确认周五时段');
});
it('rejects edited reports, stale options, an unrelated basis and other selections',async()=>{
 const {p,ctx,card,read}=await example();
 expect(read({...card,text:card.text+'更改过的判断'})).toMatchObject({stale:true,points:[]});
 expect(read({...card,meta:{...card.meta,sourceHash:'a'.repeat(64)}})).toMatchObject({stale:true,points:[]});
 expect(reportAdvice({...p,basis:undefined},ctx)).toBeUndefined();
 expect(reportAdvice({...p,options:p.options.slice(1)},ctx)).toBeUndefined();
 expect(reportAdvice(p,{...ctx,items:ctx.items.map(i=>i.id==='n1'?{...i,text:'周五已预定'}:i)})).toBeUndefined();
 const newer={...card,id:'new',text:card.text+'后续更改',meta:{...card.meta,updatedAt:Date.now()+3000}};
 expect(reportAdvice(p,{...ctx,items:[...ctx.items,newer]})).toMatchObject({id:'new',stale:true,points:[]});
});
