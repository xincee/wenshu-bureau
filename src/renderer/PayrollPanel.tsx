import {CommissionPlans} from './CommissionPlans';
import React from 'react';
import {attendanceRows,type Month,type Person} from '../core/attendance';
import {lineAmount,payKinds,money,type VariablePay,bases,blankPayroll,insurance,payroll,type Payroll} from '../core/payroll';

export function PayrollPanel({data,person,today,change,expanded}:{expanded?:boolean;data:Month;person:Person;today:string;change:(p:Payroll)=>void}){
  const p=person.pay??blankPayroll();
  const result=payroll(p,attendanceRows(data,person,today),today);
  const field=(label:string,value:string,set:(s:string)=>void)=><label>{label}
    <input type="text" inputMode="decimal" placeholder="未填" maxLength={15} value={value}
      onChange={e=>set(e.target.value)}/></label>;
  const lines=p.lines??[];
  const changeLine=(index:number,patch:Partial<VariablePay>)=>change({...p,lines:lines.map((l,i)=>i===index?{...l,...patch}:l)});
  const contribution=(side:'personal'|'company',i:number)=>field(insurance[i]+(side==='personal'?'个人':'单位'),p[side][i],
    value=>change({...p,[side]:p[side].map((s,j)=>j===i?value:s)}));
  return <details open={expanded} className="att-pay" data-testid="payroll">
    <summary>工资试算 · 计件、绩效、提成与五险一金 · {person.code}</summary>
    <p>按元填写。只有截至今天已手动标为「无薪缺勤」的工作日才扣款。带薪假、休息日、缺卡和冲突记录不扣。</p>
    <div className="att-fields">
      {field('月工资（元）',p.salary,salary=>change({...p,salary}))}
      <label>日薪折算<select value={p.basis} onChange={e=>change({...p,basis:e.target.value as Payroll['basis']})}>{bases.map(b=><option key={b}>{b}</option>)}</select></label>
      {p.basis===bases[2] && field('计薪天数',p.custom,custom=>change({...p,custom}))}
      {field('奖金与补贴',p.bonus,bonus=>change({...p,bonus}))}
      {field('已核定个税',p.tax,tax=>change({...p,tax}))}
      {field('其他个人扣款',p.other,other=>change({...p,other}))}
    </div>
    <h4>计件、绩效与提成</h4>
    <p>月工资只填固定部分，没有底薪填 0。提成可按单使用固定比例，或加入月度阶梯方案。当月退款填原单累计退款额。</p>
    <div className="att-fields">{payKinds.map(kind=><button key={kind} className="btn btn-sm" disabled={lines.length>=200}
      onClick={()=>change({...p,lines:[...lines,{kind,label:'',base:'',rate:''}]})}>添加{kind}</button>)}</div>
    <CommissionPlans pay={p} change={change}/>
    {lines.map((line,i)=>{
      const n=lineAmount(line);
      const [baseLabel,rateLabel]=line.kind==='计件'?['合格数量','计件单价（元）']:line.kind==='绩效'?['绩效基数（元）','兑现比例（%）']:['计提金额（元）','提成比例（%）'];
      return <section key={i} className="att-line">
        {line.source && <p>单号 {line.source.order} · {line.source.sheet} 第 {line.source.line} 行</p>}
        <b>{line.kind} {i+1} · {line.plan?'按 '+line.plan+' 汇总':n===undefined?'待填写':money(n)+' 元'}</b>
        <div className="att-fields">
          <label>项目说明<input maxLength={60} value={line.label} placeholder={line.kind==='计件'?'产品或工序':line.kind==='绩效'?'考核项目':'订单或档次'}
            onChange={e=>changeLine(i,{label:e.target.value})}/></label>
          {line.kind==='提成' && <>
            {!line.source && <label>原单号<input maxLength={80} value={line.order??''} onChange={e=>changeLine(i,{order:e.target.value})}/></label>}
            <label>提成方式<select value={line.plan??''} onChange={e=>changeLine(i,{plan:e.target.value})}>
              <option value="">固定比例</option>
              {p.plans?.map((plan,j)=><option key={j} value={plan.name} disabled={!plan.name.trim()||p.plans?.filter(x=>x.name===plan.name).length!==1}>{plan.name}</option>)}
            </select></label>
            {field('当月累计退款（元）',line.refund??'',refund=>changeLine(i,{refund}))}
          </>}
          {field(baseLabel,line.base,base=>changeLine(i,{base}))}
          {!line.plan && field(rateLabel,line.rate,rate=>changeLine(i,{rate}))}
          <button className="btn btn-sm" aria-label={'移除'+line.kind+(i+1)} onClick={()=>change({...p,lines:lines.filter((_,j)=>j!==i)})}>移除</button>
        </div>
      </section>;
    })}
    <h4>五险一金缴费明细</h4>
    <p>按本月实际金额填写。未填项目暂按 0 试算，单位缴费只计入单位成本。</p>
    {insurance.map((name,i)=><div className="att-fields" key={name}>{contribution('personal',i)}{contribution('company',i)}</div>)}
    <div className="att-summary" aria-live="polite">
      {result.error||<div>
        <b>预计实发 {result.net} 元</b>
        <p>月工资 {p.salary} ÷ {result.divisor} 天 ≈ 日薪 {result.daily} 元。按未舍入日薪计算，扣款合计四舍五入到分。</p>
        <p>无薪缺勤 {result.unpaid?.length} 天 · 扣款 {result.deduction} 元 {result.unpaid?.map(d=>d.date).join('、')}</p>
        <p>计件 {result.piece} + 绩效 {result.performance} + 提成 {result.commission} + 奖金与补贴 {p.bonus||0} 元</p>
        <p>应发 {result.gross} − 个人五险一金 {result.personal} − 个税 {p.tax||0} − 其他 {p.other||0} = {result.net} 元</p>
        <p>单位五险一金 {result.company} 元 · 单位成本 {result.cost} 元</p>
        {!!result.pending && <p>有 {result.pending} 天待核实或假别未定，未扣款。</p>}
        {result.negative && <b className="warn-text">扣款超过应发金额，请复核。</b>}
      </div>}
    </div>
    <p className="muted">工资数据仅随本月考勤在当前台账保存，不写入看板便签或对外分享。试算不执行发薪。</p>
  </details>;
}
