import type {Material} from './lattice';
import {budgetRows,type Omission,type BudgetRow} from './budget-conflicts';

export const templates={
  '财务费用':['采购','差旅','招待','办公','运费','租金','服务费','手续费'],
  '人事成本':['招聘','培训','薪酬','福利','社保','公积金','团建'],
  '通用办公':['采购','物流','营销','研发','办公','差旅','人力'],
  '跨境电商':['采购','物流','关税','仓储','广告','包装','平台费用'],
  '产品研发':['设计','打样','模具','测试','认证','采购'],
  '市场营销':['广告','达人合作','素材','活动','设计'],
};
export type Template=keyof typeof templates;
const aliases:Record<string,RegExp>={
  薪酬:/薪资|工资|奖金|薪酬/,差旅:/住宿|出差|差旅/,采购:/采购|进货/,物流:/物流|运费|运输|快递/,广告:/广告|投放/,营销:/营销|推广|广告/,
  仓储:/仓储|仓租/,人力:/人力|工资|薪资/,研发:/研发|打样|模具|测试|认证/,
};
export function categoryFor(subject:string,categories:string[]) {
  const hits=categories.filter(c=>subject.includes(c) || (Object.prototype.hasOwnProperty.call(aliases,c) && aliases[c].test(subject)));
  return hits.length===1?hits[0]:'待分类';
}
export function sumYuan(values:string[]) {
  const places=values.reduce((n,v)=>Math.max(n,v.split('.')[1]?.length??0),0);
  const sum=values.reduce((n,v)=>{
    const [integer,fraction='']=v.split('.');
    return n+BigInt(integer+fraction.padEnd(places,'0'));
  },0n).toString().padStart(places+1,'0');
  return places?(sum.slice(0,-places)+'.'+sum.slice(-places)).replace(/\.?0+$/,''):sum;
}
export type LedgerChoices=Record<string,string>;
export function budgetLedger(sources:Material[],categories:string[],choices:LedgerChoices={},overrides:LedgerChoices={},omissions:Omission[]=[]) {
  const seen=new Set<number>();
  const projects=new Map<string,Map<string,BudgetRow[]>>();
  for (const source of sources) {
    const id=source.fileVersion?.id;
    if (!id || seen.has(id) || source.layer==='问题') continue;
    seen.add(id);
    for (const row of budgetRows(source,omissions)) {
      if (/合计|小计|汇总|总计|总$|总额|累计|总共|^项目$/.test(row.subject)) continue;
      const groups=projects.get(row.project)??new Map<string,BudgetRow[]>();
      const rows=groups.get(row.subject)??[];
      rows.push(row);
      groups.set(row.subject,rows);
      projects.set(row.project,groups);
    }
  }
  return [...projects].map(([project,groups])=>{
    const totals=new Map<string,string[]>();
    const lines=[...groups].map(([subject,rows])=>{
      const key=JSON.stringify([project,subject]);
      const seenRefs=new Set<string>();
      const entries=rows.map(row=>{
        const choice=seenRefs.has(row.ref)?row.ref+'@'+row.start:row.ref;
        seenRefs.add(row.ref);
        return {...row,choice};
      });
      const identical=rows.every(row=>row.yuan===rows[0].yuan);
      const numbered=/(?:订单号|单号|编号)\s*[A-Za-z0-9_-]*\d[A-Za-z0-9_-]*/u.test(subject);
      const automatic=rows.length===1 || (identical && numbered);
      const selected=automatic?rows[0].ref:choices[key]??'';
      const included=entries.filter(row=>selected==='all'||selected===row.choice);
      const category=categories.includes(overrides[key])?overrides[key]:categoryFor(subject,categories);
      const subtotal=included.length?sumYuan(included.map(r=>r.yuan)):undefined;
      if (subtotal!==undefined) {
        const amounts=totals.get(category)??[];
        amounts.push(subtotal);
        totals.set(category,amounts);
      }
      return {key,subject,rows:entries,identical,automatic,selected,category,subtotal};
    });
    const breakdown=[...totals].map(([category,amounts])=>({category,amount:sumYuan(amounts)}));
    return {project,lines,breakdown,total:sumYuan(breakdown.map(b=>b.amount)),pending:lines.filter(l=>l.subtotal===undefined).length};
  });
}
