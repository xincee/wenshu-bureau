import React, { useState,useEffect } from 'react';
import { decisionOptions, isRating, weightedTotals, type Decision, type DecisionAction, type SealDecisionInput } from '../core/decision';
import {api} from './api';
import {money,type TradeView} from '../core/trade-types';
import { ymd } from '../core/calendar';
import type { BoardItem } from '../core/projects';
import { biText } from './i18n';
import { confirmDialog, Modal } from './ui';

export function DecisionLifecycle({ projectId,decision, items, busy, onAction, onClose, onExport, onReopen }: {
  projectId:number;
  decision: Decision;
  items: BoardItem[];
  busy: boolean;
  onAction: (action: DecisionAction) => Promise<boolean>;
  onClose: () => void;
  onExport: () => Promise<void>;
  onReopen: () => Promise<void>;
}) {
  return decision.verdict
    ? <Retrospective projectId={projectId} decision={decision} busy={busy} onAction={onAction} onClose={onClose} onExport={onExport} onReopen={onReopen} />
    : <SealDecision decision={decision} items={items} busy={busy} onAction={onAction} onExport={onExport} onClose={onClose} />;
}

function SealDecision({ decision, items, busy, onAction, onExport, onClose }: {
  decision: Decision; items: BoardItem[]; busy: boolean;
  onAction: (action: DecisionAction) => Promise<boolean>; onExport: () => Promise<void>; onClose: () => void;
}) {
  const [option, setOption] = useState('');
  const [by, setBy] = useState(decision.owner);
  const [rationale, setRationale] = useState('');
  const [dissent, setDissent] = useState('');
  const [reviewDate, setReview] = useState(decision.reviewDate ?? '');
  const [tasks, setTasks] = useState<SealDecisionInput['followUps']>([]);
  const options = decisionOptions(items);
  const names = new Map(options.map((item) => [item.id, item.text || item.fileName || biText('未命名选项', 'Untitled option')]));
  const rejected = new Set(weightedTotals(decision, [...names.keys()]).filter((row) => row.vetoes.length).map((row) => row.optionItemId));
  const assign = (index: number, key: keyof SealDecisionInput['followUps'][number], value: string) =>
    setTasks((rows) => rows.map((row, i) => i === index ? { ...row, [key]: value } : row));
  const canSeal = !!option && !!by.trim() && !!rationale.trim() && tasks.every((task) => task.title.trim() && task.assignee.trim() && task.dueDate);
  return <Modal width={760} title={biText('结案与执行', 'Close decision and assign actions')} className="clue-reading-modal" onClose={onClose}
    footer={<button className="btn btn-primary" disabled={!canSeal || busy} onClick={async () => {
      const confirmed = await confirmDialog(biText('确认结案', 'Confirm closure'), <p>
        {biText(`选定「${names.get(option)}」并将原案设为只读。复盘时可以补录实际结果。`,
          `Select “${names.get(option)}” and make this case read-only. Actual results can be recorded at review.`)}
      </p>, biText('结案并导出记录', 'Close and export record'));
      if (confirmed && await onAction({ kind: 'seal', input: { optionItemId: option, by, rationale, reviewDate: reviewDate || undefined,
        dissent: dissent.split('\n').map((line) => line.trim()).filter(Boolean), followUps: tasks } })) await onExport();
    }}>{biText('结案并导出记录', 'Close and export record')}</button>}>
    <div className="clue-decision-setup">
      {decision.question && <h3 className="clue-case-question">{decision.question}</h3>}
      <div className="clue-decision-fields">
        <label>{biText('选定方案', 'Selected option')}<select className="input" value={option} onChange={(e) => setOption(e.target.value)}>
          <option value="">{biText('选择方案', 'Select an option')}</option>
          {[...names].map(([id, name]) => <option key={id} value={id} disabled={rejected.has(id)}>{name}{rejected.has(id) && biText(' · 底线未通过', ' · Below minimum')}</option>)}
        </select></label>
        <label>{biText('拍板人', 'Decision owner')}<input className="input" value={by} maxLength={80} onChange={(e) => setBy(e.target.value)} /></label>
      </div>
      <label>{biText('拍板理由', 'Rationale')}<textarea className="input" rows={3} maxLength={1800}
        value={rationale} onChange={(e) => setRationale(e.target.value)} /></label>
      <label>{biText('反对意见（可选）', 'Dissent (optional)')}<textarea className="input" rows={2} maxLength={2400}
        value={dissent} onChange={(e) => setDissent(e.target.value)} /></label>
      <label>{biText('复盘日期（可选）', 'Review date (optional)')}<input className="input" type="date"
        value={reviewDate} onChange={(e) => setReview(e.target.value)} /></label>
      <div className="clue-decision-criteria">
        <div className="clue-decision-criterion-head"><strong>{biText('执行事项', 'Follow-up actions')}</strong>
          <button className="btn btn-sm" disabled={tasks.length >= 30} onClick={() => setTasks([...tasks, { title: '', assignee: '', dueDate: '' }])}>
            {biText('添加事项', 'Add action')}
          </button></div>
        {tasks.map((task, i) => <div className="clue-decision-criterion" key={i}>
          <label>{biText('事项内容', 'Action')}<input className="input" maxLength={180} value={task.title} onChange={(e) => assign(i, 'title', e.target.value)} /></label>
          <label>{biText('负责人', 'Assignee')}<input className="input" maxLength={80} value={task.assignee} onChange={(e) => assign(i, 'assignee', e.target.value)} /></label>
          <label>{biText('截止日', 'Due date')}<input className="input" type="date" value={task.dueDate} onChange={(e) => assign(i, 'dueDate', e.target.value)} /></label>
          <button className="btn btn-sm" aria-label={biText(`移除事项 ${i + 1}`, `Remove action ${i + 1}`)} onClick={() => setTasks(tasks.filter((_, j) => i !== j))}>×</button>
        </div>)}
      </div>
    </div>
  </Modal>;
}

