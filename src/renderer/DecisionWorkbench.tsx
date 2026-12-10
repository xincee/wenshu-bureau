import React, { useMemo, useState } from 'react';
import {
  blindClash, decisionDate, decisionOptions, flipThreshold, gutRatio, isRating, openConflicts, premiseAlerts, scoreEvidence, weightedTotals,
  type Decision, type DecisionAction, type DecisionCriterion, type DecisionPremise,
} from '../core/decision';
import { clueFingerprint, type ClueQuote } from '../core/clue-types';
import type { Board, BoardItem } from '../core/projects';
import type { FileRow } from '../core/store';
import { clueLocation } from './ClueCharts';
import { biText } from './i18n';
import {api} from './api';
import type {SkillOutput} from '../core/office-skills';
import { Modal } from './ui';
import { DecisionTemplates, PeerReviewPanel, SimilarCases } from './DecisionCollaboration';
import { applyDecisionTemplate, findDecisionTemplate, type DecisionTemplateId } from '../core/decision-templates';

type DecisionBoard = Pick<Board, 'items' | 'edges' | 'files'>;
const optionTitle = (item: BoardItem) => item.text || item.fileName || biText('未命名选项', 'Untitled option');
const lines = (text: string) => text.split('\n').map((line) => line.trim()).filter(Boolean);

