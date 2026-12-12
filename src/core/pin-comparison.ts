import {snapshotScope,snapshotSentences} from './snapshot-search';
import {verifyCitations} from "./lattice-evidence";
import {type projectChecks,pinSource,readSnapshot,reportCardId,type Material} from './lattice';
import {frameOf,type BoardEdge,type BoardItem,type CheckPin} from './projects';

export function sameMaterial(old:Material,next:Material){
  if(old.layer==='问题'||next.layer==='问题') return false;
  if(old.fileVersion || next.fileVersion) return !!old.fileVersion && old.fileVersion.id===next.fileVersion?.id &&
    next.fileVersion.revision>=old.fileVersion.revision;
  if(old.entry || next.entry) return !!old.entry && old.entry===next.entry;
  return !!old.card && old.card===next.card;
}

// A report's S-number has no identity outside that report.
export function reviewSourceKey(s:Material){
  if(s.layer==='问题') return;
  if(s.fileVersion) return 'file:'+s.fileVersion.id;
  if(s.entry) return 'entry:'+s.entry;
  if(s.card) return 'card:'+s.card;
}

function currentSources(items:BoardItem[],stale:ReadonlyMap<string,boolean>){
  const index=new Map<string,{id:string;source:Material;title:string}[]>();
  for(const item of items){
    if(stale.get(item.id)!==false || !item.meta?.latticeSnapshot) continue;
    const report=readSnapshot(item.meta.latticeSnapshot);
    if(!report || reportCardId(report)!==item.id) continue;
    for(const source of report.sources){
      const key=reviewSourceKey(source);
      if(!key) continue;
      if(!index.has(key)) index.set(key,[]);
      index.get(key)!.push({id:item.id,source,title:report.question||report.summary});
    }
  }
  return (parent:string,old:Material)=>(index.get(reviewSourceKey(old)??'')??[])
    .filter(o=>o.id!==parent && sameMaterial(old,o.source));
}

export function comparisonSources(items:BoardItem[],stale:ReadonlyMap<string,boolean>,parent:string,old:Material){
  return currentSources(items,stale)(parent,old);
}

