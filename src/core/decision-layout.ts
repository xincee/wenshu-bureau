import {placeCards,type BoardItem} from './projects';

type Box=Pick<BoardItem,'id'|'x'|'y'|'w'|'h'>;
const cx=(b:Box)=>b.x+b.w/2,cy=(b:Box)=>b.y+b.h/2;

// Intersect the segment between two card centres with an unrelated card. The
// interval approach also covers vertical links and points aligned to the edge.
function crosses(a:Box,b:Box,other:Box){
 let t0=0,t1=1;
 for(const [p,q,low,high] of [[cx(a),cx(b),other.x-6,other.x+other.w+6],[cy(a),cy(b),other.y-6,other.y+other.h+6]]){
  if(p===q){if(p<low||p>high)return false;continue}
  const u=(low-p)/(q-p),v=(high-p)/(q-p);
  t0=Math.max(t0,Math.min(u,v));t1=Math.min(t1,Math.max(u,v));
  if(t0>t1)return false;
 }
 return true;
}

/** Put the new hub beside a column, or below a row. Never move existing cards. */
export function placeDecision(items:BoardItem[],refs:ReadonlySet<string>,w:number,h:number){
 const cards=items.filter(c=>c.type!=='frame');
 const sources=cards.filter(c=>refs.has(c.id));
 if(!sources.length)return placeCards(items,1)[0];
 const left=Math.min(...sources.map(i=>i.x)),right=Math.max(...sources.map(i=>i.x+i.w));
 const top=Math.min(...sources.map(i=>i.y)),bottom=Math.max(...sources.map(i=>i.y+i.h));
 const x=(left+right-w)/2,y=(top+bottom-h)/2;
 const tries:Box[]=[];
 const add=(a:number,b:number)=>tries.push({id:'',x:Math.round(a),y:Math.round(b),w,h});
 for(const space of [122,216,380]){
  add(x,bottom+space);add(right+space,y);add(x,top-space-h);add(left-space-w,y);
  add(right+space,bottom+space);add(left-space-w,bottom+space);
  add(left-space-w,top-space-h);add(right+space,top-space-h);
 }
 let best=Infinity,spot=placeCards(items,1)[0];
 for(const b of tries){
  if(items.some(o=>o.x+o.w+24>b.x&&o.x<b.x+w+24&&o.y+o.h+24>b.y&&o.y<b.y+h+24))continue;
  let score=0;
  for(const a of sources){
   score+=Math.hypot(cx(a)-cx(b),cy(a)-cy(b));
   if(cards.some(o=>o!==a&&crosses(a,b,o)))score+=100000;
  }
  if(score<best){best=score;spot={x:b.x,y:b.y}}
 }
 return spot;
}
