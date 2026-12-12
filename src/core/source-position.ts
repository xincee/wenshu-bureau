import type {Material} from './lattice';

export type SourcePosition={
  spans:{start:number;end:number;line:number}[];
  pages?:number[];
  incomplete?:boolean;
};

function validPages(pages:number[]) {
  let last=0;
  return pages.length<=200 && pages.every(n=>{
    if(n===0) return true;
    if(!Number.isSafeInteger(n) || n<=last || (!last && n!==1)) return false;
    last=n;return true;
  });
}
export function validPosition(pos:SourcePosition,length:number) {
  return !!pos && (!pos.pages || (Array.isArray(pos.pages) && validPages(pos.pages))) &&
    (pos.incomplete===undefined || typeof pos.incomplete==='boolean') &&
    Array.isArray(pos.spans) && pos.spans.length>0 && pos.spans.length<=3 &&
    pos.spans.every((s,i)=>s && [s.start,s.end,s.line].every(Number.isSafeInteger) &&
      s.start>=(i?pos.spans[i-1].end:0) && s.start<s.end && s.end<=length && s.line>0);
}

// Both strings must use the same masking policy. Never infer offsets from repeated quotations.
export function sourcePosition(source:Material,body:string,pages?:number[],total?:number):SourcePosition|undefined {
  const separator='\n正文摘要：';
  const at=source.text.indexOf(separator);
  if(at<0 || at!==source.text.lastIndexOf(separator) || !body) return;
  let start=at+separator.length;
  const gap='\n【中间省略】\n';
  const parts=source.text.slice(start).split(gap);
  const offsets=[0,...[source.focusAt,source.compareAt].filter((n):n is number=>!!n).map(n=>n-1).sort((a,b)=>a-b)];
  if(parts.length!==offsets.length) return;
  const spans=[];
  for(const [i,part] of parts.entries()) {
    const text=source.truncated?part.replace(/…$/u,''):part;
    if(!text || !body.startsWith(text,offsets[i])) return;
    spans.push({start,end:start+text.length,line:body.slice(0,offsets[i]).split('\n').length});
    start+=part.length+gap.length;
  }
  const mapped=pages?.length && validPages(pages)?pages:undefined;
  return {spans,pages:mapped,incomplete:!!(pages?.length && !mapped || mapped?.includes(0) ||
    (total??0)>(mapped?.length??0) || body.length>=60000)};
}

export function sourceLocation(source:Material,start:number,text:string) {
  const pos=source.position;
  if(!pos || !text || !source.text.startsWith(text,start)) return;
  const span=pos.spans.find(s=>start>=s.start && start+text.length<=s.end);
  if(!span) return;
  const line=span.line+source.text.slice(span.start,start).split('\n').length-1;
  const last=line+text.trimEnd().split('\n').length-1;
  const locate=(n:number)=>{
    const pages=pos.pages??[];
    for(let i=pages.length-1;i>=0;i--) if(pages[i]>0 && pages[i]<=n)
      return '第 '+(i+1)+' 页 · 页内第 '+(n-pages[i]+1)+' 行';
    return '索引第 '+n+' 行';
  };
  return locate(line)+(last===line?'':' 至 '+locate(last));
}
