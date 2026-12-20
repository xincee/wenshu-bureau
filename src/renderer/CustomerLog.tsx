import React,{useState} from 'react';
import {followKey} from '../core/work-agenda';
import {api} from './api';
import {ymd} from '../core/calendar';
import {saleLines,followStages,followState,type FollowUp,type TradeView} from '../core/trade-types';

function fresh(previous?:FollowUp):FollowUp{
  return {id:crypto.randomUUID(),customer:previous?.customer??'',contact:previous?.contact??'',phone:previous?.phone??'',
    owner:previous?.owner??'',orderId:previous?.orderId??'',date:ymd(),method:previous?.method??'电话',
    stage:previous?.stage??'初次接洽',content:'',next:'',action:''};
}
export function CustomerLog({orders,open}:{orders:TradeView[];open:(id:string)=>void}){
  const [rows,setRows]=useState<FollowUp[]>([]);
  const [draft,setDraft]=useState<FollowUp>();
  const [filter,setFilter]=useState('全部'),[q,search]=useState(''),[message,msg]=useState('');
  const [busy,setBusy]=useState(false);
  React.useEffect(()=>{let active=true;api.customerLog().then(list=>{if(active)setRows(list);}).catch(e=>msg(String(e)));return ()=>{active=false;};},[]);
  const [owner,setOwner]=useState('');
  const byId=new Map(orders.map(o=>[o.id,o]));
  const today=ymd();
  const keys=new Set<string>();
  const history=rows.map(row=>{
    const key=followKey(row);
    const state=keys.has(key)?'历史记录':followState(row,today);
    keys.add(key);
    return {row,state,order:byId.get(row.orderId)};
  });
  const scoped=history.filter(h=>!owner||h.row.owner===owner);
  const visible=scoped.filter(({row,order,state})=>(filter==='历史记录'?state===filter:filter==='全部'?state!=='历史记录':state===filter)
    && [row.customer,row.owner,row.contact,row.phone,row.content,row.action,order?.number,order?.sale&&saleLines(order.sale).map(line=>line.model).join(" / ")].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a,b)=>(a.row.next||'9999').localeCompare(b.row.next||'9999'));
  const field=(k:keyof FollowUp,label:string,type='text')=>draft&&<label>{label}
    <input type={type} maxLength={200} value={draft[k]} onChange={e=>setDraft({...draft,[k]:e.target.value})}/></label>;
  return <section className="customer-log">
    <div className="trade-bar"><h3>{draft?'新增跟进':'客户跟进表'}</h3>{!draft&&<button className="trade-primary"  onClick={()=>{setDraft(fresh());msg('');}}>新增跟进</button>}</div>
    {draft&&<fieldset disabled={busy} className="trade-editor">
      <h4>客户与负责人</h4><div className="trade-grid client-base">
        <label>关联销售订单<select value={draft.orderId} onChange={e=>{
          const o=byId.get(e.target.value);
          setDraft({...draft,orderId:o?.id??'',customer:o?.party??draft.customer,owner:o?.owner||draft.owner,
            ...(o && o.party!==draft.customer?{contact:'',phone:''}:{})});
        }}><option value="">暂不关联</option>{orders.map(o=><option key={o.id} value={o.id}>{o.number} · {o.party} · {o.company}</option>)}</select></label>
        <label>客户名称<input list="follow-parties" readOnly={!!draft.orderId} value={draft.customer} maxLength={200} onChange={e=>setDraft({...draft,customer:e.target.value})}/></label>
        <datalist id="follow-parties">{[...new Set([...orders.map(o=>o.party),...rows.map(r=>r.customer)])].map(p=><option key={p}>{p}</option>)}</datalist>
        {field('contact','联系人')}{field('phone','电话 / 邮箱')}{field('owner','业务员')}
      </div>
      <h4>本次沟通</h4><div className="trade-grid client-contact">
        {field('date','跟进日期','date')}{field('method','沟通方式')}
        <label>跟进阶段<select value={draft.stage} onChange={e=>setDraft({...draft,stage:e.target.value as FollowUp['stage']})}>
          {followStages.map(stage=><option key={stage}>{stage}</option>)}</select></label>

      </div>
      <label>沟通内容<textarea rows={3} value={draft.content} maxLength={3000} onChange={e=>setDraft({...draft,content:e.target.value})}/></label>
      <h4>后续安排</h4><div className="trade-grid client-next">
        {field('next','下次跟进','date')}{field('action','下一步行动')}
      </div>
      <div className="client-actions"><button className="trade-primary" onClick={async()=>{
        setBusy(true);
        try{setRows(await api.customerLog(draft));window.dispatchEvent(new Event('decision-updated'));setDraft(undefined);search('');setFilter('全部');setOwner('');msg('跟进已保存到本机。');}
        catch(e){msg(String(e));}finally{setBusy(false);}
      }}>保存跟进</button> <button onClick={()=>setDraft(undefined)}>取消</button></div>
    </fieldset>}
    <p role="status">{message}</p>
    {!draft&&<><div className="trade-filters">
      <label>查询跟进<input value={q} placeholder="客户、订单号、型号、业务员" onChange={e=>search(e.target.value)}/></label>
      <label>筛选业务员<select value={owner} onChange={e=>setOwner(e.target.value)}><option value="">全部</option>
        {[...new Set(rows.map(r=>r.owner).filter(Boolean))].map(o=><option key={o}>{o}</option>)}</select></label>
      <label>跟进安排<select value={filter} onChange={e=>setFilter(e.target.value)}>
        {['全部','已逾期','今日跟进','已安排','未安排','已结束','历史记录'].map(f=><option key={f}>{f}</option>)}</select></label>
    </div>
    <p className="client-counts"><b>今日跟进 {scoped.filter(h=>h.state==='今日跟进').length}</b><b>已逾期 {scoped.filter(h=>h.state==='已逾期').length}</b>每笔订单只提醒最新进展，未关联订单按客户、联系人和业务员区分。</p>
    <div className="client-scroll"><table><thead><tr>{['客户 / 联系人','订单号 / 型号','业务员','跟进日期','阶段 / 方式','沟通内容','下次跟进 / 行动','操作'].map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{visible.map(({row:r,state,order})=><tr key={r.id}>
        <td><b>{r.customer}</b><br/>{r.contact} {r.phone}</td>
        <td>{order?<button onClick={()=>open(order.id)}>{order.number}</button>:'—'}<br/>{order?.sale&&saleLines(order.sale).map(line=>line.model).join(" / ")}</td>
        <td>{r.owner}</td><td>{r.date}</td><td>{r.stage}<br/>{r.method}</td>
        <td>{r.content}</td><td><b className={state==='已逾期'?'is-late':''}>{state}</b> {r.next}<br/>{r.action}</td>
        <td><button disabled={!!draft} onClick={()=>{setDraft(fresh(r));msg('');}}>继续跟进</button></td>
      </tr>)}</tbody></table></div>
    {!visible.length&&<p>没有匹配的跟进记录。可先登记客户，成交后再关联订单。</p>}
    </>}
  </section>;
}
