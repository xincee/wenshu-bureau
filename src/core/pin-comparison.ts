import {pinSource,readSnapshot,reportCardId,type Material} from './lattice';
import type {BoardItem,CheckPin} from './projects';

export function sameMaterial(old:Material,next:Material){
  if(old.layer==='问题'||next.layer==='问题') return false;
  if(old.fileVersion || next.fileVersion) return !!old.fileVersion && old.fileVersion.id===next.fileVersion?.id &&
    next.fileVersion.revision>=old.fileVersion.revision;
  if(old.entry || next.entry) return !!old.entry && old.entry===next.entry;
  return !!old.card && old.card===next.card;
}

// A report's S-number has no identity outside that report.
export function comparisonSources(items:BoardItem[],stale:ReadonlyMap<string,boolean>,parent:string,old:Material){
  return items.flatMap(item=>{
    if(item.id===parent || stale.get(item.id)!==false || !item.meta?.latticeSnapshot) return [];
    const report=readSnapshot(item.meta.latticeSnapshot);
    if(!report || reportCardId(report)!==item.id) return [];
    return report.sources.filter(s=>sameMaterial(old,s)).map(source=>({id:item.id,source,title:report.question||report.summary}));
  });
}

const amounts=/[+＋−-]?\d+(?:,\d{3})*(?:\.\d+)?(?:亿元|万元|元|美元|%|％|万|亿)?/gu;
const negatives=/尚未|没有|并非|不得|禁止|取消|无法|未|不|无|已/g;
function fields(text:string){
  return {
    base:text.replace(amounts,'#').replace(negatives,'').replace(/\s+/gu,''),
    figures:(text.match(amounts)??[]).join('|'),
    qualifiers:(text.match(negatives)??[]).join('|')
  };
}

export function comparePin(old:Material,pin:CheckPin,next:Material){
  if(!pinSource([old],pin)||!sameMaterial(old,next)) return [];
  const original=fields(pin.context);
  const hits:{start:number;text:string;changes:string[]}[]=[];
  // Compare whole clauses so a new leading negation cannot masquerade as a moved quote.
  for(const part of next.text.matchAll(/[^。！？；\n]+/gu)){
    const text=part[0].trim();
    if(!text || text.includes('【中间省略】')) continue;
    const start=part.index!+part[0].indexOf(text);
    if(text===pin.context.trim()){
      hits.push({start,text,changes:[start===pin.contextStart?'原句位置未变':'原句位置变化']});
      continue;
    }
    const current=fields(text);
    const changes:string[]=[];
    if(original.base===current.base && original.base.replace(/#/g,'').length>=2){
      if(original.figures!==current.figures) changes.push('数字或单位变化');
      if(original.qualifiers!==current.qualifiers) changes.push('状态或否定词变化');
    } else if(!text.includes(pin.context) && !text.includes(pin.text)) continue;
    hits.push({start,text,changes:changes.length?changes:['上下文变化']});
  }
  return hits;
}

// Align whole amounts and qualifiers. Bound the matrix for long unpunctuated OCR lines.
export function pinDifference(before:string,after:string){
  const tokenize=(s:string)=>s.match(new RegExp(amounts.source+'|'+negatives.source+'|[a-zA-Z]+|.','gsu'))??[];
  const a=tokenize(before), b=tokenize(after);
  const left=new Set<number>(),right=new Set<number>();
  if(a.length*b.length<=90000){
    const lengths=Array.from({length:a.length+1},()=>new Uint32Array(b.length+1));
    for(let i=a.length-1;i>=0;i--) for(let j=b.length-1;j>=0;j--)
      lengths[i][j]=a[i]===b[j]?1+lengths[i+1][j+1]:Math.max(lengths[i+1][j],lengths[i][j+1]);
    for(let i=0,j=0;i<a.length && j<b.length;){
      if(a[i]===b[j]) {left.add(i++);right.add(j++);}
      else if(lengths[i+1][j]>=lengths[i][j+1]) i++;
      else j++;
    }
  } else {
    let i=0;
    while(i<Math.min(a.length,b.length) && a[i]===b[i]) {left.add(i);right.add(i++);}
    for(let x=a.length-1,y=b.length-1;x>=i && y>=i && a[x]===b[y];x--,y--){left.add(x);right.add(y);}
  }
  function group(tokens:string[],same:Set<number>){
    const parts:{changed:boolean;text:string}[]=[];
    tokens.forEach((text,i)=>{
      const changed=!same.has(i);
      const last=parts.at(-1);
      if(last && last.changed===changed) last.text+=text;
      else parts.push({text,changed});
    });
    return parts;
  }
  return [group(a,left),group(b,right)];
}

export type PinFilter='全部'|'数字或单位'|'状态或否定词'|'上下文'|'重复原句'|'原句';
export function pinReview(hits:ReturnType<typeof comparePin>,filter:PinFilter='全部',originalOrder=false){
  const counts:Record<PinFilter,number>={'全部':hits.length,'数字或单位':0,'状态或否定词':0,'上下文':0,'重复原句':0,'原句':0};
  const exact=hits.filter(h=>h.changes.some(c=>c.startsWith('原句'))).length;
  const rows=hits.map((hit,index)=>{
    const tags:PinFilter[]=[];
    if(hit.changes.includes('数字或单位变化')) tags.push('数字或单位');
    if(hit.changes.includes('状态或否定词变化')) tags.push('状态或否定词');
    const priority=tags.length;
    if(!priority) tags.push(hit.changes.includes('上下文变化')?'上下文':exact>1?'重复原句':'原句');
    for(const tag of tags) counts[tag]++;
    return {hit,number:index+1,tags,priority:priority*2+Number(tags.includes('上下文'))};
  });
  const visible=rows.filter(r=>filter==='全部'||r.tags.includes(filter));
  if(!originalOrder) visible.sort((a,b)=>b.priority-a.priority||a.number-b.number);
  return {counts,visible,overlap:rows.some(r=>r.tags.length>1)};
}
