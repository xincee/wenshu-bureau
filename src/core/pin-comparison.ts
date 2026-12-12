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
