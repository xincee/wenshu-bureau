import {materialScope,usableMaterial} from './material-scope';
import type {Material,Finding} from './lattice';
import {snapshotScope,snapshotSentences} from './snapshot-search';
import {citationContexts,citationStart,unsafeBoundary,type Citation} from './lattice-evidence';

export function anchors(text:string,quote:string) {
  const result:number[]=[];
  if (!quote) return result;
  for(let i=text.indexOf(quote);i>=0 && result.length<20;i=text.indexOf(quote,i+1)) result.push(i);
  return result;
}
export function auditLocations(text:string,c:Citation){
  if(c.start===undefined) return anchors(text,c.quote);
  const at=citationStart(text,c);
  return at===undefined || unsafeBoundary(text,at,c.quote) ? [] : [at];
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
    const places=auditLocations(s.text,c);
    if(c.start!==undefined && !places.length){reasons.add('编号位置未通过复核');continue;}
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
const currencyAliases:Record<string,string>={
  人民币:'CNY',RMB:'CNY',美元:'USD',美金:'USD',港元:'HKD',港币:'HKD',欧元:'EUR',日元:'JPY',台币:'TWD',新台币:'TWD',
};
function qualifiers(text:string){
  const currencies=new Set((text.toUpperCase().match(/人民币|美元|美金|港元|港币|欧元|日元|新?台币|(?<![A-Z])(?:RMB|CNY|USD|EUR|JPY|HKD|TWD)(?![A-Z])/gu)??[])
    .map(k=>currencyAliases[k]??k));
  const taxes=new Set((text.match(/不含税|未税|含税/gu)??[]).map(t=>t==='含税'?'含税':'未税'));
  const keys=new Map<string,Set<string>>();
  for(const m of text.matchAll(/(订单|合同|批次|项目)(?:编号|号|编码)?\s*[:：#]?\s*([a-zA-Z0-9][a-zA-Z0-9_-]*)/gu)){
    if(!/\d/.test(m[2]) || /^[年月日天元万亿%％]/u.test(text.slice(m.index!+m[0].length))) continue;
    const ids=keys.get(m[1])??new Set<string>();
    ids.add(m[2]);
    keys.set(m[1],ids);
  }
  return {currencies,taxes,keys};
}

function compareScope(a:ReturnType<typeof qualifiers>,b:ReturnType<typeof qualifiers>){
  const warnings:string[]=[];
  let shared=0;
  function compare(x:Set<string>,y:Set<string>,label:string){
    if(x.size>1 || y.size>1) warnings.push(label+'有多种');
    else if(x.size && y.size){
      if(x.has([...y][0])) shared++;
      else warnings.push(label+'不同');
    }
  }
  compare(a.currencies,b.currencies,'币种');
  compare(a.taxes,b.taxes,'含税口径');
  for(const [key,ids] of a.keys){
    const other=b.keys.get(key);
    if(other) compare(ids,other,key+'编号');
  }
  return {shared,warnings};
}

function candidateLines(s:Material){
  const scope=snapshotScope(s);
  if(!scope.available || s.layer==='自定义模型') return [];
  const lines:{keys:string[];text:string;start:number}[]=[];
  const unique=new Set<string>();
  for(const {sentence,start} of snapshotSentences(s,scope.start)){
    const text=sentence.trim();
    if(!text || text.length>300) continue;
    const keys=topics.filter(k=>text.includes(k));
    if(!keys.length) continue;
    if(unique.has(text)) continue;
    unique.add(text);
    lines.push({keys,text,start:start+sentence.indexOf(text)});
  }
  // Sample across the entire document, including its last relevant clause.
  const sampled=lines.length<=60 ? lines : Array.from({length:60},(_,i)=>lines[Math.floor(i*(lines.length-1)/59)]);
  return sampled.map(line=>({...line,ref:s.id,file:s.fileVersion?.id,scope:qualifiers(line.text),
    units:figures(line.text).map(n=>n.replace(/^[+−\d.,-]+/,'')).filter(Boolean)}));
}

export function candidatePairs(sources:Material[]) {
  const groups=sources.map(candidateLines).filter(g=>g.length);
  const lines:ReturnType<typeof candidateLines>=[];
  for(let i=0;i<60 && lines.length<300;i++){
    for(const group of groups) if(group[i] && lines.length<300) lines.push(group[i]);
  }
  const pairs=[];

  for(const [i,a] of lines.entries()) for(let j=i+1;j<lines.length;j++){
    const b=lines[j];
    if(a.ref===b.ref || (a.file && a.file===b.file) || a.text===b.text) continue;
    const common=a.keys.filter(k=>b.keys.includes(k));
    if(!common.length) continue;

    const {shared,warnings}=compareScope(a.scope,b.scope);
    const score=common.length*2+Number(a.units.some(u=>b.units.includes(u)))+shared;
    pairs.push({a,b,topic:common.join('、'),score,warnings});
  }
  return pairs.sort((a,b)=>a.warnings.length-b.warnings.length || b.score-a.score).slice(0,8);
}
