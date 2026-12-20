import React,{useMemo,useState} from 'react';
import {reviewGroup,reconciliationTotals,type ReviewRow,type payrollSummary} from '../core/payroll-review';
import type {Month} from '../core/attendance';

const groups=['清单偏高','清单偏低','试算待核实','重复记录','缺少记录','无法比对','金额一致'] as const;

export function PayReconciliation({rows,summary,data,inspect}:{rows:ReviewRow[];data:Month;
  summary:ReturnType<typeof payrollSummary>;inspect:(code:string)=>void}){
  const [filter,setFilter]=useState('全部');
  const [query,setQuery]=useState('');
  const [limit,setLimit]=useState(20);
  const totals=useMemo(()=>reconciliationTotals(rows),[rows]);
  const entries=useMemo(()=>new Map(summary.entries.map(e=>[e.code,e])),[summary]);
  const visible=rows.filter(row=>(filter==='全部'||(filter==='待核实'?!!row.issue:reviewGroup(row)===filter))
    && row.code.includes(query.trim()));
  return <section className="pay-check" aria-label="实发差额复核">
    <p role="status">可比 {totals.included} 条 · 清单 {totals.actual} 元 · 预计 {totals.expected} 元
      <br/><b>清单偏高合计 {totals.higher} 元 · 偏低合计 {totals.lower} 元</b></p>
    <p>未计入 {totals.excluded} 条，包括重复、缺少记录、试算待核实或无法比对的项目。汇总按整表计算，缺少记录不代表未发薪。</p>
    <div className="att-fields">
      <label>对账筛选<select value={filter} onChange={e=>{setFilter(e.target.value);setLimit(20);}}>
        <option value="全部">全部 · {rows.length}</option>
        <option value="待核实">待核实 · {rows.filter(r=>r.issue).length}</option>
        {groups.map(g=><option key={g} value={g}>{g} · {totals.counts.get(g)??0}</option>)}
      </select></label>
      <label>查找员工代号<input type="search" value={query} onChange={e=>{setQuery(e.target.value);setLimit(20);}}/></label>
    </div>
    <div className="att-preview">
      {!visible.length && <p role="status">没有符合当前条件的记录。</p>}
      {visible.slice(0,limit).map(r=>{
        const entry=entries.get(r.code);
        const pay=data.people.find(p=>p.code===r.code)?.pay;
        return <div className="pay-check-row" key={r.line+':'+r.code}>
          <b>{r.line?'第 '+r.line+' 行':'本月台账'} · {r.code||'无代号'} · {reviewGroup(r)}</b>
          {r.issue && <span> · {r.issue}</span>}
          {r.difference && <div>清单 {r.amount} − 预计 {r.net} = {r.difference} 元{r.pending?'（暂估）':''}</div>}
          {r.related.length>1 && <div>同月清单行号 {r.related.slice(0,10).join('、')}{r.related.length>10?' 等 '+r.related.length+' 行':''}</div>}
          {r.issue==='月份不符' && <div>清单月份 {r.periodKey||'空白'}</div>}
          {r.issue==='币种待核实' && <div>清单币种 {r.currency||'空白'}</div>}
          {entry && r.periodKey===data.month && <details>
            <summary>核对 {r.code} 的工资构成</summary>
            {entry.result.error ? <p>{entry.result.error}</p> : <>
              <p>固定工资 {pay?.salary} · 奖金补贴 {pay?.bonus||'0'} · 计件 {entry.result.piece} · 绩效 {entry.result.performance} · 提成 {entry.result.commission} · 缺勤扣款 {entry.result.deduction} 元</p>
              <p>应发 {entry.result.gross} − 个人五险一金 {entry.result.personal} − 个税 {pay?.tax||'0'} − 其他扣款 {pay?.other||'0'} = 预计实发 {entry.result.net} 元</p>
            </>}
            {entry.issues.length>0 && <p>考勤待核实 {entry.issues.length} 天 · {entry.issues[0].date} {entry.issues[0].reason}</p>}
            {entry.result.negative && <p>预计实发为负，请复核扣款。</p>}
            <button className="lg-link" onClick={()=>inspect(r.code)}>查看工资明细</button>
          </details>}
        </div>;
      })}
    </div>
    {visible.length>limit && <button className="btn btn-sm" onClick={()=>setLimit(limit+50)}>查看更多</button>}
  </section>;
}
