import type {Material} from './lattice';
import {materialScope} from './material-scope';

export function snapshotScope(source:Material){
  const raw=source.text;
  const separator='\n正文摘要：';
  const at=source.fileVersion?raw.indexOf(separator):-1;
  const start=at<0?0:at+separator.length;
  const scope=materialScope(source);
  return {...scope,start,label:scope.label || (source.fileVersion?'文件快照':'资料快照')};
}

// Literal terms must occur in the same saved sentence, never across an omitted passage.
export function searchSnapshot(source:Material,query:string){
  const scope=snapshotScope(source);
  const terms=[...new Set(query.trim().split(/\s+/u).filter(Boolean))];
  const hits:{start:number;end:number;matches:{start:number;text:string}[]}[]=[];
  if(!scope.available || !terms.length || terms.length>6 || query.length>100 || terms.join('').length<2) return hits;
  const raw=source.text;
  for(const {start,end,sentence} of snapshotSentences(source,scope.start)){
    const matches=terms.map(text=>({start:sentence.indexOf(text),text}));
    if(matches.every(m=>m.start>=0)){
      matches.sort((a,b)=>a.start-b.start||b.text.length-a.text.length);
      const spans:{start:number;text:string}[]=[];
      for(const m of matches){
        const offset=start+m.start;
        const last=spans.at(-1);
        if(last && offset<last.start+last.text.length)
          last.text=raw.slice(last.start,Math.max(last.start+last.text.length,offset+m.text.length));
        else spans.push({start:offset,text:m.text});
      }
      hits.push({start,end,matches:spans});
    }
  }
  return hits;
}

export function* snapshotSentences(source:Material,start:number){
  const parts=/【中间省略】|[。！？；\r\n]/gu;
  parts.lastIndex=start;
  while(start<source.text.length){
    const boundary=parts.exec(source.text);
    const end=boundary?.index??source.text.length;
    if(end>start) yield {start,end,sentence:source.text.slice(start,end)};
    if(!boundary) break;
    start=parts.lastIndex;
  }
}

export function searchSnapshots(sources:Material[],refs:string[],query:string){
  const rows=[];
  const skipped:string[]=[];
  for(const id of new Set(refs)){
    const candidates=sources.filter(s=>s.id===id);
    const source=candidates[0];
    if(candidates.length!==1 || source.layer==='自定义模型' || !snapshotScope(source).available){
      skipped.push(id);
      continue;
    }
    const hits=searchSnapshot(source,query);
    rows.push({id,source,partial:snapshotScope(source).partial,hits});
  }
  return {rows,skipped};
}
