import React, { useState } from 'react';
import { DECISION_DIMENSIONS, clueFingerprint, type ClueExtract, type ClueFact, type ClueJobState, type ClueQuote } from '../core/clue-types';
import type { BoardEdge, BoardItem } from '../core/projects';
import type { FileRow } from '../core/store';
import type { ClueConfiguration } from './api';
import { clueDocLabel, clueKindLabel, clueLocation } from './ClueCharts';
import { biText } from './i18n';
import { Modal } from './ui';

function Source({ quote, files, onOpen }: { quote: ClueQuote; files: Map<number, FileRow>; onOpen: (id: number) => void }) {
  const file = files.get(quote.fileId);
  return <div className="clue-review-column">
    <button className="link" disabled={!file} onClick={() => onOpen(quote.fileId)}>{file?.name ?? biText('出处缺失', 'Source unavailable')} ↗</button>
    <div className="muted small">{clueLocation(quote)}</div>
    <blockquote>{quote.snippet}</blockquote>
  </div>;
}

export function ClueThreadReview({ edge, files, onOpen, onClose, onSetStatus }: {
  edge: BoardEdge; files: Map<number, FileRow>; onOpen: (id: number) => void; onClose: () => void;
  onSetStatus: (status: 'confirmed' | 'rejected', reason?: string) => void;
}) {
  const [reject, setReject] = useState(false);
  const [reason, setReason] = useState('');
  const conflict = edge.meta?.relationType === '矛盾冲突';
  const pending = edge.meta?.status === 'suggested';
  return (
    <Modal width={720} title={conflict ? biText('证物冲突', 'Conflicting evidence') : biText('连线出处', 'Thread sources')} onClose={onClose}
      footer={pending && <><button className="btn" onClick={() => reject ? onSetStatus('rejected', reason.trim()) : setReject(true)}
        disabled={reject && !reason.trim()}>{biText('驳回', 'Reject')}</button>
        <button className="btn btn-primary" onClick={() => onSetStatus('confirmed')}>{biText('确认连线', 'Confirm thread')}</button></>}>
      <p className="muted">{edge.label} {pending && biText('· AI 建议，待确认', '· AI suggestion, awaiting review')}</p>
      <div className="clue-review-columns">{edge.meta?.quotes?.map((quote) => <Source key={quote.itemId} quote={quote} files={files} onOpen={onOpen} />)}</div>
      {reject && <label className="form-row">{biText('驳回原因', 'Reason for rejection')}
        <textarea className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></label>}
    </Modal>
  );
}

export function ClueDocumentReview({ extract, files, onOpen, onClose, onSplit }: {
  extract: ClueExtract; files: Map<number, FileRow>; onOpen: (id: number) => void; onClose: () => void; onSplit: (facts: ClueFact[]) => void;
}) {
  const [decision, setDecision] = useState(false);
  return <Modal width={840} className="clue-reading-modal" title={biText('要点与分析', 'Highlights and analysis')} onClose={onClose}
    footer={<><button className="btn" disabled={!files.has(extract.fileId)} onClick={() => onOpen(extract.fileId)}>{biText('打开原文件', 'Open source file')} ↗</button>
      <button className="btn btn-primary" onClick={() => onSplit(extract.clues)}>{biText('拆出便签', 'Split into notes')}</button></>}>
    <div className="clue-doc-heading">
      <h3>{files.get(extract.fileId)?.name ?? biText('证物出处', 'Evidence sources')}</h3>
      <span>{clueDocLabel(extract.docType)}{extract.date && ` · ${extract.date}`}</span>
    </div>
    <div className="tabs">
      <button className={!decision ? 'on' : ''} onClick={() => setDecision(false)}>{biText('要点与分析', 'Highlights and analysis')}</button>
      <button className={decision ? 'on' : ''} onClick={() => setDecision(true)}>{biText('决策依据', 'Decision evidence')}</button>
    </div>
    {decision ? <DecisionEvidence extract={extract} files={files} onOpen={onOpen} /> :
      <div className="clue-reading-columns">
        <section>
          <h4>{biText('原文要点', 'Highlights from source')}</h4>
          <div className="clue-reading-list">{extract.clues.map((fact, i) => <article key={i}>
            <span className="clue-reading-label">{clueKindLabel(fact.kind)}</span>
            <p>{fact.snippet}</p>
            <button className="link" disabled={!files.has(fact.fileId)} onClick={() => onOpen(fact.fileId)}>{clueLocation(fact)} ↗</button>
          </article>)}</div>
        </section>
        <section>
          <h4>{biText('AI 分析', 'AI analysis')}</h4>
          <div className="clue-reading-list">{extract.analysis.map((point, i) => <article key={i}>
            <span className="clue-reading-label">{label(ANALYSIS_LABELS[point.kind])}</span>
            <p>{point.text}</p>
            <DecisionSources quotes={point.quotes} files={files} onOpen={onOpen} />
          </article>)}
          {!extract.analysis.length && <p className="muted">{biText('这份资料暂未提取到有出处的分析。', 'No sourced analysis was extracted for this file.')}</p>}
          </div>
        </section>
      </div>}
  </Modal>;
}

