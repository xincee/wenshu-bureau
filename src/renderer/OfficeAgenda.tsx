import React, {useEffect, useState} from 'react';
import {agendaBrief, agendaGroups, type AgendaGroup, type OfficeTask} from '../core/office-agenda';
import {api} from './api';
import {Icon} from './ui';

type Props = {ai: boolean; open: (task: OfficeTask) => void; version: number};
const icons = ['bell','board','review','file'];
const explanations = ['超过回款日仍有余额','七天内应发及逾期未发','等待审批人签字','票面信息待补齐'];

export function OfficeAgenda({ai, open, version}: Props) {
  const [data,setData] = useState<{asOf:string;tasks:OfficeTask[]} | null>(null);
  const [group,setGroup] = useState<AgendaGroup | ''>('');
  const [ids,setIds] = useState<string[]>([]);
  const [error,setError] = useState(''), [message,setMessage] = useState('');
  const [advice,setAdvice] = useState(''), [busy,setBusy] = useState(false);
  const [reload,setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    async function read() {
      try { const next = await api.officeTasks(); if (alive) {setData(next);setError('');} }
      catch(e) { if (alive) setError(String(e)); }
    }
    void read();
    const timer = window.setInterval(read,60000);
    window.addEventListener('focus',read);
    return () => {alive = false;window.clearInterval(timer);window.removeEventListener('focus',read);};
  }, [version,reload]);
  const tasks = data?.tasks || [];
  const visible = group ? tasks.filter(t=>t.group===group) : tasks;
  const picked = visible.filter(t=>ids.includes(t.id));
  function select(next: string[]) {setIds(next);setMessage('');setAdvice('');}
  async function share(withModel:boolean) {
    setBusy(true);setMessage('');setAdvice('');
    try {
      if (withModel) setAdvice(await api.officeTaskAdvice(picked.map(t=>t.id)));
      else {
        const brief = agendaBrief(picked,data!.asOf);
        await api.copyText(JSON.stringify(brief,null,2));
        setMessage('已复制 '+picked.length+' 项待办，可粘贴给 AI。');
      }
    } catch(e) {setMessage(String(e));} finally {setBusy(false);}
  }
  return <section className="office-agenda" aria-label="办公待办">
    <header className="agenda-head"><div><h3>办公待办</h3><p>{data?.asOf}　按本机台账自动整理</p></div>
      <button className="btn btn-sm" onClick={()=>setReload(n=>n+1)}><Icon name="refresh" size={14}/> 刷新</button></header>
    {error && <p role="alert">{error}</p>}
    <div className="agenda-metrics">{agendaGroups.map((name,i)=><button key={name} className={'agenda-metric tone-'+i} aria-pressed={group===name}
      disabled={busy} onClick={()=>{setGroup(group===name?'':name);select([]);}}>
      <span><Icon name={icons[i]} size={17}/> {name}</span><strong>{data?tasks.filter(t=>t.group===name).length:'—'}</strong><small>{explanations[i]}</small>
    </button>)}</div>
    <div className="agenda-queue"><header><h4>{group||'全部待办'}</h4>
      {group&&<button className="link" disabled={busy} onClick={()=>{setGroup('');select([]);}}>查看全部</button>}</header>
      {visible.map(t=><div key={t.id} className="agenda-task"><input type="checkbox" aria-label={'选择 '+t.group+' '+t.reference} disabled={busy}
        checked={ids.includes(t.id)} onChange={e=>select(e.target.checked?[...ids,t.id]:ids.filter(id=>id!==t.id))}/>
        <div><b>{t.party||t.company||'待核对单位'}</b><small>{t.reference}{t.company && ' · '+t.company}</small></div>
        <div><span>{t.group}</span><small>{t.detail}{t.date && ' · '+t.date}</small></div>
        <button className="btn btn-sm" onClick={()=>open(t)}>打开原单</button></div>)}
      {!visible.length && <p className="agenda-empty">{error?'读取失败，可点击刷新重试。':!data?'正在读取本地台账…':group?'当前没有这类待办。':'当前没有到期待办。新订单、付款申请和待核对发票会自动出现在这里。'}</p>}
    </div>
    {visible.length>0&&<footer><span>已选 {picked.length} 项</span><button className="btn btn-sm" disabled={!picked.length||busy} onClick={()=>void share(false)}>复制待办给 AI</button>
      {ai&&<button className="btn btn-primary btn-sm" disabled={!picked.length||busy} onClick={()=>void share(true)}>{busy?'处理中…':'让 AI 建议跟进顺序'}</button>}</footer>}
    {message&&<p role="status">{message}</p>}{advice&&<section className="agenda-advice"><h4>AI 跟进建议</h4><p>{advice}</p></section>}
  </section>;
}
