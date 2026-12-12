import type {Material,Report} from './lattice';
import {citationKey,verifyCitations} from './lattice-evidence';

function identity(source:Material) {
  if (source.fileVersion?.id) return 'file:'+source.fileVersion.id;
  if (source.entry) return 'entry:'+source.entry;
  return source.card?'card:'+source.card:'ref:'+source.id;
}

// Exact normalized wording is a review signal, never proof of common authorship.
export function evidenceDependencies(report:Pick<Report,'sources'|'rows'>) {
  const sources=new Map(report.sources.filter(s=>s.layer!=='问题').map(s=>[s.id,s]));
  const all=report.rows.flatMap((row,index)=>[...row.citations,...(row.counterCitations??[])].flatMap((c,i)=>{
    const source=sources.get(c.ref);
    if (!source || !verifyCitations(c.ref,c.quote,[source]).citations.length) return [];
    return [{index,ref:c.ref,source:identity(source),key:citationKey(c.quote),quote:c.quote.trim(),counter:i>=row.citations.length}];
  }));
  const support=all.filter(c=>!c.counter);
  const refs=[...new Set(all.map(c=>c.ref))].sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
  const groups=new Map<string,string[]>();
  for(const ref of refs){
    const id=identity(sources.get(ref)!);
    if(!groups.has(id)) groups.set(id,[]);
    groups.get(id)!.push(ref);
  }
  // Match only explicit leading conditions with a complete clause boundary.
  const conditions=new Map<string,{text:string;indices:Set<number>}>();
  for(const c of support){
    const text=c.quote.match(/^((?:(?:如果|若(?!干)|仅当|只要|除非)[^，,。！？；;\n]{2,60}?|在[^，,。！？；;\n]{2,60}?前提下|以[^，,。！？；;\n]{2,60}?为前提))，(?=\s*\S)/u)?.[1];
    if(!text) continue;
    const key=citationKey(text);
    if(!conditions.has(key)) conditions.set(key,{text,indices:new Set()});
    conditions.get(key)!.indices.add(c.index);
  }
  const common=[...conditions.values()].filter(c=>c.indices.size>1);
  const rows=report.rows.map((_,index)=>{
    const own=support.filter(c=>c.index===index);
    const shared=own.filter(c=>support.some(o=>o.index!==index && o.source===c.source));
    const repeated=own.filter(c=>support.some(o=>o.source!==c.source && o.key===c.key));
    const opposing=all.some(c=>c.counter && own.some(o=>o.key===c.key));
    const notes:string[]=[];
    if(shared.length) notes.push('与其他判断共用资料 '+[...new Set(shared.map(c=>c.ref))].join('、'));
    if(repeated.length) notes.push('不同资料出现相同支持引文，请核对原始出处');
    if(opposing) notes.push('相同引文也被用作反证，请核对前提和适用范围');
    for(const c of common) if(c.indices.has(index)){
      notes.push('共同前提待核实「'+c.text+'」· 第 '+[...c.indices].map(i=>i+1).join('、')+' 条');
    }
    return {notes};
  });
  return {premises:common.map(({text,indices})=>({
    text,rows:[...indices].map(i=>i+1),
    query:text.match(/预算|立项|付款|采购|合同|报价|验收|交付|发票|检测报告/u)?.[0] ?? text.replace(/^(?:如果|若(?!干)|仅当|只要|除非)|^在(?=.+前提下$)|^以(?=.+为前提$)/u,'').replace(/(?:前提下|为前提)$/u,'').trim()
  })),groups:[...groups.values()],rows,without(ref:string){
    const source=sources.get(ref);
    if(!source) return [];
    const removed=identity(source);
    const keys=new Set(support.filter(c=>c.source===removed).map(c=>c.key));
    return report.rows.flatMap((_,index)=>{
      const own=support.filter(c=>c.index===index);
      const lost=own.some(c=>c.source===removed);
      const counter=all.some(c=>c.index===index && c.counter && c.source===removed);
      if(!lost && !counter) return [];
      const kept=own.filter(c=>c.source!==removed);
      const change=!lost?'':!kept.length?'失去全部支持引文':
        kept.every(c=>keys.has(c.key))?'仅剩相同措辞的引文':'仍有其他支持引文';
      return [{index,change,counter}];
    });
  }};
}

// Keep raw offsets for the existing source viewer, including repeated occurrences.
export function premiseMatches(sources:Material[],query:string) {
  const text=query.trim();
  const hits:{ref:string;start:number;text:string;context:string;contextStart:number;conditional:boolean}[]=[];
  if(text.length<2 || text.includes('【中间省略】')) return hits;
  for(const source of sources){
    if(source.layer==='问题') continue;
    const raw=source.text;
    for(let start=raw.indexOf(text);start>=0;start=raw.indexOf(text,start+text.length)){
      const before=raw.slice(Math.max(0,start-72),start).split(/【中间省略】|[。！？；\n]/u).pop()!;
      const after=raw.slice(start+text.length,start+text.length+72).split(/【中间省略】|[。！？；\n]/u)[0];
      const context=before+text+after;
      const conditional=/(?:如果|若(?!干)|仅当|只要|除非|前提下|为前提)/u.test(context);
      hits.push({ref:source.id,start,text,context,contextStart:start-before.length,conditional});
    }
  }
  return hits.sort((a,b)=>Number(a.conditional)-Number(b.conditional));
}
