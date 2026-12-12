import type {Material} from './lattice';
import {indexedMetricBody,metricDifference} from './analysis-metrics';
import {projectHeading} from './project-heading';

export type BudgetRow={
  project:string;subject:string;ref:string;card?:string;start:number;text:string;
  amount:string;unit:string;yuan:string;
};

// Shift the decimal point before comparing. No conversion to a floating-point amount.
function inYuan(amount:string,unit:string) {
  const [whole,fraction='']=amount.split('.');
  const shift=unit==='亿元'?8:unit==='万元'?4:0;
  const integer=BigInt(whole+fraction.slice(0,shift).padEnd(shift,'0')).toString();
  const tail=fraction.slice(shift).replace(/0+$/,'');
  return tail ? integer+'.'+tail : integer;
}

export type Omission={ref:string;start:number;text:string;reason:string};
export function budgetRows(source:Material,review?:Omission[]):BudgetRow[] {
  const body=indexedMetricBody(source);
  if (!body || !body.includes('预算')) return [];
  const omit=(reason:string,text:string,start=source.text.length-body.length+body.indexOf(text))=>
    review?.push({ref:source.id,start,text,reason});
  if (/(?:含税|未税|税前|税后|不含税|币种|单位|口径)\s*[:：。；;\n]|美元|港币|港元|欧元|台币|日元|外币|USD|HKD|EUR|JPY|[$€]/iu.test(body)) {
    omit('币种或计价口径需核实，整份文件未计入',body.match(/[^。；;\n]*(?:美元|港币|港元|欧元|台币|日元|外币|USD|HKD|EUR|JPY|[$€]|币种|单位|口径|含税|未税|税前|税后)[^。；;\n]*/iu)?.[0]??'预算');
    return [];
  }
  const heading=projectHeading(body);
  if (!heading) {
    omit('无法确定项目编号，整份文件未计入','预算');
    return [];
  }
  const {project,offset}=heading;
  const rows:BudgetRow[]=[];
  const counts=new Map<string,number>();
  for (const clause of body.slice(offset).matchAll(/[^。；;\n]+/gu)) {
    const text=clause[0].trim();
    const match=/^([\p{L}\d_ -]{1,60}?)\s*预算\s*(?:为|是|[:：])?\s*(.*)$/u.exec(text);
    const start=source.text.length-body.length+offset+clause.index!+clause[0].indexOf(text);
    if (!match) {
      if (/预算.*[0-9]/.test(text)) omit('无法识别预算格式',text,start);
      continue;
    }
    const subject=match[1].trim();
    counts.set(subject,(counts.get(subject)??0)+1);
    const value=/^(\d+(?:\.\d+)?)\s*(亿元|万元|元)$/u.exec(match[2]);
    if (!value || value[1].length>24 || !/\p{L}/u.test(subject) ||
        /未|不|无|非|否|取消|作废|撤回|约|估|拟|实际|支出|报价|超过|至少|至多|低于|高于|暂定|计划|预计|调整|原定|上限|下限|建议|如果|可能|预算|(?:本|上|下|去|今|明)(?:月|季|周|年)/u.test(subject) ||
        /^(?:总|原|旧|新|当前|含税|税前|税后|人民币|\d{4}年)$/u.test(subject)) {
      omit(/约|估|预计|暂定/.test(text)?'估算金额未计入':'金额或适用条件需核实',text,start);
      continue;
    }
    const [,amount,unit]=value;

    rows.push({project,subject,ref:source.id,card:source.card,start,text,amount,unit,yuan:inYuan(amount,unit)});
  }
  if (!review) return rows.filter(row=>counts.get(row.subject)===1);
  const valid=new Map<string,number>();
  for (const row of rows) valid.set(row.subject,(valid.get(row.subject)??0)+1);
  return rows.filter(row=>{
    if (valid.get(row.subject)===counts.get(row.subject)) return true;
    omit('同名预算另有未核实记录',row.text,row.start);
    return false;
  });
}

export function budgetConflicts(sources:Material[],stale=false) {
  if (stale) return [];
  const seen=new Set<number>();
  const groups=new Map<string,BudgetRow[]>();
  for (const source of sources) {
    const id=source.fileVersion?.id;
    if (!id || source.layer==='问题' || seen.has(id)) continue;
    seen.add(id);
    for (const row of budgetRows(source)) {
      const key=JSON.stringify([row.project,row.subject]);
      const group=groups.get(key)??[];
      group.push(row);
      groups.set(key,group);
    }
  }
  return [...groups].flatMap(([key,rows])=>{
    if (rows.length<2) return [];
    const digits=Math.max(...rows.map(r=>r.yuan.split('.')[1]?.length??0));
    const scaled=(value:string)=>{
      const [integer,fraction='']=value.split('.');
      return BigInt(integer+fraction.padEnd(digits,'0'));
    };
    const sorted=rows.map(row=>({row,n:scaled(row.yuan)})).sort((a,b)=>a.n<b.n?-1:a.n>b.n?1:0);
    const first=sorted[0].row,last=sorted[sorted.length-1];
    const difference=metricDifference(first.yuan,last.row.yuan,'元');
    if (!difference) return [];
    const evidence=sorted.map(({row,n})=>({...row,percent:Number(n*10000n/last.n)/100}));
    return [{key,project:first.project,subject:first.subject,gap:difference.slice(1),evidence}];
  });
}
