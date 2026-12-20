import type {Payroll,VariablePay} from './payroll';

export type CommissionPlan={name:string;tiers:{upper:string;rate:string}[]};
export type CommissionInfo={order?:string;plan?:string;refund?:string};
const validAmount=(s:string)=>typeof s==='string' && /^\d{1,12}(?:\.\d{1,2})?$/.test(s);
const validRate=(s:string)=>typeof s==='string' && /^\d{1,3}(?:\.\d{1,4})?$/.test(s) && Number(s)<=100;
function units(s:string,places=2){
  const [whole,fraction='']=s.split('.');
  return BigInt(whole+fraction.padEnd(places,'0'));
}
export function orderId(line:VariablePay){return line.source?.order??line.order??'';}
export function commissionError(pay:Payroll){
  const plans=pay.plans??[];
  if(!Array.isArray(plans)||plans.length>12)return '每人每月最多 12 个提成方案。';
  const names=new Set<string>();
  for(const p of plans){
    if(!p || typeof p.name!=='string'||!p.name.trim()||p.name!==p.name.trim()||p.name.length>40||names.has(p.name))return '请填写不同的方案名称，首尾不留空格。';
    names.add(p.name);
    if(!Array.isArray(p.tiers)||p.tiers.length<2||p.tiers.length>12)return '每个方案需要 2 至 12 档。';
    let last=0n;
    for(const [i,t] of p.tiers.entries()){
      if(!t||!validRate(t.rate))return '请填写各档提成比例，范围为 0 至 100%，最多四位小数。';
      if(i===p.tiers.length-1){
        if(t.upper!=='')return '最后一档不设上限。';
      }else{
        if(!validAmount(t.upper)||units(t.upper)<=last)return '分档上限须为递增的正金额，最多两位小数。';
        last=units(t.upper);
      }
    }
  }
  const orders=new Set<string>();
  if(pay.lines!==undefined&&!Array.isArray(pay.lines))return '计薪明细无效。';
  for(const l of pay.lines??[]){
    if(!l)return '计薪明细无效。';
    if(l.kind!=='提成'){
      if(l.plan||l.refund||l.order)return '仅提成支持分档和退款。';
      continue;
    }
    if(l.plan!==undefined && (typeof l.plan!=='string'||(l.plan&&!names.has(l.plan))))return '请重新选择提成方案。';
    const id=orderId(l);
    if(typeof id!=='string'||id.trim()!==id||id.length>80)return '请检查原单号，首尾不留空格。';
    if(id && orders.has(id))return '该员工本月有重复提成单号，请核对。';
    if(id)orders.add(id);
    if(l.plan&&!id)return '阶梯提成请填写原单号。';
    if(l.plan&&!validAmount(l.base))return '请填写阶梯提成的计提金额。';
    if(l.refund!==undefined && l.refund!==''){
      if(!id)return '请先填写退款对应的原单号。';
      if(!validAmount(l.refund)||!validAmount(l.base)||units(l.refund)>units(l.base))return '累计退款不能超过原单金额，最多两位小数。';
    }
  }
  return '';
}
const payout=(base:bigint,rate:string)=>(base*units(rate,4)+500000n)/1000000n;
function split(plan:CommissionPlan,total:bigint){
  let used=0n;
  return plan.tiers.map(t=>{
    const upper=t.upper?units(t.upper):total;
    const end=upper<total?upper:total;
    const base=end-used;
    used=end;
    return {...t,base,amount:payout(base,t.rate)};
  });
}
// One monthly net sales pool per plan. Never also pay a pooled order at its flat rate.
export function commissionDetail(pay:Payroll){
  const error=commissionError(pay);
  if(error)return {error};
  let before=0n,after=0n;
  const pools=new Map<string,{sales:bigint;refund:bigint;count:number}>();
  for(const l of pay.lines??[]){
    if(l.kind!=='提成')continue;
    if(!validAmount(l.base)||(!l.plan&&!validRate(l.rate)))return {error:'请补齐提成金额和比例，或移除空行。'};
    const base=units(l.base),refund=units(l.refund||'0');
    if(!l.plan){
      before+=payout(base,l.rate);
      after+=payout(base-refund,l.rate);
    }else{
      const pool=pools.get(l.plan)??{sales:0n,refund:0n,count:0};
      pool.sales+=base;pool.refund+=refund;pool.count++;
      pools.set(l.plan,pool);
    }
  }
  const groups=(pay.plans??[]).map(p=>{
    const {sales,refund,count}=pools.get(p.name)??{sales:0n,refund:0n,count:0};
    const tiers=split(p,sales-refund);
    const original=split(p,sales).reduce((n,t)=>n+t.amount,0n);
    const amount=tiers.reduce((n,t)=>n+t.amount,0n);
    before+=original;after+=amount;
    return {name:p.name,sales,refund,count,tiers,amount,original};
  });
  return {error:'',groups,before,after,reversal:before-after};
}