const ANALYSIS_LABELS = {
  interpretation: ['解读', 'Interpretation'], risk: ['风险', 'Risk'], followup: ['待核对', 'Follow-up'],
} as const;
const label = ([zh, en]: readonly [string, string]) => biText(zh, en);

const DIMENSIONS = {
  goal: { title: ['目标与成功标准', 'Goal and success criteria'], missing: ['这次要解决什么，达成什么条件才算成功？', 'What outcome would count as success?'] },
  options: { title: ['备选方案与现状', 'Options and baseline'], missing: ['补充可选方案，以及维持现状的成本、收益和风险。', 'Add alternatives and the costs, benefits and risks of the baseline.'] },
  constraints: { title: ['底线与约束', 'Requirements and constraints'], missing: ['确认预算上限、最晚交期和必须满足的条件。', 'Confirm the budget ceiling, deadline and mandatory requirements.'] },
  tradeoffs: { title: ['成本、收益与取舍', 'Costs, benefits and trade-offs'], missing: ['补齐同口径的成本、收益和资源投入。', 'Gather comparable costs, benefits and resource requirements.'] },
  risks: { title: ['风险与证据缺口', 'Risks and evidence gaps'], missing: ['核实关键数据来源，补充可能改变判断的缺失资料。', 'Verify key sources and gather information that could change the decision.'] },
  sensitivity: { title: ['结论对条件变化的敏感度', 'Sensitivity to changing conditions'], missing: ['检查价格、时间或需求变到什么程度会改变选择。', 'Check how much price, timing or demand would need to change to alter the choice.'] },
} as const;

function DecisionSources({ quotes, files, onOpen }: {
  quotes: ClueQuote[]; files: Map<number, FileRow>; onOpen: (id: number) => void;
}) {
  if (!quotes.length) return null;
  return <details className="clue-reading-sources">
    <summary>{biText('查看原文依据', 'View supporting evidence')}</summary>
    {quotes.map((quote, i) => <Source key={i} quote={quote} files={files} onOpen={onOpen} />)}
  </details>;
}

function DecisionEvidence({ extract, comparison, files, onOpen }: {
  extract?: ClueExtract; comparison?: { name: string; extract?: ClueExtract }; files: Map<number, FileRow>; onOpen: (id: number) => void;
}) {
  const entryDetails = (entry: ClueExtract['decision'][number] | undefined, key: (typeof DECISION_DIMENSIONS)[number]) => {
    const state = entry?.basis === 'stated' ? biText('原文明示', 'Stated in source')
      : entry?.basis === 'inferred' ? biText('AI 推断', 'AI inference') : biText('待补证据', 'Evidence needed');
    return <div className="clue-decision-entry">
      <span className="clue-reading-label">{state}</span>
      <p>{entry?.text ?? label(DIMENSIONS[key].missing)}</p>
      {entry && <DecisionSources quotes={entry.quotes} files={files} onOpen={onOpen} />}
    </div>;
  };
  return <div className={`clue-decision-grid${comparison ? ' is-comparison' : ''}`}>
    {comparison && <div className="clue-decision-pair clue-decision-pair-head">
      <span>{files.get(extract?.fileId ?? 0)?.name ?? biText('主文件', 'Primary file')}</span>
      <span>{comparison.name}</span>
    </div>}
    {DECISION_DIMENSIONS.map((key) => <article key={key}>
      <h4>{label(DIMENSIONS[key].title)}</h4>
      <div className={comparison ? 'clue-decision-pair' : ''}>
        {entryDetails(extract?.decision.find((d) => d.dimension === key), key)}
        {comparison && entryDetails(comparison.extract?.decision.find((d) => d.dimension === key), key)}
      </div>
    </article>)}
  </div>;
}

