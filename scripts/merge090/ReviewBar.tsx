import React from 'react';
import {nextReview,type ReviewItem} from '../../src/core/order-review';

type Props={
  items:ReviewItem[];
  group:string;
  active?:ReviewItem;
  blocked?:string;
  viewed:ReadonlySet<string>;
  move:(item:ReviewItem)=>void;
  mark:(item:ReviewItem,seen:boolean)=>void;
};
export function ReviewBar({items,group,active,blocked,viewed,move,mark}:Props){
 if(!items.length)return null;
 const next=nextReview(items,viewed,active,group);
 const done=items.filter(i=>viewed.has(i.stamp)).length;
 const seen=active&&viewed.has(active.stamp);
 const here=next?.group===group;
 if(!active&&!here&&items.length===1)return null;
 const advance=()=>{
  if(active&&!seen&&!blocked)mark(active,true);
  if(next)move(next);
 };
 return <div className="ws-review-bar" aria-label="本次浏览进度">
  <small role="status" title="仅记录本次浏览位置，不确认结论或修改台账">
   {done===items.length?'本次已全部看过':'本次看过 '+done+' / '+items.length+' 项'}
  </small>
  {seen&&<button className="ws-subtle" onClick={()=>mark(active,false)}>撤销看过</button>}
  {active&&!seen&&next&&!blocked&&<button className="ws-subtle" onClick={()=>move(next)}>跳过</button>}
  {!!blocked&&!seen&&<small>{blocked}</small>}
  {(next||active&&!seen&&!blocked)&&<button className="btn ws-forward" onClick={advance}
   title={next?'下一项 · '+next.label:'只记录浏览进度'}>
   {active&&!seen&&!blocked?(next?'看过，下一项':'标为看过'):!active&&here&&next?.kind==='field'?'对照差异':'下一项'}
  </button>}
 </div>
}