type ReviewTask=Pick<ReturnType<typeof projectChecks>[number],'id'|'source'|'warning'|'trace'|'record'|'done'>;
export function reviewBySource(tasks:ReviewTask[],items:BoardItem[],stale:ReadonlyMap<string,boolean>){
  const available=currentSources(items,stale);
  const groups=new Map<string,{key:string;label:string;card?:string;ids:Set<string>;recorded:number;done:number;ready:number;missing:number;unlinked:number}>();
  const serial=new Map<string,number>();
  for(const t of tasks){
    if(!t.warning) continue;
    const linked=new Map<string,{source?:Material;pinned:boolean}>();
    const add=(s:Material|undefined,pinned:boolean)=>{
      const key=s && reviewSourceKey(s) || 'unknown';
      if(!linked.has(key)||pinned) linked.set(key,{source:s,pinned});
    };
    if(t.trace){
      const sources=t.trace.report.sources;
      for(const f of t.trace.task.findings){
        for(const c of [...f.citations,...f.counterCitations??[]]){
          const s=sources.find(x=>x.id===c.ref && x.layer!=='问题');
          if(s && verifyCitations(c.ref,c.quote,[s]).citations.length) add(s,false);
        }
      }
      for(const pin of t.record?.pins??[]) add(pinSource(sources,pin),true);
    }
    if(!linked.size) add(undefined,false);
    for(const [key,{source,pinned}] of linked){
      if(!groups.has(key)){
        const kind=source?.fileVersion?'文件':source?.entry?'知识条目':'卡片';
        const n=(serial.get(kind)??0)+1;
        if(key!=='unknown') serial.set(kind,n);
        const label=key==='unknown'?'来源待定位':kind+' '+n;
        groups.set(key,{key,label,card:source?.card,ids:new Set(),recorded:0,done:0,ready:0,missing:0,unlinked:0});
      }
      const group=groups.get(key)!;
      group.ids.add(t.id);
      if(t.record) group.recorded++;
      if(t.done) group.done++;
      if(!source || !pinned || !t.source || key==='unknown') group.unlinked++;
      else if(available(t.source,source).length) group.ready++;
      else group.missing++;
    }
  }
  return [...groups.values()].sort((a,b)=>b.ready-a.ready||b.ids.size-a.ids.size);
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
  const scope=snapshotScope(next);
  if(!scope.available) return [];
  const oldBody=pin.start>=snapshotScope(old).start;
  for(const part of snapshotSentences(next,oldBody?scope.start:0)){
    const text=part.sentence.trim();
    if(!text) continue;
    const start=part.start+part.sentence.indexOf(text);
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

// Never substitute a similarly titled card for the recorded source.
export function reviewTarget(key:string,card:string|undefined,items:BoardItem[]){
  if(key==='unknown') return {error:'原引用无法定位，请先核对历史记录。'};
  if(!card) return {error:'这份资料没有对应的看板卡片，请先将资料加入看板。'};
  const item=items.find(i=>i.id===card);
  if(!item) return {error:'原卡片已移除，请先恢复来源。'};
  if(item.type==='frame' || (item.type==='file' ? !item.fileId || key!=='file:'+item.fileId : key!=='card:'+item.id))
    return {error:'卡片对应的资料已更换，请重新核对来源。'};
  return {item};
}

// Keep alternatives unselected even when exactly one file card survives.
export function reviewFileChoices(key:string,original:string|undefined,items:BoardItem[]){
  if(!key.startsWith('file:')) return [];
  return items.filter(item=>item.type==='file' && !!item.fileId && key==='file:'+item.fileId)
    .sort((a,b)=>Number(b.id===original)-Number(a.id===original)||a.y-b.y||a.x-b.x||a.id.localeCompare(b.id));
}

// Match the canvas grouping rule; parallel edges represent one neighbouring card.
export function reviewCardLabels(choices:BoardItem[],items:BoardItem[],edges:BoardEdge[]){
  const frames=items.filter(i=>i.type==='frame');
  const ids=new Set(items.filter(i=>i.type!=='frame').map(i=>i.id));
  const links=new Map(choices.map(i=>[i.id,new Set<string>()]));
  for(const e of edges){
    if(e.meta?.status==='rejected'||e.from===e.to||!ids.has(e.from)||!ids.has(e.to)) continue;
    links.get(e.from)?.add(e.to);
    links.get(e.to)?.add(e.from);
  }
  return choices.map(item=>{
    const frame=frameOf(item,frames);
    const title=frame?(Array.from(frame.text.trim().replace(/\s+/g,' ')).slice(0,24).join('')||'未命名分组'):'未分组';
    return title+' · 关联 '+links.get(item.id)!.size+' 张卡片';
  });
}

export type ReviewResult={id:string;key:string;card:string};
export function resultStatus(result:ReviewResult,items:BoardItem[],stale:ReadonlyMap<string,boolean>,saving:string){
  const item=items.find(it=>it.id===result.id);
  if(!item) return {message:'本次分析卡已撤销或移除。'};
  if(saving==='error') return {message:'本次分析卡尚未保存，请返回看板检查保存状态。'};
  if(saving!=='saved') return {message:'正在保存本次分析卡…'};
  const report=readSnapshot(item.meta?.latticeSnapshot??'');
  if(!report || reportCardId(report)!==result.id || stale.get(item.id)!==false)
    return {message:'本次分析卡已过期或无法核对，请检查来源。'};
  const matches=report.sources.filter(s=>s.layer==='选中' && s.card===result.card && reviewSourceKey(s)===result.key);
  if(!matches.length) return {message:'本次快照未收录所选来源，请重新核对资料范围。'};
  return {message:'本次分析已保存。展开下方的原文对照，查看标有“本次分析”的快照。',result};
}