export function ClueDecision({ items, files, question, canAnalyze, onApply, onOpen, onClose, conflicts }: {
  items: BoardItem[]; files: Map<number, FileRow>; question: string; canAnalyze: boolean; conflicts: number;
  onApply: (question: string, analyze: boolean) => void; onOpen: (id: number) => void; onClose: () => void;
}) {
  const [draft, setDraft] = useState(question);
  const [selected, setSelected] = useState('');
  const [compareId, setCompareId] = useState('');
  const documents = items.filter((item) => {
    const file = files.get(item.fileId ?? 0);
    return file && item.meta?.clueExtract?.fingerprint === clueFingerprint(file);
  });
  const active = documents.find((item) => item.id === selected) ?? documents[0];
  const extract = active?.meta?.clueExtract?.decisionQuestion === question ? active?.meta?.clueExtract : undefined;
  const other = documents.find((item) => item.id === compareId && item.id !== active?.id);
  const comparison = other ? { name: files.get(other.fileId!)?.name ?? other.fileName,
    extract: other.meta?.clueExtract?.decisionQuestion === question ? other.meta.clueExtract : undefined } : undefined;
  return <Modal width={880} className="clue-reading-modal" title={biText('决策依据', 'Decision evidence')} onClose={onClose}
    footer={<><button className="btn" disabled={draft.trim() === question} onClick={() => onApply(draft.trim(), false)}>
      {biText('保存问题', 'Save question')}</button>
      <button className="btn btn-primary" disabled={!canAnalyze || !items.some((item) => item.type === 'file')} onClick={() => onApply(draft.trim(), true)}>
        {biText('按此问题分析', 'Analyze this question')}</button></>}>
    <label className="clue-decision-question">{biText('你要做什么决定？', 'What are you deciding?')}
      <textarea className="input" rows={2} maxLength={600} value={draft} onChange={(e) => setDraft(e.currentTarget.value)}
        placeholder={biText('例如：能否在预算和交期以内选定一家供应商？', 'For example: Which supplier meets the budget and deadline?')} />
    </label>
    <div className="clue-decision-toolbar">
      <label>{biText('证据文件', 'Evidence file')}
        <select className="input input-sm" value={active?.id ?? ''} disabled={!documents.length} onChange={(e) => {
          setSelected(e.currentTarget.value);
          if (e.currentTarget.value === compareId) setCompareId('');
        }}>
          {!documents.length && <option value="">{biText('等待识别文件', 'Waiting for analysis')}</option>}
          {documents.map((item) => <option key={item.id} value={item.id}>{files.get(item.fileId!)?.name}</option>)}
        </select>
      </label>
      {documents.length > 1 && <label>{biText('对照文件', 'Comparison file')}
        <select className="input input-sm" value={compareId} onChange={(e) => setCompareId(e.currentTarget.value)}>
          <option value="">{biText('可选', 'Optional')}</option>
          {documents.filter((item) => item.id !== active?.id).map((item) => <option key={item.id} value={item.id}>{files.get(item.fileId!)?.name}</option>)}
        </select>
      </label>}
      {!!conflicts && <span>{biText(`${conflicts} 条矛盾待核对`, `${conflicts} conflicts to review`)}</span>}
    </div>
    <DecisionEvidence extract={extract} comparison={comparison} files={files} onOpen={onOpen} />
  </Modal>;
}