function Retrospective({ projectId,decision, busy, onAction, onClose, onExport, onReopen }: {
  projectId:number; decision: Decision; busy: boolean; onAction: (action: DecisionAction) => Promise<boolean>;
  onClose: () => void; onExport: () => Promise<void>; onReopen: () => Promise<void>;
}) {
  const verdict = decision.verdict!;
  const history = decision.retrospective;
  const [tradeRows,setTradeRows]=useState<TradeView[]>([]),[formStatus,setFormStatus]=useState(''),[creating,setCreating]=useState(false);
  useEffect(()=>{void api.tradeList().then(rows=>setTradeRows(rows.filter(o=>o.projectId===projectId))).catch(e=>setFormStatus(String(e)));},[projectId]);
  const [result, setResult] = useState(history?.result ?? '');
  const [quality, setQuality] = useState(history?.decisionQuality.toString() ?? '');
  const [outcome, setOutcome] = useState(history?.outcome.toString() ?? '');
  const [lessons, setLessons] = useState(history?.lessons ?? '');
  const valid = result.trim() && quality !== '' && outcome !== '' && isRating(Number(quality)) && isRating(Number(outcome));
  const relevant = weightedTotals(decision, Object.keys(verdict.optionNames));
  return <Modal width={840} title={biText('结案复盘', 'Decision review')} className="clue-reading-modal" onClose={onClose}
    footer={<>
      <button className="btn" disabled={busy||creating} onClick={async()=>{setCreating(true);try{const f=await api.tradeDecisionForm(projectId);setFormStatus('采购请购草稿已归档，可到行政台账核对和导出。');}catch(e){setFormStatus(String(e));}finally{setCreating(false);}}}>生成采购请购单</button>
      <button className="btn" disabled={busy} onClick={() => void onReopen()}>{biText('重新立案', 'Reopen as a new case')}</button>
      <button className="btn" disabled={busy} onClick={() => void onExport()}>{biText('导出决策记录', 'Export decision record')}</button>
      <button className="btn btn-primary" disabled={!valid || busy}
        onClick={() => void onAction({ kind: 'retrospective', input: { result, decisionQuality: Number(quality), outcome: Number(outcome), lessons } })}>
        {biText('保存复盘', 'Save review')}
      </button>
    </>}>
    <div className="clue-reading-columns">
      <section className="clue-case-original">
        <h4>{biText('当时的决策', 'Original decision')}</h4>
        <p>{decision.question}</p>
        <p><strong>{verdict.optionNames[verdict.optionItemId]}</strong> · {verdict.by} · {ymd(verdict.at)}</p>
        <p>{verdict.rationale}</p><p role="status">{formStatus}</p>
        {tradeRows.length>0&&<><strong>关联台账执行情况</strong>{tradeRows.map(o=><p key={o.id}>{o.number}　{o.party}　{o.currency} {money(o.total)}　{o.kind==='销售'?'已收':'已付'} {money(o.paid)}　{o.delivery}</p>)}</>}
        {!!relevant.length && <ul>{relevant.map((row) => <li key={row.optionItemId}>
          {verdict.optionNames[row.optionItemId]} · {row.vetoes.length ? biText('底线未通过', 'Below minimum')
            : row.total?.toFixed(2) ?? biText('待评分', 'Unscored')}
        </li>)}</ul>}
        {decision.blindVote && <p>{biText('盲投', 'Initial vote')} · {verdict.optionNames[decision.blindVote.optionItemId] ?? biText('原选项缺失', 'Original option unavailable')}</p>}
        {verdict.dissent.length > 0 && <><strong>{biText('反对意见', 'Dissent')}</strong><ul>{verdict.dissent.map((entry, i) => <li key={i}>{entry}</li>)}</ul></>}
        {verdict.followUps.length > 0 && <><strong>{biText('执行事项', 'Follow-up actions')}</strong><ul>{verdict.followUps.map((task) => <li key={task.id}>
          {task.title} · {task.assignee} · {task.dueDate}
        </li>)}</ul></>}
      </section>
      <section className="clue-case-review">
        <h4>{biText('实际结果', 'Actual results')}{decision.reviewDate && <small> · {decision.reviewDate}</small>}</h4>
        <div className="clue-decision-setup">
          <label>{biText('结果记录', 'Result summary')}<textarea className="input" rows={3} maxLength={3000} value={result} onChange={(e) => setResult(e.target.value)} /></label>
          <div className="clue-decision-fields">
            <label>{biText('决策质量（0–10）', 'Decision quality (0–10)')}<input className="input" type="number" min={0} max={10} step={0.1}
              value={quality} onChange={(e) => setQuality(e.target.value)} /></label>
            <label>{biText('结果评分（0–10）', 'Outcome score (0–10)')}<input className="input" type="number" min={0} max={10} step={0.1}
              value={outcome} onChange={(e) => setOutcome(e.target.value)} /></label>
          </div>
          <label>{biText('下次要调整什么', 'What to change next time')}<textarea className="input" rows={2} maxLength={1800}
            value={lessons} onChange={(e) => setLessons(e.target.value)} /></label>
        </div>
      </section>
    </div>
  </Modal>;
}
