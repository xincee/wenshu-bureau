import React, {useEffect, useState} from 'react';
import {agendaBrief, agendaGroups, type AgendaGroup, type OfficeTask} from '../core/office-agenda';
import {api} from './api';
import {useLocale} from './i18n';
import {Icon} from './ui';

type Props = {ai: boolean; open: (task: OfficeTask) => void; version: number};
const icons = ['bell','board','review','file'];

export function OfficeAgenda({ai, open, version}: Props) {
  const { bi } = useLocale();
  const explanations = [
    bi('超过回款日仍有余额', 'Balance remaining past due date'),
    bi('七天内应发及逾期未发', 'Due within 7 days or overdue'),
    bi('等待审批人签字', 'Awaiting approver signatures'),
    bi('票面信息待补齐', 'Invoice fields to be verified'),
  ];
  const groupLabel = (g: AgendaGroup) => {
    switch (g) {
      case '回款逾期': return bi('回款逾期', 'Overdue Receivables');
      case '发货跟进': return bi('发货跟进', 'Shipment Follow-up');
      case '付款签批': return bi('付款签批', 'Payment Approvals');
      case '发票核对': return bi('发票核对', 'Invoice Verification');
    }
  };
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
        setMessage(bi('已复制 '+picked.length+' 项待办，可粘贴给 AI。', `Copied ${picked.length} agenda item(s) for AI.`));
      }
    } catch(e) {setMessage(String(e));} finally {setBusy(false);}
  }
  return <section className="office-agenda" aria-label={bi('办公待办', 'Office Agenda')}>
    <header className="agenda-head"><div><h3>{bi('办公待办', 'Office Agenda')}</h3><p>{data?.asOf}{bi('　按本机台账自动整理', ' · Auto-compiled from local ledgers')}</p></div>
      <button className="btn btn-sm" onClick={()=>setReload(n=>n+1)}><Icon name="refresh" size={14}/> {bi('刷新', 'Refresh')}</button></header>
    {error && <p role="alert">{error}</p>}
    <div className="agenda-metrics">{agendaGroups.map((name,i)=><button key={name} className={'agenda-metric tone-'+i} aria-pressed={group===name}
      disabled={busy} onClick={()=>{setGroup(group===name?'':name);select([]);}}>
      <span><Icon name={icons[i]} size={17}/> {groupLabel(name)}</span><strong>{data?tasks.filter(t=>t.group===name).length:'—'}</strong><small>{explanations[i]}</small>
    </button>)}</div>
    <div className="agenda-queue"><header><h4>{group?groupLabel(group):bi('全部待办', 'All Agenda Items')}</h4>
      {group&&<button className="link" disabled={busy} onClick={()=>{setGroup('');select([]);}}>{bi('查看全部', 'View All')}</button>}</header>
      {visible.map(t=><div key={t.id} className="agenda-task"><input type="checkbox" aria-label={bi('选择 '+t.group+' '+t.reference, 'Select '+groupLabel(t.group)+' '+t.reference)} disabled={busy}
        checked={ids.includes(t.id)} onChange={e=>select(e.target.checked?[...ids,t.id]:ids.filter(id=>id!==t.id))}/>
        <div><b>{t.party||t.company||bi('待核对单位', 'Unverified Counterparty')}</b><small>{t.reference}{t.company && ' · '+t.company}</small></div>
        <div><span>{groupLabel(t.group)}</span><small>{t.detail}{t.date && ' · '+t.date}</small></div>
        <button className="btn btn-sm" onClick={()=>open(t)}>{bi('打开原单', 'Open Record')}</button></div>)}
      {!visible.length && <p className="agenda-empty">{error?bi('读取失败，可点击刷新重试。', 'Failed to load. Click Refresh to retry.'):!data?bi('正在读取本地台账…', 'Loading local ledgers…'):group?bi('当前没有这类待办。', 'No agenda items in this category.'):bi('当前没有到期待办。新订单、付款申请和待核对发票会自动出现在这里。', 'No upcoming agenda items. New orders, payment requests, and unverified invoices appear here automatically.')}</p>}
    </div>
    {visible.length>0&&<footer><span>{bi(`已选 ${picked.length} 项`, `${picked.length} selected`)}</span><button className="btn btn-sm" disabled={!picked.length||busy} onClick={()=>void share(false)}>{bi('复制待办给 AI', 'Copy for AI')}</button>
      {ai&&<button className="btn btn-primary btn-sm" disabled={!picked.length||busy} onClick={()=>void share(true)}>{busy?bi('处理中…', 'Working…'):bi('让 AI 建议跟进顺序', 'Ask AI for Follow-up Priority')}</button>}</footer>}
    {message&&<p role="status">{message}</p>}{advice&&<section className="agenda-advice"><h4>{bi('AI 跟进建议', 'AI Follow-up Advice')}</h4><p>{advice}</p></section>}
  </section>;
}