const ERRORS: Record<string, [string, string]> = {
  'no-text': ['没有可识别文字', 'No extractable text'], 'no-citations': ['没有可核对的出处', 'No verifiable source'],
  'unsupported': ['暂不支持此格式', 'Unsupported format'], 'missing': ['原文件当前不可访问', 'Source file unavailable'],
  'ocr-timeout': ['文字识别超时', 'Text recognition timed out'], 'analysis-failed': ['识别失败', 'Analysis failed'],
  'link-failed': ['关联判断失败', 'Link analysis failed'],
};

export function ClueOptions({ config, job, pending, onClose, onSave, onRetry, onOpenThread, onConfirmAll }: {
  config: ClueConfiguration; job: ClueJobState; pending: BoardEdge[]; onClose: () => void;
  onSave: (patch: Partial<ClueConfiguration['settings']>) => void; onRetry: () => void;
  onOpenThread: (id: string) => void; onConfirmAll: () => void;
}) {
  return <Modal width={580} title={biText('AI 整理与连线', 'AI organization and threads')} onClose={onClose}>
    {!config.ready && <p className="muted">{biText('请在「设置 → AI 模型」配置并开启。', 'Open Settings → AI Model to configure and enable AI.')}</p>}
    {config.ready && !config.local && <label className="form-row checkbox">
      <input type="checkbox" checked={config.settings.cloudHost === config.host} onChange={(e) => onSave({ cloudHost: e.target.checked ? config.host : '' })} />
      {biText(`允许把本项目的资料正文节选发送到 ${config.host}`, `Allow sending excerpts from this project to ${config.host}`)}
    </label>}
    <label className="form-row checkbox"><input type="checkbox" checked={config.settings.autoConfirm}
      onChange={(e) => onSave({ autoConfirm: e.target.checked })} />{biText('高置信度普通关联自动确认（≥ 85%）', 'Auto-confirm ordinary links at ≥ 85% confidence')}</label>
    <label className="form-row checkbox"><input type="checkbox" checked={config.settings.autoNew}
      onChange={(e) => onSave({ autoNew: e.target.checked })} />{biText('自动处理关联文件夹中的新增文件', 'Analyze new files in associated folders')}</label>
    <label className="form-row checkbox"><input type="checkbox" checked={config.settings.autoNotes}
      onChange={(e) => onSave({ autoNotes: e.target.checked })} />{biText('AI 识别后自动生成同主题便签', 'Create notes for shared topics after AI analysis')}</label>
    <label className="form-row checkbox"><input type="checkbox" checked={config.settings.groups}
      onChange={(e) => onSave({ groups: e.target.checked })} />{biText('显示 AI 便签的虚线分组', 'Show dashed groups for AI notes')}</label>
    {!!job.failures.length && <div className="clue-review-list">
      {job.failures.map((f) => <div key={`${f.itemId}-${f.reason}`}>{f.name} · {biText(...(ERRORS[f.reason] ?? ERRORS['analysis-failed']))}</div>)}
      <button className="btn" onClick={onRetry} disabled={!config.available}>{biText('重试失败项', 'Retry failed files')}</button>
    </div>}
    {!!pending.length && <div className="clue-review-list">
      <div className="row gap"><strong>{biText(`${pending.length} 根线待核对`, `${pending.length} threads to review`)}</strong>
        {pending.some((e) => e.meta?.relationType !== '矛盾冲突') && <button className="btn btn-xs" onClick={onConfirmAll}>{biText('确认全部普通关联', 'Confirm ordinary links')}</button>}</div>
      {pending.map((e) => <button key={e.id} className="btn" onClick={() => onOpenThread(e.id)}>
        <span>{e.label}</span><span>{e.meta?.relationType === '矛盾冲突' ? biText('冲突', 'Conflict') : biText('关联', 'Relation')}</span>
      </button>)}
    </div>}
  </Modal>;
}
