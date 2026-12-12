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
    const text=c.quote.match(/^((?:(?:如果|若|仅当|只要|除非)[^，,。！？；;\n]{2,60}?|在[^，,。！？；;\n]{2,60}?前提下|以[^，,。！？；;\n]{2,60}?为前提))，(?=\s*\S)/u)?.[1];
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
  return {groups:[...groups.values()],rows,without(ref:string){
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