export function DecisionWorkbench({ projectId, decision, board, busy, onAction, onClose, onOpenFile, onOpenProject, onPrepare, onAddEvidence, sources, readOnly }: {
  projectId: number;
  decision: Decision | null;
  board: DecisionBoard;
  busy: boolean;
  onAction: (action: DecisionAction) => Promise<boolean>;
  onClose: () => void;
  onOpenFile: (id: number) => void;
  onOpenProject: (id: number) => void;
  onPrepare: () => Promise<void>;
  onAddEvidence: (option: string, source: string) => Promise<string | undefined>;
  sources: Map<string, ClueQuote>;
  readOnly: boolean;
}) {
  const [tab, setTab] = useState<'settings' | 'scores' | 'review'>('settings');
  const [score, setScore] = useState<{ option: BoardItem; criterion: DecisionCriterion } | null>(null);
  const [vote, setVote] = useState('');
  const [report,setReport]=useState<SkillOutput|null>(null),[reportBusy,setReportBusy]=useState(false),[reportError,setReportError]=useState('');
  async function analyze() {
    setReportBusy(true);setReportError('');
    try {await onPrepare();setReport(await api.runOfficeSkill({skill:'analyze_decision',source:'',instruction:'',company:'',direction:'收票',projectId,files:[]},false));}
    catch(e){setReportError(String(e));}finally{setReportBusy(false);}
  }
  const options = decisionOptions(board.items);
  const totals = decision ? weightedTotals(decision, options.map((option) => option.id)) : [];
  const name = (id: string) => {
    const item = options.find((option) => option.id === id);
    return item ? optionTitle(item) : biText('已移出画布的选项', 'Option removed from the board');
  };
  const controlsDisabled = busy || readOnly;
  return <Modal width={860} title={biText('决策评分', 'Decision scoring')} className="clue-reading-modal clue-score-modal" onClose={onClose}>
    {decision&&<div className="clue-decision-setup"><button className="btn btn-sm" disabled={reportBusy||busy} onClick={()=>void analyze()}>{reportBusy?'分析中…':'本地分析方案与假设'}</button>
      {reportError&&<p role="alert">{reportError}</p>}{report&&<details open><summary>{report.title}</summary>
      <pre style={{whiteSpace:'pre-wrap'}}>{report.summary}</pre><button className="btn btn-sm" onClick={()=>void api.officeRevealReport(report.reportPath!).catch(e=>setReportError(String(e)))}>定位报告</button></details>}</div>}
    {!decision ? <>
      <div className="clue-decision-start">
        <p>{biText('开启评分后，墙上会添加「维持现状」作为对照。右键卡片可将它设为选项。', 'Scoring adds a status-quo baseline. Right-click a card to make it an option.')}</p>
        <button className="btn btn-primary" data-testid="decision-start" disabled={controlsDisabled} onClick={() => void onAction({ kind: 'start' })}>
          {biText('开启空白决策评分', 'Start with blank criteria')}
        </button>
      </div>
      <DecisionTemplates disabled={controlsDisabled} onChoose={(templateId, english) => void onAction({ kind: 'start', templateId, english })} />
      <SimilarCases projectId={projectId} onOpen={onOpenProject} />
    </> : <>
      <div className="tabs">
        <button type="button" className={tab === 'settings' ? 'on' : ''} aria-pressed={tab === 'settings'} onClick={() => setTab('settings')}>{biText('问题与标准', 'Question and criteria')}</button>
        <button type="button" className={tab === 'scores' ? 'on' : ''} aria-pressed={tab === 'scores'} onClick={() => setTab('scores')}>{biText('盲投与评分', 'Initial vote and scoring')}</button>
        <button type="button" className={tab === 'review' ? 'on' : ''} aria-pressed={tab === 'review'} onClick={() => setTab('review')}>{biText('匿名评分', 'Anonymous review')}</button>
      </div>
      {tab === 'settings' ? <>
        <DecisionSetup decision={decision} busy={controlsDisabled} onAction={onAction} />
        <SimilarCases projectId={projectId} question={decision.question} template={decision.templateId} onOpen={onOpenProject} />
      </> : tab === 'review' ? <PeerReviewPanel projectId={projectId} disabled={controlsDisabled} onPrepare={onPrepare} /> :
        <div className="clue-decision-scores">
          <div className="clue-decision-vote">
            {decision.blindVote ? <span data-testid="decision-locked-vote">
              <strong>{biText('盲投已锁定', 'Initial vote locked')}</strong> · {name(decision.blindVote.optionItemId)}
            </span> : <>
              <label>{biText('先记录你的直觉选择', 'Record your first choice')}
                <select className="input" value={vote} onChange={(e) => setVote(e.target.value)}>
                  <option value="">{biText('选择方案', 'Select an option')}</option>
                  {options.map((option) => <option key={option.id} value={option.id}>{optionTitle(option)}</option>)}
                </select>
              </label>
              <button className="btn btn-primary" disabled={controlsDisabled || !vote} onClick={() => void onAction({ kind: 'vote', optionItemId: vote })}>
                {biText('锁定盲投', 'Lock initial vote')}
              </button>
            </>}
          </div>
          {!decision.criteria.length ? <p className="muted">{biText('在「问题与标准」里添加评分标准。', 'Add scoring criteria under Question and criteria.')}</p> :
            <div className="clue-decision-table">
              <table>
                <thead><tr><th scope="col">{biText('方案', 'Option')}</th>{decision.criteria.map((c) => <th scope="col" key={c.id}>
                  {c.name}<small>{c.weight}{c.minimum !== undefined && ` · ≥${c.minimum}`}</small>
                </th>)}<th scope="col">{biText('加权总分', 'Weighted score')}</th></tr></thead>
                <tbody>{options.map((option, i) => {
                  const qualified = new Set(scoreEvidence(board, option.id).map((edge) => edge.id));
                  return <tr key={option.id}>
                    <th scope="row">{optionTitle(option)}{option.id === decision.baselineItemId && <small>{biText('对照方案', 'Baseline')}</small>}</th>
                    {decision.criteria.map((criterion) => {
                      const entry = decision.scores[option.id]?.[criterion.id];
                      const hasSource = entry?.evidenceEdgeIds.some((id) => decision.verdict ? decision.verdict.evidenceEdgeIds.includes(id) : qualified.has(id));
                      return <td key={criterion.id}><button className="btn btn-sm" data-testid={`decision-cell-${option.id}-${criterion.id}`}
                        aria-label={`${optionTitle(option)} · ${criterion.name}`} disabled={!decision.blindVote}
                        onClick={() => setScore({ option, criterion })}>
                        {entry?.score ?? '—'}{entry && <small>{hasSource ? biText('有证物', 'Sourced') : biText('凭感觉', 'Judgment')}</small>}
                      </button></td>;
                    })}
                    <td data-testid={`decision-total-${option.id}`}>
                      {totals[i].vetoes.length ? <strong className="clue-veto">{biText('底线未通过', 'Requirement failed')}</strong>
                        : totals[i].total === null ? '—' : totals[i].total!.toFixed(2)}
                    </td>
                  </tr>;
                })}</tbody>
              </table>
            </div>}
        </div>}
      {score && <ScoreEditor key={`${score.option.id}:${score.criterion.id}`} board={board} decision={decision} option={score.option}
        criterion={score.criterion} sources={sources} busy={controlsDisabled} readOnly={readOnly} onOpenFile={onOpenFile}
        onAddEvidence={onAddEvidence} onClose={() => setScore(null)} onAction={onAction} />}
    </>}
  </Modal>;
}

