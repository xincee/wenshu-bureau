import { EvidenceMark } from './BureauArt';
import {officeChecks,reconcileOffice} from '../core/office-workflows';
import React,{useState} from 'react';
import {decisionFocus,costScenario} from '../core/decision-focus';
import type {Report,CheckTask} from '../core/lattice';
import type {FindingReview} from '../core/projects';

export function DecisionFocus({report,entries,affected,tasks,jump,locate,stale}:{
  report:Report;entries?:FindingReview[];affected?:number[];tasks?:CheckTask[];stale?:boolean;
  locate:(ref:string,trigger:HTMLButtonElement,location:{start:number;text:string})=>void;
  jump:(ref:string,quote:string,trigger:HTMLButtonElement,start?:number)=>void;
}){
  const rows=React.useMemo(()=>decisionFocus(report,entries,affected),[report,entries,affected]);
  const balances=React.useMemo(()=>reconcileOffice(report),[report]);
  const checks=React.useMemo(()=>officeChecks(report,balances),[report,balances]);
  const first=rows[0];
  if(!first) return null;
  const evidence=first.opposing??first.support;
  return <div className="lg-focus" data-testid="decision-focus">
    <b><EvidenceMark label={first.changed?'待复查':first.opposing?'冲突':!first.support?'证据不足':'核查'}/>{first.changed?'待复查 · 来源有变化':first.opposing?'先核对反向证据':!first.support?'缺少可核对的依据':'优先核查'}</b>
    <p>{first.claim}</p>
    {first.changed && <p>修订建议 · 暂缓沿用这项判断，核对更新后的依据再确认。</p>}
    <p>可能改变判断的情况 · {first.row.counter.trim() && first.row.counter!=='未提供解释'?first.row.counter:'待核实，尚未给出具体条件'}</p>
    <p>下一步 · {first.row.check.trim()||'补充可定位的原文'}</p>
    {evidence && <button className="lg-link" type="button" onClick={e=>jump(evidence.ref,evidence.quote,e.currentTarget)}>
      查看{stale?'历史':''}{first.opposing?'反向':'支持'}引文 {evidence.ref}</button>}
    {!!balances.length && <details open={balances.length<=3} data-testid="office-balances">
      <summary>本地对账 · {balances.length} 条 · {balances.filter(c=>c.difference && c.difference!=='0.00').length} 条有差额</summary>
      <p>逐句核对元金额。仅验证算术，无法证明已支付。{stale?'仅对应历史快照。':'生成分析卡时，非零差额会建立核实任务。'}</p>
      {balances.map(c=><button key={c.ref+'-'+c.start} className="lg-link" type="button"
        onClick={e=>locate(c.ref,e.currentTarget,{start:c.start,text:c.text})}>{c.ref} · {c.name} · {c.difference===undefined?'字段或口径待核实':
          c.difference==='0.00'?'算术相符':'差额 '+c.difference+' 元'} · 查看原句</button>)}
    </details>}
    {!!checks.length && <section data-testid="office-checks">
      <b>{checks[0].name} · 跨部门核对</b>
      {checks.map(c=><div key={c.text}>
        <p>{c.text} · {tasks?.find(t=>t.text===c.text)?.status??'生成分析卡后可建任务'}</p>
        {c.automatic?null:c.matches.length?c.matches.map(({index,citation})=><button key={index} type="button" className="lg-link"
          onClick={e=>jump(citation.ref,citation.quote,e.currentTarget)}>相关引文 {citation.ref} · {citation.quote.slice(0,40)}</button>):<small>未找到相关引文，请补充核对。</small>}
      </div>)}
    </section>}
    <details>
      <summary>{report.mode==='ordinary'?'对照判断与依据':'对照模型的假设与局限'} · {rows.length} 项</summary>
      {rows.map(({index,row,lens,entry,claim,support,opposing})=>{
        const task=tasks?.find(t=>t.findings.includes(row));
        const record=task?.record;
        return <section key={index}>
          <b>{lens?.name??row.model} · {entry?.action??'待审核'}</b>
          <p>{claim}</p>
          {entry?.action==='修改' && <p>原判断 · {row.judgment}</p>}
          {lens?.limit && <p>适用限制 · {lens.limit}</p>}
          <p>其他解释 · {row.counter||'待补充'}</p>
          <p>区分依据 · {row.check||'待核实'}</p>
          {[support,opposing].map((c,i)=>c && <button className="lg-link" type="button" key={i}
            onClick={e=>jump(c.ref,c.quote,e.currentTarget,c.start)}>{i?'反向':'支持'} · {c.ref} {c.quote.slice(0,56)}</button>)}
          {record && <p>任务复盘 · 对「{record.claim}」的核查结果为{record.outcome}。{record.basis||'未记录依据'}</p>}
        </section>;
      })}
    </details>
  </div>;
}

export function CostScenario({base}:{base:string}){
  const [annual,setAnnual]=useState('');
  const [years,setYears]=useState('1');
  const result=costScenario(base,annual,years);
  return <details className="lg-focus" data-testid="cost-scenario">
    <summary>推演新增维护费</summary>
    <p>仅按已计入金额试算。请确认原价未含这笔费用。假设不写入预算。</p>
    <label>每年新增维护费（元）<input className="input" inputMode="decimal" value={annual} maxLength={18} onChange={e=>setAnnual(e.target.value)}/></label>
    <label>使用年限<input className="input" inputMode="numeric" value={years} maxLength={3} onChange={e=>setYears(e.target.value)}/></label>
    <div role="status">{result?<><p>假设新增 {result.extra} 元</p>
      {[[base,'已计入'],[result.total,'推演小计']].map(([amount,name])=><div key={name}>{name} {amount} 元
        <meter aria-label={name} value={Number(amount)} max={Number(result.total)||1}/></div>)}</>:annual?'请输入非负金额（最多两位小数）和 1 至 100 年的整数年限。':'输入每年费用后对比小计。'}</div>
    <button type="button" className="lg-link" onClick={()=>{setAnnual('');setYears('1');}}>清除假设</button>
  </details>;
}
