import {findingQuotes} from './lattice-evidence';
import {readSnapshot,matchesReportText} from './lattice';
import {indexChanged} from './lattice-impact';
import {isDerivedCardStale,sha256Hex} from './projects';
import {changedReferences,type Proposal,type CompareContext} from './board-comparison';
import {auditFinding} from './finding-audit';

export function comparisonPrompt(question:string){
 return [question.trim(),'逐个比较所选方案的收益与代价，找出会推翻各自优势的原文和关键限制。假设方案失败，先核实哪件事？引用具体原话，区分已知、推测和缺失信息，不替人做决定。'].filter(Boolean).join(' ').slice(0,400);
}
export type ComparisonAnchor={direction:string;name:string;before:string;quote:string;after:string};
export type Perspective={model:string;judgment:string;counter:string;check:string;quotes:ComparisonAnchor[];warnings:string[];review?:string};
export type ReportAdvice={id:string;question:string;mode:string;stale:boolean;points:Perspective[];omitted:number};

// Bring only the latest analysis of this exact set of options back to the editor.
// A matching source id alone is insufficient. Recheck the saved text, hashes,
// file revisions, review status and each quote. A report is never a decision basis.
export function reportAdvice(p:Proposal,ctx:CompareContext):ReportAdvice|undefined{
 if(p.options.length<2||changedReferences(p,ctx).length)return;
 const names=new Map(p.options.map((o,n)=>[o.id,String.fromCharCode(65+n)+' · '+o.title]));
 if(p.basis)names.set(p.basis.id,'依据 · '+p.basis.title);
 const matches=ctx.items.filter(i=>i.meta?.latticeSnapshot&&i.meta.sourceItemIds&&
  p.options.every(o=>i.meta!.sourceItemIds!.includes(o.id))&&i.meta.sourceItemIds.every(id=>names.has(id)))
  .sort((a,b)=>(b.meta?.updatedAt||0)-(a.meta?.updatedAt||0));
 const board={items:ctx.items,files:[...ctx.files.values()],kb:[...ctx.kb.values()]};
 for(const card of matches){
  const snapshot=card.meta!.latticeSnapshot!;
  const report=readSnapshot(snapshot);
  if(!report||!p.options.every(o=>report.sources.some(s=>s.layer==='选中'&&s.card===o.id))||
    report.sources.some(s=>s.layer!=='问题'&&(!s.card||s.layer!=='选中'||!names.has(s.card))))continue;
  const result:ReportAdvice={id:card.id,question:report.question,mode:report.mode==='ordinary'?'普通分析':'思维格栅',stale:false,points:[],omitted:0};
  if(!card.meta!.sourceHash||card.meta!.sourceHash!==report.sourceHash||!matchesReportText(report,card.text)||
    isDerivedCardStale(board,card)||indexChanged(report,ctx.textInfo)){
   return {...result,stale:true,question:''};
  }
  const log=card.meta!.findingReviews;
  const reviews=log?.digest===sha256Hex(snapshot)?log.entries:[];
  for(const [idx,row] of report.rows.entries()){
   const review=reviews.find(x=>x.index===idx);
   if(review?.action==='驳回'||row.evidence!=='原文匹配'||!row.citations.length){result.omitted++;continue}
   const quotes:ComparisonAnchor[]=[];
   for(const s of report.sources){
    if(!s.card||s.layer!=='选中')continue;
    for(const q of findingQuotes(row,s)){
     if(!q.location||q.reason)continue;
     const {start,text}=q.location;
     const end=start+text.length;
     quotes.push({direction:q.direction,name:names.get(s.card)!,before:s.text.slice(Math.max(0,start-50),start),quote:text,after:s.text.slice(end,end+50)});
    }
   }
   if(!quotes.some(q=>q.direction==='支持')||quotes.length!==row.citations.length+(row.counterCitations?.length||0)){
    result.omitted++;continue;
   }
   const judgment=review?.action==='修改'?review.text:row.judgment;
   const warnings=[...auditFinding(row,report.sources,judgment)];
   if(report.consistencyWarnings?.length)warnings.push('综合判断有分歧，请核对分析卡');
   result.points.push({model:report.models.find(m=>m.id===row.model)?.name||row.model,judgment,
    review:review?.action,counter:row.counter,check:row.check,warnings,quotes});
  }
  return result;
 }
}