function DecisionSetup({ decision, busy, onAction }: {
  decision: Decision; busy: boolean; onAction: (action: DecisionAction) => Promise<boolean>;
}) {
  const [question, setQuestion] = useState(decision.question);
  const [owner, setOwner] = useState(decision.owner);
  const [review, setReview] = useState(decision.reviewDate ?? '');
  const [risks, setRisks] = useState(decision.preMortem.join('\n'));
  const [limits, setLimits] = useState(decision.stopLoss.join('\n'));
  const [criteria, setCriteria] = useState(decision.criteria);
  const template = findDecisionTemplate(decision.templateId);
  const useTemplate = async (templateId: DecisionTemplateId, english: boolean) => {
    if (!await onAction({ kind: 'template', templateId, english })) return;
    const chosen = applyDecisionTemplate(templateId, english);
    setCriteria(chosen.criteria);
    setQuestion((current) => current || chosen.question);
  };
  const criterion = (id: string, patch: Partial<DecisionCriterion>) =>
    setCriteria((current) => current.map((row) => row.id === id ? { ...row, ...patch } : row));
  const valid = criteria.every((row) => row.name.trim() && row.weight >= 0 && row.weight <= 100 &&
    (row.minimum === undefined || isRating(row.minimum)));
  return <div className="clue-decision-setup">
    <label>{biText('决策问题', 'Decision question')}<input className="input" value={question} maxLength={600} onChange={(e) => setQuestion(e.target.value)} /></label>
    <div className="clue-decision-fields">
      <label>{biText('拍板人', 'Decision owner')}<input className="input" value={owner} maxLength={80} onChange={(e) => setOwner(e.target.value)} /></label>
      <label>{biText('复盘日', 'Review date')}<input className="input" type="date" value={review} onChange={(e) => setReview(e.target.value)} /></label>
      <label>{biText('事前预想的失败原因', 'What could cause failure?')}<textarea className="input" rows={2} value={risks} onChange={(e) => setRisks(e.target.value)} /></label>
      <label>{biText('止损条件', 'Conditions for stopping')}<textarea className="input" rows={2} value={limits} onChange={(e) => setLimits(e.target.value)} /></label>
    </div>
    <div className="clue-decision-actions"><button className="btn" disabled={busy} onClick={() => void onAction({
      kind: 'details', question, owner, reviewDate: review || undefined, preMortem: lines(risks), stopLoss: lines(limits),
    })}>{biText('保存决策信息', 'Save decision details')}</button></div>
    <div className="clue-decision-criteria">
      <div className="clue-decision-criterion-head"><strong>{biText('评分标准', 'Scoring criteria')}</strong>
        <button className="btn btn-sm" disabled={busy || criteria.length >= 20} onClick={() => setCriteria([...criteria, {
          id: `c-${globalThis.crypto.randomUUID()}`, name: '', weight: 10,
        }])}>{biText('添加标准', 'Add criterion')}</button></div>
      {!criteria.length && !decision.criteria.length && !busy &&
        <DecisionTemplates disabled={busy} onChoose={(id, english) => void useTemplate(id, english)} />}
      {template && <details className="clue-template-evidence">
        <summary>{biText(template.label[0], template.label[1])} · {biText('可核对的证物', 'Evidence checklist')}</summary>
        <ul>{template.criteria.map(([zh, en, proof]) => <li key={zh}>{biText(proof, en)}</li>)}</ul>
      </details>}
      {criteria.map((row, index) => <div key={row.id} className="clue-decision-criterion">
        <label>{biText('标准名称', 'Criterion name')}<input className="input" value={row.name} maxLength={80}
          onChange={(e) => criterion(row.id, { name: e.target.value })} data-testid={`decision-criterion-name-${index}`} /></label>
        <label>{biText('相对权重', 'Relative weight')}<input className="input" type="number" min={0} max={100} value={row.weight}
          onChange={(e) => criterion(row.id, { weight: Number(e.target.value) })} /></label>
        <label>{biText('底线分（可选）', 'Minimum score (optional)')}<input className="input" type="number" min={0} max={10} step={0.1}
          value={row.minimum ?? ''} onChange={(e) => criterion(row.id, { minimum: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
        <button type="button" className="btn btn-sm" disabled={busy} aria-label={biText(`移除标准 ${index + 1}`, `Remove criterion ${index + 1}`)}
          onClick={() => setCriteria(criteria.filter((item) => item.id !== row.id))}>×</button>
      </div>)}
      <div className="clue-decision-actions">
        <button className="btn btn-primary" disabled={busy || !valid} onClick={async () => {
          if (await onAction({ kind: 'criteria', criteria })) setCriteria((current) => current.map((row) => ({ ...row, name: row.name.trim() })));
        }}>{biText('保存评分标准', 'Save criteria')}</button>
      </div>
    </div>
  </div>;
}

function ScoreEditor({ board, decision, option, criterion, readOnly, busy, sources, onOpenFile, onAddEvidence, onClose, onAction }: {
  board: DecisionBoard; decision: Decision; option: BoardItem; criterion: DecisionCriterion; busy: boolean; readOnly: boolean;
  sources: Map<string, ClueQuote>;
  onOpenFile: (id: number) => void;
  onAddEvidence: (option: string, source: string) => Promise<string | undefined>;
  onClose: () => void; onAction: (action: DecisionAction) => Promise<boolean>;
}) {
  const entry = decision.scores[option.id]?.[criterion.id];
  const [value, setValue] = useState(entry?.score.toString() ?? '');
  const [selected, setSelected] = useState(entry?.evidenceEdgeIds ?? []);
  const [source, setSource] = useState('');
  const files = new Map(board.files.map((file) => [file.id, file]));
  const edges = decision.verdict ? board.edges.filter((edge) => decision.verdict!.evidenceEdgeIds.includes(edge.id) &&
    (edge.from === option.id || edge.to === option.id)) : scoreEvidence(board, option.id);
  const linked = selected.filter((id) => edges.some((edge) => edge.id === id));
  const save = async (remove = false) => {
    if (await onAction({ kind: 'score', optionItemId: option.id, criterionId: criterion.id, value: remove ? null : Number(value), evidenceEdgeIds: linked })) onClose();
  };
  return <Modal width={630} title={`${optionTitle(option)} · ${criterion.name}`} className="clue-reading-modal clue-score-cell" onClose={onClose}
    footer={!readOnly && <>
      {entry && <button className="btn" disabled={busy} onClick={() => void save(true)}>{biText('清除评分', 'Clear score')}</button>}
      <button className="btn btn-primary" disabled={busy || value === '' || !isRating(Number(value))} onClick={() => void save()}>{biText('保存评分', 'Save score')}</button>
    </>}>
    <label className="clue-decision-score-input">{biText('分数（0–10）', 'Score (0–10)')}<input className="input" type="number" min={0} max={10} step={0.1}
      value={value} disabled={readOnly} data-testid="decision-score-input" onChange={(e) => setValue(e.target.value)} /></label>
    <div className="clue-decision-score-sources">
      <strong>{biText('评分依据', 'Scoring evidence')}</strong>
      {!linked.length && <p className="muted">{biText('未挂证物的评分会标为「凭感觉」。', 'Scores without an attached source are marked as judgment.')}</p>}
      {edges.map((edge) => <article key={edge.id}>
        <label className="form-row checkbox"><input type="checkbox" disabled={readOnly} checked={selected.includes(edge.id)} onChange={(e) => {
          setSelected(e.target.checked ? [...selected, edge.id] : selected.filter((id) => id !== edge.id));
        }} />{edge.label || biText('关联出处', 'Linked evidence')}</label>
        {edge.meta?.quotes?.map((quote) => <div className="clue-decision-quote" key={`${quote.itemId}-${quote.line}`}>
          <button className="link" disabled={!files.has(quote.fileId)} onClick={() => onOpenFile(quote.fileId)}>
            {files.get(quote.fileId)?.name ?? biText('出处缺失', 'Source unavailable')} · {clueLocation(quote)} ↗
          </button>
          <blockquote>{quote.snippet}</blockquote>
        </div>)}
      </article>)}
      {!readOnly && <div className="clue-decision-add-source">
        <select className="input" aria-label={biText('选择证物卡', 'Select an evidence card')} value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">{biText('选择有原文的证物卡', 'Select a card with source text')}</option>
          {board.items.filter((item) => item.id !== option.id && sources.has(item.id)).map((item) =>
            <option key={item.id} value={item.id}>{optionTitle(item)}</option>)}
        </select>
        <button className="btn" disabled={busy || !source} onClick={async () => {
          const id = await onAddEvidence(option.id, source);
          if (id) { setSelected((old) => [...new Set([...old, id])]); setSource(''); }
        }}>{biText('关联为证物', 'Attach evidence')}</button>
      </div>}
    </div>
  </Modal>;
}

export function PremiseEditor({ item, files, onSave, onClose }: {
  item: BoardItem; files: FileRow[]; onSave: (premise: DecisionPremise | undefined) => void; onClose: () => void;
}) {
  const old = item.meta?.premise;
  const [expiry, setExpiry] = useState(old?.expiresAt ?? '');
  const [source, setSource] = useState(old?.sourceFileId ?? 0);
  const file = files.find((value) => value.id === source);
  return <Modal width={520} title={biText('设置前提', 'Set assumption')} className="clue-reading-modal" onClose={onClose}
    footer={<button className="btn btn-primary" disabled={!!expiry && !decisionDate(expiry)} onClick={() => onSave(expiry || source ? {
      expiresAt: expiry || undefined, sourceFileId: source || undefined,
      sourceFingerprint: file ? clueFingerprint(file) : source === old?.sourceFileId ? old.sourceFingerprint : undefined,
    } : undefined)}>{biText('保存前提', 'Save assumption')}</button>}>
    <div className="clue-decision-setup">
      <label>{biText('有效至', 'Valid through')}<input className="input" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></label>
      <label>{biText('出处文件', 'Source file')}<select className="input" value={source} onChange={(e) => setSource(Number(e.target.value))}>
        <option value="0">{biText('选择画布上的文件', 'Select a file on the board')}</option>
        {!!source && !file && <option value={source}>{biText('原出处缺失', 'Original source missing')}</option>}
        {files.map((value) => <option key={value.id} value={value.id}>{value.name}</option>)}
      </select></label>
    </div>
  </Modal>;
}

export function DecisionReasoningPanel({ decision, board, today, onFocus, onScore }: {
  decision: Decision; board: DecisionBoard; today: string;
  onFocus: (ids: string[], edgeId?: string) => void; onScore: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const diagnostic = useMemo(() => {
    const ids = decisionOptions(board.items).map((item) => item.id);
    return { clash: blindClash(decision, ids), flip: flipThreshold(decision, ids), gut: gutRatio(decision, board),
      conflicts: openConflicts(board), premises: premiseAlerts(board, new Map(board.files.map((file) => [file.id, file])), today) };
  }, [decision, board, today]);
  const { clash, flip, gut, conflicts, premises } = diagnostic;
  const visible = [!!clash, !!flip && Math.abs(flip.change) <= 10, gut.gut > 0, conflicts.length > 0, premises.length > 0].filter(Boolean).length;
  const title = (id: string) => {
    const item = board.items.find((item) => item.id === id);
    return item ? optionTitle(item) : id;
  };
  return <aside className="clue-reasoning-panel" data-testid="clue-reasoning" onMouseDown={(e) => e.stopPropagation()}>
    <button className="clue-reasoning-title" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {biText('推理板', 'Decision checks')}{visible > 0 && <span>{visible}</span>}<b aria-hidden="true">{expanded ? '−' : '+'}</b>
    </button>
    {expanded && <div className="clue-reasoning-list">
      {clash && <button onClick={() => onFocus([clash.voted, ...clash.leaders])}>
        <strong>{biText('直觉与评分不一致', 'Initial vote differs from scoring')}</strong>
        <span>{title(clash.voted)} → {clash.leaders.map(title).join(' / ')}</span>
      </button>}
      {flip && <button onClick={() => onFocus([flip.leader, flip.challenger])}>
        <strong>{Math.abs(flip.change) <= 10 ? biText('结论对权重敏感', 'Ranking sensitive to weights') : biText('翻盘点', 'Ranking crossover')}</strong>
        <span>{decision.criteria.find((criterion) => criterion.id === flip.criterionId)?.name} {flip.from.toFixed(1)}% → {flip.to.toFixed(1)}%</span>
      </button>}
      <button onClick={onScore}><strong>{biText('评分依据', 'Scoring evidence')}</strong><span>{biText(`${gut.total} 个评分中 ${gut.gut} 个凭感觉`, `${gut.gut} of ${gut.total} scores are judgment calls`)}</span></button>
      {conflicts.map((edge) => <button key={edge.id} onClick={() => onFocus([edge.from, edge.to], edge.id)}>
        <strong>{biText('未处理冲突', 'Open conflict')}</strong><span>{edge.label || biText('查看两端证物', 'Review sources')}</span>
      </button>)}
      {premises.map((alert) => <button key={alert.itemId} onClick={() => onFocus([alert.itemId])}>
        <strong>{title(alert.itemId)}</strong>
        <span>{[
          alert.expired && biText('前提已过期', 'Assumption expired'),
          alert.changed && biText('出处已有变化', 'Source changed'),
          alert.missing && biText('出处缺失', 'Source missing'),
        ].filter(Boolean).join(' · ')}</span>
      </button>)}
    </div>}
  </aside>;
}
