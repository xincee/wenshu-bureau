import React from 'react';
import {commissionDetail,type CommissionPlan} from '../core/commission';
import {money,type Payroll} from '../core/payroll';

export function CommissionPlans({pay,change}:{pay:Payroll;change:(pay:Payroll)=>void}){
  const plans=pay.plans??[];
  const detail=commissionDetail(pay);
  function edit(index:number,tiers:CommissionPlan['tiers']){
    change({...pay,plans:plans.map((p,i)=>i===index?{...p,tiers}:p)});
  }
  function add(){
    let n=plans.length+1;
    while(plans.some(p=>p.name==='方案'+n))n++;
    change({...pay,plans:[...plans,{name:'方案'+n,tiers:[{upper:'',rate:''},{upper:'',rate:''}]}]});
  }
  return <div data-testid="commission-plans">
    <button className="btn btn-sm" disabled={plans.length>=12} onClick={add}>新增阶梯方案</button>
    {!!plans.length && <p>先填累计销售额上限，再为下方订单选择方案。同一员工同一方案按本月净额累进计算，每档只计落在这一档的部分。</p>}
    {plans.map(({name,tiers},index)=>{
      const used=pay.lines?.some(l=>l.plan===name);
      const result=detail.groups?.[index];
      return <section key={index} className="att-line">
        <div className="att-fields">
          <label>方案名称<input value={name} maxLength={40} disabled={used} onChange={e=>change({...pay,plans:plans.map((p,i)=>i===index?{...p,name:e.target.value}:p)})}/></label>
          <button className="btn btn-sm" disabled={tiers.length>=12} onClick={()=>edit(index,[...tiers.slice(0,-1),{upper:'',rate:''},tiers[tiers.length-1]])}>增加一档</button>
          <button className="btn btn-sm" disabled={used} onClick={()=>change({...pay,plans:plans.filter((_,i)=>i!==index)})}>移除方案</button>
        </div>
        {used && <small>更名或移除前，请先将关联订单改到其他方案。</small>}
        {tiers.map((t,i)=>{
          const row=result?.tiers[i];
          const patch=(key:'rate'|'upper',value:string)=>edit(index,tiers.map((s,j)=>j===i?{...s,[key]:value}:s));
          return <div key={i} className="att-fields">
            {i===tiers.length-1?<b>超出部分</b>:<label>第 {i+1} 档累计上限（元）<input inputMode="decimal" maxLength={15} value={t.upper} onChange={e=>patch('upper',e.target.value)}/></label>}
            <label>第 {i+1} 档比例（%）<input inputMode="decimal" maxLength={8} value={t.rate} onChange={e=>patch('rate',e.target.value)}/></label>
            {row && <span>{money(row.base)} × {row.rate}% = {money(row.amount)} 元</span>}
            {tiers.length>2 && i<tiers.length-1 && <button className="btn btn-sm" onClick={()=>edit(index,tiers.filter((_,j)=>j!==i))}>移除第 {i+1} 档</button>}
          </div>;
        })}
        {result && <p>{result.count} 单 · 销售 {money(result.sales)} − 退款 {money(result.refund)} = 净额 {money(result.sales-result.refund)} 元 · 提成 {money(result.amount)} 元</p>}
      </section>;
    })}
    {detail.error && <p role="status">{detail.error}</p>}
    {detail.reversal!==undefined && detail.reversal>0n && <p role="status">退款前提成 {money(detail.before)} 元 · 冲回 {money(detail.reversal)} 元 · 剩余提成 {money(detail.after)} 元</p>}
  </div>;
}
