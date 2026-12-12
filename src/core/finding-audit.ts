import {materialScope,usableMaterial} from './material-scope';
import type {Material,Finding} from './lattice';
import {citationContexts} from './lattice-evidence';

export function anchors(text:string,quote:string) {
  const result:number[]=[];
  if (!quote) return result;
  for(let i=text.indexOf(quote);i>=0 && result.length<20;i=text.indexOf(quote,i+1)) result.push(i);
  return result;
}
const figures=(s:string)=>[...s.matchAll(/[+−-]?\d+(?:,\d{3})*(?:\.\d+)?(?:亿元|万元|元|美元|港币|%|％|天|日|月|年|件|台|个|小时|吨|千克|公斤|米|万|亿)?/gu)]
  .map(m=>m[0].replace(/,/g,'').replace('％','%'));
export function auditFinding(row:Finding,sources:Material[],text=row.judgment) {
  const reasons=new Set<string>();
  const values=new Set<string>();
  if (row.evidence!=='原文匹配' || !row.citations.length) reasons.add('引文不完整');
  for(const c of row.citations) {
    const s=sources.find(m=>m.id===c.ref && m.layer!=='问题');
    if(s && !usableMaterial(s)){reasons.add('来源无可用正文');continue;}
    if(!s || !c.quote || c.quote.includes('【中间省略】') || !citationContexts(s.text,c.quote).some(m=>!m.warning)) {
      reasons.add('原文或上下文无法核对');continue;
    }
    const places=anchors(s.text,c.quote);
    if (!places.length) reasons.add('仅在整理空白后匹配');
    if (places.length>1) reasons.add('引文出现多次');
    const scope=materialScope(s);
    if (scope.incomplete) reasons.add('索引可能缺页或截断');
    if (scope.excerpt) reasons.add('仅有部分资料');
    for (const n of figures(c.quote)) values.add(n);
  }
  if (row.counterCitations?.length) reasons.add('存在反向引文');
  const unknown=[...new Set(figures(text).filter(n=>!values.has(n)))];
  if(unknown.length) reasons.add('数值未核实 · '+unknown.join('、'));
  return [...reasons];
}

const topics=['付款','预付','交付','验收','违约','退款','发货','质保','报价','运费','预算','税率','账期','续约','保密','知识产权','解除','排期'];
export function candidatePairs(sources:Material[]) {
  const lines=sources.filter(s=>s.layer!=='问题' && usableMaterial(s)).flatMap(s=>
    [...s.text.matchAll(/[^。！？；\n]+/gu)].slice(0,60).map(m=>{
      const keys=topics.filter(k=>m[0].includes(k));
      const units=figures(m[0]).map(n=>n.replace(/^[+−\d.,-]+/,'')).filter(Boolean);
      return {ref:s.id,file:s.fileVersion?.id,keys,units,text:m[0],start:m.index!};
    }).filter(m=>m.keys.length && m.text.length<=300)).slice(0,300);
  const pairs=[];
  for(const [i,a] of lines.entries()) for(const b of lines.slice(i+1)) {
    if(a.ref===b.ref || (a.file && a.file===b.file) || a.text===b.text) continue;
    const common=a.keys.filter(k=>b.keys.includes(k));
    if(!common.length) continue;
    const score=common.length*2+Number(a.units.some(u=>b.units.includes(u)));
    pairs.push({a,b,topic:common.join('、'),score});
  }
  return pairs.sort((a,b)=>b.score-a.score).slice(0,8);
}
