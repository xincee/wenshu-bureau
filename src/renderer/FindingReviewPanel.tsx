import {auditFinding} from '../core/finding-audit';
import React,{useState} from 'react';
import type {FindingReview} from '../core/projects';
import type {Report} from '../core/lattice';

export type ReviewProps={
  entries:FindingReview[];
  save?:(index:number,entry?:FindingReview)=>void;
};
export function FindingReviewPanel({report,entries,save,stale,jump}:ReviewProps & {
  report:Report;stale:boolean;jump:(ref:string,quote:string,trigger:HTMLButtonElement)=>void
}) {
  const [draft,setDraft]=useState<FindingReview>();
  const [only,setOnly]=useState(false);
  const accepted=entries.filter(e=>e.action!=='驳回').length;
  return <details className="lg-plan lg-document" data-testid="finding-review">
    <summary>逐条审核 · 已采纳 {accepted} · 已驳回 {entries.length-accepted} · 待审核 {report.rows.length-entries.length}</summary>
    <p>{stale?'来源已变化，仅查看当时的判断。':'审核保存在分析卡内，保留原报告。人工采纳不代表事实已核实。'}</p>
    <label><input type="checkbox" checked={only} disabled={!!draft} onChange={e=>setOnly(e.target.checked)}/>只看已采纳</label>
    {report.rows.map((row,index)=>{
      const entry=entries.find(e=>e.index===index);
      if (only && (!entry || entry.action==='驳回')) return null;
      const editing=draft?.index===index;
      const warnings=auditFinding(row,report.sources,entry?.action==='修改'?entry.text:row.judgment);
      return <section key={index} className="lg-plan" data-testid="finding-entry">
        <b>{index+1} · {report.models.find(m=>m.id===row.model)?.name} · {entry?.action??'待审核'}</b>
        {entry?.action==='修改' && <p>人工修订 · {entry.text}</p>}
        <p>AI 原稿 · {row.judgment}</p>
        {entry?.action==='驳回' && entry.text && <p>驳回原因 · {entry.text}</p>}
        {!!warnings.length && <p className="lg-warning">{warnings.join('；')}</p>}
        <small>{row.evidence}</small>
        {[...row.citations,...(row.counterCitations??[])].map((c,i)=><button key={i} className="lg-link" type="button"
          onClick={e=>jump(c.ref,c.quote,e.currentTarget)}>{i<row.citations.length?'依据':'反证'} {c.ref}</button>)}
        {save && !stale && (editing?<div>
          <label>{draft.action==='修改'?'修改后的判断':'驳回原因（选填）'}
            <textarea autoFocus maxLength={2000} rows={4} style={{width:'100%',boxSizing:'border-box'}} value={draft.text}
              onChange={e=>setDraft({...draft,text:e.target.value})}/></label>
          <button type="button" disabled={draft.action==='修改' && !draft.text.trim()}
            onClick={()=>{save(index,{...draft,text:draft.text.trim()});setDraft(undefined);}}>确认{draft.action}</button>
          <button type="button" onClick={()=>setDraft(undefined)}>放弃编辑</button>
        </div>:<div className="lg-review-links">
          {entry?.action!=='采纳' && <button type="button" disabled={!!draft} onClick={()=>save(index,{index,action:'采纳',text:''})}>采纳原稿</button>}
          <button type="button" disabled={!!draft} onClick={()=>setDraft({index,action:'修改',text:entry?.action==='修改'?entry.text:row.judgment})}>修改判断</button>
          <button type="button" disabled={!!draft} onClick={()=>setDraft({index,action:'驳回',text:entry?.action==='驳回'?entry.text:''})}>驳回</button>
          {entry && <button type="button" disabled={!!draft} onClick={()=>save(index)}>恢复待审核</button>}
        </div>)}
      </section>;
    })}
  </details>;
}
