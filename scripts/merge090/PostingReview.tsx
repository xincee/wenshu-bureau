import React,{useEffect,useState,useRef} from 'react';
import {EditableQuestion} from '../../src/renderer/OrderDecision';
import {summarizeDocument} from '../../src/core/order-summary';
import type {PostingFacts,PostingResult} from '../../src/core/posting-check';
import {checkedSource} from './DifferenceView';

type PostingDoc={posting:PostingFacts;reconciliation:PostingResult;ocr?:boolean};
type Props={doc:PostingDoc;refresh:()=>Promise<void>;status:'loading'|'error'|'ready';stale:(changed:boolean)=>void};

function ask(p:PostingFacts,result:PostingResult){
 const kind=p.kind==='receipt'?'回款':'发货';
 const ref=p.reference?(p.kind==='receipt'?'流水号 ':'运单号 ')+p.reference:'';
 const context=[p.number?'订单 '+p.number:'',ref].filter(Boolean).join('，');
 const difference=result.source&&result.ledger?'原件为 '+result.source+'，登记为 '+result.ledger+'。':'';
 return '请帮忙核实'+(context?' '+context+' 的':'这份')+kind+'记录。'+result.title+'。'+difference+
   (p.kind==='receipt'?'请对照银行原始记录确认到账日期、币种和金额。':'请对照物流底单确认发货日期、型号和本批数量。');
}

export function PostingReview({doc,refresh,status,stale}:Props){
 const [source,set]=useState<{doc:PostingDoc;ok:boolean}>();
 const report=useRef(stale);
 report.current=stale;
 useEffect(()=>{
  let current=true;
  async function verify(){
   let ok=false;
   try{
    const raw=await checkedSource(doc);
    ok=!!raw&&raw.length<=20000&&JSON.stringify(summarizeDocument(raw).posting)===JSON.stringify(doc.posting);
   }catch{/* A file may be replaced or disconnected while reviewing. */}
   if(!current)return;
   set({doc,ok});report.current(!ok);
  }
  void verify();
  return ()=>{current=false};
 },[doc]);
 const p=doc.posting,r=doc.reconciliation;
 const reason=status==='error'?'台账读取失败，请刷新核对':status==='loading'||source?.doc!==doc?'正在核对原件和台账':
  !source.ok?'无法核验完整原件，已暂停比对':'';
 const ready=!reason,hasPair=ready&&r.source&&r.ledger;
 const stamp=JSON.stringify([p,r]);
 return <section className="ws-posting" data-testid="posting-review" data-state={ready?r.state:'pending'} aria-label={p.kind==='receipt'?'回款核对':'发货核对'}>
  <div className="ws-post-head">
   <strong role="status">{reason||r.title}</strong>
   <button type="button" className="btn btn-sm" disabled={status==='loading'} onClick={refresh}>刷新核对</button>
  </div>
  {hasPair&&<div className="ws-post-pair">
   <div><small>{doc.ocr?'原件识别':'原件'}</small><b>{r.source}</b></div>
   <div><small>{p.kind==='receipt'?'本笔收款':'本批发货'}{r.date?' · '+r.date:''}</small><b>{r.ledger}</b></div>
   {r.delta&&<strong>{r.delta}</strong>}
  </div>}
  {ready&&<div className="ws-post-note"><small>{r.note}</small>
   {r.state!=='match'&&<EditableQuestion key={stamp} draft={()=>ask(p,r)}/>}
  </div>}
 </section>;
}
