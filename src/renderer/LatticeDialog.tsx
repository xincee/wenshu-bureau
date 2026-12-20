import {SnapshotSearch} from './SnapshotSearch';
import { EvidenceMark, ModeMap } from './BureauArt';
import {DecisionFocus} from './DecisionFocus';
import {scopeWarnings,materialScope,fileCountLabel,fileGroups} from '../core/material-scope';
import {reviewSourceKey} from '../core/pin-comparison';
import {sourceLocation} from '../core/source-position';
import {TemplatePicker,EvidencePanel} from './DocumentTools';
import {FindingReviewPanel,type ReviewProps} from './FindingReviewPanel';
import {BudgetLedger} from './BudgetLedger';
import {conflictCoverage} from '../core/conflict-evidence';
import {checkRisks,type RiskCheck} from '../core/risk-facts';
import {budgetConflicts} from '../core/budget-conflicts';
import {ConflictReview} from './ConflictReview';
import {scheduleConflicts} from '../core/schedule-conflicts';
import { ImpactList } from './ImpactList';
import type { MetricLocation } from '../core/analysis-metrics';
import { AnalysisMap } from './AnalysisMap';
import { indexPassages } from '../core/lattice-passages';
import { pendingSynthesis, replaceFinding, reviewedSummary } from '../core/lattice-coverage';
import { matchLenses, selectLenses } from '../core/lattice-match';
import { EvidenceGrid,SourceRoles } from './EvidenceGrid';
import { QuoteContext } from './QuoteContext';
import { citationStart, evidenceGrid, reviewFinding, citationOverview, timelineGroups, datedSources } from '../core/lattice-evidence';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { Modal, confirmDialog } from './ui';
import { readSnapshot, usableMaterial, chooseLenses, type FileChoice, type CheckTask, type SynthesisIssue, type Synthesis, type Finding, type Preview, type Report, type Run } from '../core/lattice';

import { localFileLabels, previewScope } from './fileChanges';

// S1, S2… can be reassigned when a question changes.
function materialKey(m: Preview['materials'][number]) {
  return m.card ? 'card:' + m.card : m.entry ? 'entry:' + m.entry : JSON.stringify([m.layer, m.text]);
}

export function LatticeDialog({
  projectId,
  comparison,
  fileForCard,
  reviewKey,
  batchMode,
  preserveLayout: initiallyManual,
  history,
  ids,
  onClose,
  onLocate,
  onApply,
  tasks,
  onCreateTasks,
  findingReview,
}: {
  projectId: number;
  comparison?:{question:string;options:string[]};
  fileForCard?: Parameters<typeof localFileLabels>[1];
  reviewKey?:string;
  batchMode?: 'ordinary' | 'grid';
  preserveLayout?: boolean;
  history?: { previous?:import('../core/projects').BoardItemMeta; impacts?:ReturnType<typeof import('../core/lattice-impact').sourceImpacts>; report: Report; citation?: import('../core/lattice-evidence').FindingQuote; fromList?: boolean; metric?: string; date?: string; ref?: string; stale: boolean; warnings?: string[] };
  ids: string[];
  onClose: () => void;
  onLocate: (id: string) => void;
  onApply: (r: Report, automatic: boolean, risks:RiskCheck[]) => void;
  tasks?: CheckTask[];
  findingReview?:ReviewProps;
  onCreateTasks?: (ids: string[],keepOpen?:boolean) => void;
}) {
  const createdCount = tasks?.filter((t) => t.status !== '待创建').length ?? 0;
  const [chosen, setChosen] = useState<string[]>([]);
  useEffect(()=>{
    setChosen(old=>old.some(id=>!tasks?.some(t=>t.id===id && t.status==='待创建'))?
      old.filter(id=>tasks?.some(t=>t.id===id && t.status==='待创建')):old);
  },[tasks]);
  const [preserveLayout, setPreserveLayout] = useState(!!initiallyManual);
  const [preview, setPreview] = useState<Preview>();
  const [selected, setSelected] = useState<string[]>([]);
  const visibleFiles = useRef(new Set<number>());
  visibleFiles.current = new Set((preview?.materials.flatMap(m=>m.card ? [m.card] : []) ?? ids)
    .map(card=>fileForCard?.(card)?.fileId).filter((id):id is number=>typeof id === 'number'));
  const [updates,setUpdates] = useState(new Map<number,symbol>());
  const [updatedCards,setUpdatedCards] = useState(new Map<string,string>());
  const localLabels = localFileLabels(preview?.materials ?? [],fileForCard);
  useEffect(() => {
    if (history) return;
    return window.suku.on(event => {
      if (event.type === 'file-text-updated' && visibleFiles.current.has(event.fileId)) {
        const version = Symbol();
        setUpdates(prev => new Map(prev).set(event.fileId,version));
      }
    });
  },[history]);
  const affected = (m:Preview['materials'][number]) =>
    !!m.card && !!m.fileScope && updates.has(fileForCard?.(m.card)?.fileId ?? -1);
  const pendingFiles = preview?.materials.filter(affected) ?? [];
  const excluded = useRef(new Set<string>());
  const updateButton = useRef<HTMLButtonElement>(null);
  const grantBox = useRef<HTMLInputElement>(null);
  const [indexed, setIndexed] = useState(false);
  const [choices, setChoices] = useState(new Map<string, boolean>());
  const [question, setQuestion] = useState(comparison?.question||'');
  const [query, setQuery] = useState('');
  const [grant, setGrant] = useState(false);
  const currentRun = useRef('');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (currentRun.current) void api.aiCancel(currentRun.current).catch(() => {});
    };
  }, []);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | undefined>(history?.report);
  const [draftSummary,setDraftSummary] = useState<Synthesis>();
  const [summaryIssue,setSummaryIssue] = useState<SynthesisIssue>();
  const [summaryError,setSummaryError] = useState('');
  const retryInput = useRef<{input:Run; scope:string} | undefined>(undefined);
  const [retry, setRetry] = useState<{row:Finding; trigger:HTMLButtonElement; candidate?:Finding; failure?:string}>();
  const [error, setError] = useState('');
  const [ordinary, setOrdinary] = useState((history?.report.mode ?? batchMode) === 'ordinary');
  const [library, setLibrary] = useState(false);
  const handle = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const fileChoices = (preview?.materials ?? []).flatMap(m =>
    m.card && m.focusAt ? [{ card: m.card, position: m.focusAt, compareAt: m.compareAt }] : []);
  const refresh = async (q: string, choices?: FileChoice[], chunks=preview?.chunks) => {
    const next = await api.latticePreview(projectId, { ids, question: q, fileChoices: choices, chunks });
    const updated = new Map<string,string>();
    for (const m of next.materials) {
      if (!m.card || !m.fileScope) continue;
      const previous = preview?.materials.find(old => old.card === m.card);
      if (affected(m) || (previous && !usableMaterial(previous) && usableMaterial(m))) {
        const before = previous && previewScope(previous);
        const after = previewScope(m);
        updated.set(m.card,before && before !== after ? before + ' → ' + after : '更新后 · ' + after);
        if (!next.local) excluded.current.add(materialKey(m));
      }
    }
    setUpdatedCards(updated);
    // A completion delivered during this read still needs a fresh preview.
    setUpdates(current => new Map([...current].filter(([id,version]) => updates.get(id) !== version)));
    setPreview(next);
    setQuery(q.trim());
    setGrant(false);
    setChoices((prior) => new Map([...prior].filter(([, enabled]) => !enabled)));
    setSelected(next.materials.filter((m) => (!reviewKey || m.layer==='问题' ||
      (m.layer==='选中' && reviewSourceKey(m)===reviewKey && !m.sensitive)) && (!batchMode || m.layer === '选中' || m.layer === '问题') &&
      (!comparison || m.layer==='选中' || m.layer==='问题') &&
      usableMaterial(m) && (next.local&&!comparison || !m.sensitive) && !excluded.current.has(materialKey(m))).map((m) => m.id));
    setSourceReturn(undefined);
    setIssueReturn(undefined);
    setDraftSummary(undefined);
    setSummaryIssue(undefined);
    setSummaryError('');
    retryInput.current = undefined;
    setRetry(undefined);
    setReport(undefined);
  };
  useEffect(() => {
    if (!history) void handle(() => refresh(comparison?.question||''));
  }, []);
  const previousReport=useMemo(()=>readSnapshot(history?.previous?.latticeSnapshot??''),[history?.previous?.latticeSnapshot]);
  const p = preview;
  const review = useMemo(() => report && reviewedSummary(report.models, report.rows, report.summary, report.disagreement, report.consistencyWarnings, report.mode, report.sources), [report]);
  const sources = useMemo(() => p?.materials.filter((m) => selected.includes(m.id)&&
    (!comparison||m.layer==='问题'||m.layer==='选中'&&m.card&&ids.includes(m.card))) ?? [], [p, selected,comparison,ids]);
  const limits=useMemo(()=>scopeWarnings(report?.sources??sources),[report,sources]);
  const skipped=p?.materials.filter(m=>!usableMaterial(m)).length??0;
  const fileCounts=fileCountLabel(sources);
  const repeatedFiles=useMemo(()=>fileGroups(report?.sources??sources).filter(g=>g.length>1),[report,sources]);
  const grid=useMemo(()=>report && evidenceGrid(report.rows,report.sources),[report]);
  const usage=useMemo(()=>new Map(grid?.materials.map(m=>[m.id,m.role==='未引用'?'参与分析，未引用':
    m.role==='仅支持'?'支持引文':m.role==='仅反向'?'反向引文':m.role==='需复核'?'引文需复核':m.role])),[grid]);
  const citationLine=useMemo(()=>report && citationOverview(report.rows,report.sources),[report]);
  const primaryCount = sources.filter(s => s.layer === '选中').length;
  const extraCount = sources.filter(s => s.layer === '关联' || s.layer === '知识库').length;
  const passages = useMemo(() => indexPassages(sources), [sources]);
  const matches = useMemo(() => ordinary ? [] : matchLenses(p?.models ?? [], sources), [ordinary, p, sources]);
  const materialSize = sources.map((s) => s.text).join('\n').length;
  const selection = selectLenses(p?.models ?? [], matches, !!p?.local, (p?.budget ?? 0) - materialSize, choices);
  const custom = ordinary ? [] : selection.ids;
  const size = ordinary ? materialSize : (p?.budget ?? 0) - selection.remaining;
  const choose = (id: string, value: boolean) => setChoices((prev) => new Map(prev).set(id, value));
  const models = chooseLenses(sources.map((s) => s.text).join(' '));
  const dates = datedSources(report?.sources ?? sources);
  const findingEls = useRef(new Map<number, HTMLTableRowElement>());
  const sourceEls = useRef(new Map<string, HTMLElement>());
  const [sourceReturn, setSourceReturn] = useState<{ id: string; trigger: HTMLButtonElement; location?: MetricLocation }>();
  const [issueReturn, setIssueReturn] = useState<{ index: number; trigger: HTMLButtonElement }>();
  const updatedSummary = useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (updatedCards.size) updatedSummary.current?.focus();
  },[updatedCards]);
  const title = useRef<HTMLHeadingElement>(null);
  React.useLayoutEffect(() => {
    if (!report) return;
    const body = title.current?.closest('.modal-body');
    if (body) body.scrollTop = 0;
    const review = history?.stale && !history.ref && body?.querySelector<HTMLElement>('.lg-impact > summary');
    (review || title.current)?.focus({ preventScroll: true });
    if (history?.date && body) {
      const target = Array.from(body.querySelectorAll<HTMLButtonElement>('[data-date-key]'))
        .find(el => el.dataset.dateKey === history.date);
      const details = target?.closest('details');
      if (target && details) {
        details.open = true;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'center' });
      }
    }
    if (history?.metric && body) {
      const bar = Array.from(body.querySelectorAll<HTMLButtonElement>('[data-metric]'))
        .find(el => el.dataset.metric === history.metric);
      if (bar) {
        bar.focus({ preventScroll: true });
        bar.scrollIntoView({ block: 'center' });
      }
    }
    if (history?.ref) {
      const source = sourceEls.current.get(history.ref);
      if (source instanceof HTMLDetailsElement) {
        source.open = true;
        const anchor = source.querySelector<HTMLElement>('.lg-metric-hit, [data-quote-warning]') ?? source.querySelector('summary');
        anchor?.focus({ preventScroll: true });
        anchor?.scrollIntoView({ block: 'center' });
      }
    }
  }, [report]);
  const restore = (trigger: HTMLButtonElement) => {
    const target = trigger.isConnected && trigger.getClientRects().length ? trigger : title.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'center', inline: 'nearest' });
  };
  const metricMark = useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    if (!sourceReturn?.location || !metricMark.current) return;
    metricMark.current.focus({ preventScroll: true });
    metricMark.current.scrollIntoView({ block: 'center', inline: 'nearest' });
  }, [sourceReturn]);
  const jump = (id: string, trigger?: HTMLButtonElement, location?: MetricLocation) => {
    const details = sourceEls.current.get(id);
    if (!details) return;
    if (details instanceof HTMLDetailsElement) {
      details.open = true;
      if (trigger) {
        const source = report?.sources.find(s => s.id === id);
        const valid = location && location.text && location.start >= 0 &&
          source?.text.startsWith(location.text, location.start);
        setSourceReturn({ id, trigger, location: valid ? location : undefined });
      }
    }
    (details.querySelector<HTMLElement>('summary, input:not(:disabled)') ?? details).focus({ preventScroll: true });
    details.scrollIntoView({ block: 'center' });
  };
  const jumpQuote = (ref: string, quote: string, trigger: HTMLButtonElement, offset?:number) => {
    const source = report?.sources.find(s => s.id === ref);
    const start = source && citationStart(source.text,{quote,start:offset});
    jump(ref, trigger, start!==undefined ? { start, text: quote } : undefined);
  };
  const conflicts=useMemo(()=>history?.stale ? [] : scheduleConflicts(report?.sources ?? sources),
    [history?.stale,report,sources]);
  const budgets=useMemo(()=>budgetConflicts(report?.sources ?? sources,history?.stale),
    [history?.stale,report,sources]);
  const checkedGroups=useMemo(()=>report && !history?.stale ? conflictCoverage(report) : [],[report,history?.stale]);
  const gaps=checkedGroups.filter(g=>g.missing.length);
  const scopeLabel=history?'分析时的文件快照':report?'本次分析的文件':'当前勾选的文件';
  const discrepancies=(budgets.length>0 || conflicts.length>0) &&
    <ConflictReview projectId={projectId} conflicts={conflicts} budgets={budgets} jump={jump} label={scopeLabel}
      key={JSON.stringify([projectId,
        conflicts.map(c=>[c.key,c.evidence.map(e=>[e.file,e.revision,e.card,e.day])]),
        budgets.map(c=>[c.key,c.evidence.map(e=>[e.ref,e.card,e.amount,e.unit])])])}/>;
  const timeline = dates.length > 0 && (
    <details className="lg-dates">
      <summary>项目时间轴 · {dates.length} 条日期记录</summary>
      <p>标签来自原文关键词，需结合上下文核对。间隔按日历日计算，不代表延期。</p>
      {timelineGroups(dates).map(({ known, days }) => (
        <section key={String(known)}>
          <h4>{known ? '完整日期' : '年份未明 · 仅按月日排序，不计算间隔'}</h4>
          <ol>
            {days.map(({ label, gap, events }) => (
              <li key={label}>
                <strong>{label}</strong>
                {gap !== null && <small>距上一日期 {gap} 天</small>}
                {events.map((event, i) => (
                  <div className="lg-event" key={i}>
                    <span data-kind={event.kind}>{event.kind}</span>
                    <button type="button" className="lg-link" aria-label={'时间轴来源 ' + event.ref}
                      data-date-key={event.ref + ':' + event.start}
                      onClick={e => jump(event.ref, e.currentTarget, { start: event.start, text: event.date })}>{event.ref}</button>
                    <span>{event.context}</span>
                  </div>
                ))}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </details>
  );
  const changed = query !== question.trim();
  const updatePreview = () => {
    // Offsets belong to the old text. Keep comparisons only for unaffected files.
    const retained = !changed && pendingFiles.length
      ? fileChoices.filter(choice => !pendingFiles.some(m => m.card === choice.card))
      : undefined;
    void handle(() => refresh(question, retained));
  };
  const needed = !sources.some(s => s.layer === '选中') ? '选中' :
    query && !sources.some(s => s.layer === '问题') ? '问题' : undefined;
  const missing = p?.materials.find(m => m.layer === needed && usableMaterial(m));
  const skippedOption=comparison?.options.find(id=>!sources.some(m=>m.layer==='选中'&&m.card===id));
  const skippedSource=skippedOption&&p?.materials.find(m=>m.card===skippedOption);
  const blocker = !p ? undefined :
    reviewKey && !p.materials.some(m=>m.layer==='选中' && m.card===ids[0] && reviewSourceKey(m)===reviewKey)
      ? { label:'原资料已变化或不可用，请返回核查总览' } :
    pendingFiles.length ? { label:'正文状态有变化，更新资料', go:updatePreview } :
    p.chunks && !p.reading ? {label:'重新核对分块范围',go:updatePreview} :
    !p.ready ? { label: '请在设置中配置 AI' } :
    changed ? { label: '问题已修改，前往更新', go: () => updateButton.current?.focus() } :
    skippedOption ? {label:skippedSource&&usableMaterial(skippedSource)?'请逐个确认要比较的方案':'方案正文暂不可用，请核对后再试',
      go:skippedSource?()=>jump(skippedSource.id):undefined} :
    needed === '选中' && !missing ? { label: '没有可用正文，请检查文件后更新资料', go: () => updateButton.current?.focus() } :
    needed ? { label: needed === '选中' ? '至少勾选一张所选卡片' : '请勾选问题片段',
      go: missing ? () => jump(missing.id) : undefined } :
    !p.chunks && size > p.budget ? { label: '超出 ' + (size - p.budget) + ' 字，请减少资料或模型' } :
    !p.local && !p.authorized && !grant ? { label: '前往确认发送授权', go: () => grantBox.current?.focus() } : undefined;
  const eligible = !!p && !busy && !blocker;
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const run = (extract = false, renew?: string) =>
    handle(async () => {
      if (!p || !eligible) return;
      if (renew) {
        const target = p.models.find((m) => m.id === renew);
        if (!target || !(await confirmDialog('重新提炼模型',
          '将把模型名称“' + target.name + '”和本次勾选的资料发送到 ' + p.host +
          '。不附加旧方法和历史引文。新草稿须审核后才会启用。'))) return;
      }
      const input: Run = {
        chunks:p.chunks,
        mode: ordinary ? 'ordinary' : 'grid',
        ids,
        question: query,
        fileChoices,
        hash: p.hash,
        include: selected,
        indexed: indexed && !!passages && !extract,
        modelIds: extract ? [] : custom,
        confirmed: [...sources.filter((s) => s.sensitive).map((s) => s.id), ...(renew ? [renew] : custom)],
        renew,
        grant,
        extract,
      };
      currentRun.current = 'grid-' + crypto.randomUUID();
      const result = await api.latticeRun(projectId, input, currentRun.current).catch(async error => {
        if (p.chunks && mounted.current) {
          // Read progress only. Never reselect materials or carry consent to a changed scope.
          const latest = await api.latticePreview(projectId, {ids,question:query,chunks:true}).catch(()=>undefined);
          if (mounted.current) setPreview(prev=>prev===p ? {
            ...prev, reading:latest?.hash===p.hash ? latest.reading : undefined
          } : prev);
        }
        throw error;
      }).finally(() => {
        currentRun.current = '';
      });
      if (!mounted.current) return;
      if (result.draft) {
        await refresh(query);
        setLibrary(true);
      }
      if (result.report) {
        const context = result.retryContext;
        retryInput.current = context && {input:{...input,hash:context.hash,grant:false},scope:context.scope};
        setReport(result.report);
      }
    });
  const closeRetry = () => {
    if (busy && currentRun.current) {
      void api.aiCancel(currentRun.current).catch(() => {});
      currentRun.current = '';
      setBusy(false);
    }
    setRetry(undefined);
    retry?.trigger.focus({preventScroll:true});
  };
  const retryFinding = async () => {
    const original = retryInput.current;
    if (!original || !retry || !report || busy) return;
    const runId = 'grid-' + crypto.randomUUID();
    currentRun.current = runId;
    setBusy(true);
    let candidate: Finding | undefined;
    try {
      const result = await api.latticeRun(projectId, {...original.input,
        retry:{model:retry.row.model,scope:original.scope,
          concern:summaryIssue?.indices.includes(report.rows.indexOf(retry.row)) ? summaryIssue.kind : undefined}},currentRun.current);
      if (!mounted.current || runId !== currentRun.current) return;
      candidate = result.finding;
      if (!candidate) throw Error('没有收到补充判断，保留原结果');
      replaceFinding(report,candidate);
      setRetry({...retry,candidate});
    } catch (err) {
      if (mounted.current && currentRun.current === runId) setRetry({...retry,candidate,failure:err instanceof Error ? err.message : String(err)});
    } finally {
      if (mounted.current && currentRun.current === runId) {
        currentRun.current = '';
        setBusy(false);
      }
    }
  };
  const synthesize = () => handle(async () => {
    const original = retryInput.current;
    if (!original || !report || busy || !review?.coverage.complete) return;
    setIssueReturn(undefined);
    setSummaryIssue(undefined);
    setSummaryError('');
    currentRun.current = 'grid-' + crypto.randomUUID();
    try {
      const result = await api.latticeRun(projectId,{...original.input,
        synthesis:{scope:original.scope,rows:report.rows}},currentRun.current);
      if (result.synthesisIssue) {
        if (mounted.current) setSummaryIssue(result.synthesisIssue);
        return;
      }
      if (!result.synthesis) throw Error('没有收到综合判断，原结果已保留');
      if (mounted.current) setDraftSummary(result.synthesis);
    } catch (err) {
      if (mounted.current) setSummaryError(err instanceof Error ? err.message : String(err));
    } finally {
      currentRun.current = '';
    }
  });
  const apply = () =>
    handle(async () => {
      if (!report || !p) return;
      const risks=await checkRisks(report,(kind,scope)=>kind==='budget' ?
        api.projectBudgetLimit(projectId,scope) : api.projectDeadlineLimit(projectId,scope));
      const current = await api.latticePreview(projectId, { ids, question: query, fileChoices, chunks:p.chunks });
      if (
        (retryInput.current && current.hash !== retryInput.current.input.hash) ||
        current.sourceHash !== p.sourceHash ||
        JSON.stringify(current.materials) !== JSON.stringify(p.materials) ||
        current.host !== p.host ||
        current.model !== p.model ||
        JSON.stringify(current.models) !== JSON.stringify(p.models)
      )
        throw Error('来源或模型已改变，请重新分析');
      if (mounted.current) onApply(report, !preserveLayout,risks);
    });
  return (
    <Modal
      width={930}
      className="lattice"
      title={history ? (ordinary ? '普通分析 · 历史记录' : '思维格栅 · 历史矩阵') : comparison?'审视备选方案':'看板资料分析'}
      onClose={onClose}
      footer={
        history ? (
          <button className="btn" onClick={onClose}>
            关闭
          </button>
        ) : (
          <>
            {!report && !busy && blocker && <div role="status" className="lg-next">
              {blocker.go ? <button className="lg-link" onClick={blocker.go}>{blocker.label} →</button> : blocker.label}
            </div>}
            <button className="btn" onClick={onClose}>
              {busy ? '关闭窗口' : comparison?'返回方案对比': reviewKey ? '返回核查总览' : report ? '关闭报告' : '取消'}
            </button>
            {report ? (
              <>
                <label className="lg-layout">
                  <input type="checkbox" data-testid="lattice-layout-choice" checked={!preserveLayout}
                    disabled={busy} onChange={(e) => setPreserveLayout(!e.target.checked)} />
                  自动排列整张看板并记住本项目设置
                </label>
                <button className="btn" disabled={busy} onClick={updatePreview}>
                  返回选择资料
                </button>
                <button className="btn btn-primary" disabled={busy || !!draftSummary} data-testid="lattice-apply" onClick={apply}>
                  {comparison?'生成分析卡并返回对比':preserveLayout ? '生成分析卡并保留原布局' : '确认生成分析卡并自动布局'}
                </button>
              </>
            ) : (
              <>
                {!ordinary && <button className="btn" disabled={!eligible} onClick={() => run(true)}>
                  提炼模型草稿
                </button>}
                <button
                  className="btn btn-primary"
                  disabled={!eligible}
                  data-testid="lattice-run"
                  onClick={() => run()}
                >
                  {busy ? '处理中…' : ordinary ? '开始普通分析' : '开始交叉分析'}
                </button>
              </>
            )}
          </>
        )
      }
    >
      {error && (
        <div className="lg-warning" role="alert">
          {error}
        </div>
      )}
      {busy && <p className="ws-busy" role="status">正在处理。关闭窗口将停止等待，已发送的资料无法撤回。</p>}
      {pendingFiles.length > 0 && <div className="lg-warning" role="status" data-testid="text-changes">
        <b>正文状态已变化</b>
        {pendingFiles.map(m => <div key={m.id} className="lg-file-change">
          <div>{localLabels.get(m.card!) || '文件卡'} · {m.id}<div>原预览 · {previewScope(m)}</div></div>
        </div>)}
        {report ? '当前报告仍使用分析时的资料。返回选择资料可查看更新，当前报告将关闭。' :
          '请更新资料后核对片段。' + (p?.local ? '' : '变动文件需重新勾选。')}
        {pendingFiles.some(m => m.focusAt) && '更新时将重新定位变动文件的片段。'}
      </div>}
      {report ? (
        <section className="lg-report" data-testid="lattice-report">
          {history && (
            <p className="lg-warning">
              {history.stale ? '来源资料需复核。' : '历史快照 · 请以最新原件为准。'} 本次查看不会调用模型。
              {history.warnings?.map((message, i) => <span key={i}><br />{message}</span>)}
            </p>
          )}
          {history?.stale && history.impacts && <ImpactList reportKey={report.key} expanded={!history.ref} key={projectId} items={history.impacts} projectId={projectId} jump={jump} />}
          <div className="lg-summary">
            <h3 ref={title} tabIndex={-1}>{report.question}</h3>
            {history?.previous && <details className="lg-focus" open>
              <summary>修订建议 · 对照上次采纳的判断</summary>
              <p>通过逐条审核确认新版。原报告和当时的人工记录保留在看板中。</p>
              {history.previous.findingReviews?.entries.filter(e=>e.action!=='驳回').map(e=>
                <p key={e.index}>{e.action==='修改'?e.text:previousReport?.rows[e.index]?.judgment}</p>)}
            </details>}
            {findingReview?.entries.some(e=>e.action!=='采纳') && <p className="lg-warning">已有人工作出修改或驳回。以下摘要保留分析时的判断，查看「逐条审核」了解修订。</p>}
            {review && (
              <section data-testid="analysis-coverage"  className="lg-verdict" data-review={!review.accepted}>
                <h4>{review.accepted ? (ordinary ? '内容摘要' : '综合推断') : '待复核'}</h4>
                {!!(limits.missing.length+limits.partial.length) && <div className="lg-scope-note" data-testid="report-scope">
                  <b>资料范围需复核</b>
                  {([{materials:limits.missing,label:'无可用正文'},{materials:limits.partial,label:'仅覆盖部分资料'}]).map(({materials,label})=>{
                    return materials.length>0 && <div key={label}>{label} · {materials.length} 个编号
                      {materials.map(m=><button type="button" key={m.id} className="lg-link" onClick={e=>jump(m.id,e.currentTarget)}
                        aria-label={'核对资料范围 '+m.id+' '+materialScope(m).label}>{m.id}</button>)}
                    </div>;
                  })}
                </div>}
                <p className="lg-lead">{review.summary}</p>
                <DecisionFocus report={report} entries={findingReview?.entries} tasks={tasks} jump={jumpQuote} locate={jump}
                  stale={history?.stale} affected={history?.impacts?.flatMap(i=>i.rows.map(r=>r.index))}/>
                {review.accepted
                  ? <div className="lg-dissent"><strong>{ordinary ? '待确认' : '分歧与盲区'}</strong><p>{review.disagreement}</p></div>
                  : <ul>{review.issues.map(({ note, indices }, index) => {
                    const withdrawal = review.withdrawals.find(w => w.note === note);
                    return (
                    <li key={index}>
                      {note}
                      <div className="lg-review-links">
                        {withdrawal?.spans.map((span, i) => (
                          <button type="button" key={'withdrawal-' + i} className="lg-link"
                            onClick={e => jump(withdrawal.ref, e.currentTarget, span)}>
                            {i ? '查看撤回记录' : '查看报价记录'}
                          </button>
                        ))}
                        {!ordinary && indices.map((i) => {
                          const row = report.rows[i];
                          const name = report.models.find((model) => model.id === row.model)?.name;
                          return <button type="button" key={i} className="lg-link" onClick={e => {
                            setIssueReturn({ index: i, trigger: e.currentTarget });
                            const target = findingEls.current.get(i);
                            target?.focus({ preventScroll: true });
                            target?.scrollIntoView({ block: 'center', inline: 'nearest' });
                          }}>
                            查看{name} · {row.citations.length ? '支持 ' + row.citations.length : '缺支持引文'}
                            {' · 反向 '}{row.counterCitations?.length ?? 0}
                          </button>;
                        })}
                      </div>
                    </li>
                  ); })}</ul>}
                {!history && retryInput.current && review.warnings.includes(pendingSynthesis) &&
                  (review.coverage.complete && review.warnings.length === 1 ?
                    <div className="lg-synthesis">
                      {draftSummary ? <div role="status">
                        <h4>综合草稿</h4><p>{draftSummary.summary}</p>
                        <strong>待核查</strong><p>{draftSummary.disagreement}</p>
                        <button type="button" className="btn btn-primary" onClick={() => {
                          setReport({...report,...draftSummary,resynthesized:true,consistencyWarnings:[]});
                          setDraftSummary(undefined);
                        }}>采用综合判断</button>{' '}
                        <button type="button" className="btn" onClick={() => setDraftSummary(undefined)}>放弃草稿</button>
                      </div> : <>
                        <p>仅将原问题、当前判断和对应引文交给{p?.local ? '本机模型' : p?.host}，保留各视角原文。</p>
                        <button type="button" className="btn btn-primary" disabled={busy} onClick={synthesize}>
                          {busy ? '正在综合…' : '重新综合'}
                        </button>
                        {summaryIssue && <div role="alert" className="lg-warning">
                          <strong>{summaryIssue.message}</strong>
                          {!!summaryIssue.indices.length && <>
                            <p>{summaryIssue.match === 'judgment' ? '以下判断包含相同推断，可核对原句后单独补充分析。' :
                              '以下视角涉及相关判断或引文，请逐项核对。'}</p>
                            <div className="lg-review-links">
                              {summaryIssue.indices.map(i => <button className="lg-link" type="button" key={i}
                                onClick={e => {
                                  setIssueReturn({index:i,trigger:e.currentTarget});
                                  const row = findingEls.current.get(i);
                                  row?.focus({preventScroll:true});
                                  row?.scrollIntoView({block:'center'});
                                }}>核对{report.models.find(m => m.id === report.rows[i].model)?.name} · {
                                  [...new Set([...report.rows[i].citations,...(report.rows[i].counterCitations ?? [])].map(c=>c.ref))].join('、')
                                }</button>)}
                            </div>
                          </>}
                        </div>}
                        {summaryError && <p role="alert" className="lg-warning">{summaryError}</p>}
                      </>}
                    </div> : <p>请先核对上方其余问题，再重新综合。</p>)}
                {(draftSummary || report.resynthesized) && <div className="lg-review-links">
                  <strong>参与综合的视角</strong>
                  {report.rows.map((row,i) => <button type="button" key={row.model} className="lg-link" onClick={e => {
                    setIssueReturn({index:i,trigger:e.currentTarget});
                    findingEls.current.get(i)?.focus();
                    findingEls.current.get(i)?.scrollIntoView({block:'center'});
                  }}>{report.models.find(m => m.id === row.model)?.name} · {row.citations.length} 支持 · {row.counterCitations?.length ?? 0} 反向</button>)}
                </div>}
                <footer>{review.coverage.line}
                  {grid && <SourceRoles sources={report.sources} key={report.key} grid={grid} jump={jump}/>}
                  <div data-testid="citation-counts">{citationLine}</div>
                  {repeatedFiles.map(group=><div key={group[0].id} className="lg-review-links">
                    <span>同一文件{new Set(group.map(s=>s.fileVersion?.revision)).size>1?' · 版本不同':''}</span>
                    {group.map(s=><button type="button" key={s.id} className="lg-link"
                      onClick={e=>jump(s.id,e.currentTarget)}>查看片段 {s.id}</button>)}
                  </div>)}
                </footer>
              </section>
            )}
          </div>
          {history && findingReview && <FindingReviewPanel {...findingReview} report={report} stale={history.stale} jump={jumpQuote}
            tasks={tasks} onLocate={onLocate} onCreate={onCreateTasks && !busy ? id=>void handle(async()=>onCreateTasks([id],true)):undefined}/>}
          {report.chunkNotice && <p className="lg-plan">{report.chunkNotice}</p>}
          <EvidencePanel key={"evidence:"+projectId+":"+report.key} report={report} jump={jump}/>
          <AnalysisMap reviews={findingReview?.entries} report={report} stale={history?.stale} jump={jump} jumpQuote={jumpQuote} />
          {history && !!tasks?.length && (
            <section className="lg-tasks" data-testid="check-list">
              <h4>
                核查任务
                {createdCount > 0 && <> · 已完成 {tasks.filter((t) => t.status === '已完成').length} / {createdCount}</>}
                {tasks.length > createdCount && <> · 待创建 {tasks.length - createdCount}</>}
              </h4>
              {tasks.map((t) => (
                <div key={t.id}>
                  {t.status === '待创建' ? (
                    <label>
                      <input type="checkbox" checked={chosen.includes(t.id)} disabled={!onCreateTasks}
                        onChange={() => setChosen(toggle(chosen, t.id))} />
                      {t.text}
                    </label>
                  ) : (
                    <button type="button" className="lg-link" onClick={() => onLocate(t.id)}>
                      {t.status} · {t.text} ↗
                    </button>
                  )}
                  <small>{t.perspectives.join('、')}</small>
                </div>
              ))}
              {onCreateTasks && tasks.some((t) => t.status === '待创建') && (
                <button type="button" className="btn btn-primary" disabled={!chosen.length} data-testid="create-checks"
                  onClick={() => void handle(async () => onCreateTasks(chosen))}>
                  生成核查任务（{chosen.length}）
                </button>
              )}
            </section>
          )}
          {checkedGroups.length>0 && <details className="lg-plan" data-testid="verification-boundary">
            <summary>分歧核验 · {checkedGroups.length-gaps.length}/{checkedGroups.length} 项已引用各方原文 · 有效版本仍需核实</summary>
            {checkedGroups.map(group=><div key={group.title}>
              <b>{group.title}</b> · {group.missing.length?'引文不全':'各方引文齐全'}
              <p>{group.kind==='预算'?'若报价仍有效，金额才可用于决策。请核对审批记录、币种和替代条款。':'若排期未经调整，原日期才适用。请核对变更通知和最新确认日期。'}</p>
            </div>)}
          </details>}
          {gaps.length>0 && <details className="lg-warning" data-testid="conflict-gaps">
            <summary>{gaps.length} 项分歧缺少完整的各方引文</summary>
            <p>当前格栅未完整引用下列来源。请逐份核实，不能据此判定哪个版本有效。</p>
            {gaps.map((gap,i)=><div key={i}>{gap.title} · 缺少 {gap.missing.join('、')} 的完整引文</div>)}
          </details>}
          {!history && (conflicts.length>0 || budgets.length>0) && <p className="lg-warning">
            生成分析卡时，超过单项上限或期限的跨文件分歧会自动建立核实任务。已有任务将更新依据，整批操作可撤销。
          </p>}
          {discrepancies}
          {!history?.stale && <BudgetLedger projectId={projectId} key={projectId+":"+report.key} sources={report.sources} jump={jump}/>}
          {timeline}
          {!ordinary && <>
          {grid && <EvidenceGrid report={report} grid={grid} jump={jump} />}
          <h4>逐项判断</h4>
          <p className="lg-caption">以下为模型推断。{report.indexed && '编号引用由本机还原。'}原文匹配只说明引文存在，请核对它是否支持判断。</p>
          <div className="lg-scroll lg-findings">
            <table>
              <thead>
                <tr>
                  <th scope="col">视角</th>
                  <th scope="col">判断与依据</th>
                  <th scope="col">反证或其他解释</th>
                  <th scope="col">下一步核查</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r, i) => (
                  <tr key={r.model} tabIndex={-1} ref={(el) => {
                    if (el) findingEls.current.set(i, el);
                    else findingEls.current.delete(i);
                  }}>
                    <th scope="row">
                      {report.models.find((m) => m.id === r.model)?.name}
                      <br />
                      <small>v{report.models.find((m) => m.id === r.model)?.version}</small>
                      {issueReturn?.index === i && <button className="lg-link lg-back" type="button"
                        onClick={() => restore(issueReturn.trigger)}>{draftSummary || report.resynthesized ? '返回综合判断' : '返回复核提示'}</button>}
                    </th>
                    <td data-label="判断与依据">
                      <p className="lg-judgment">{r.judgment}</p>
                      <b style={{ color: r.evidence === '原文匹配' ? 'var(--primary)' : 'var(--warn)' }}>
                        <EvidenceMark label={r.evidence}/>{r.evidence}
                      </b>
                      {r.citations.map((c, i) => (
                        <div className="lg-quote" key={i}>
                          <button
                            className="lg-link"
                            type="button"
                            aria-label={'查看来源 ' + c.ref}
                            onClick={e => jumpQuote(c.ref, c.quote, e.currentTarget, c.start)}
                          >
                            {c.ref}
                          </button>{' '}
                          “{c.quote}”
                          <QuoteContext report={report} citation={c} />
                        </div>
                      ))}
                    </td>
                    <td data-label="反证或其他解释">
                      {r.counter}
                      {r.counterCitations?.map((c, i) => (
                        <div className="lg-quote" key={i}>
                          <button className="lg-link" type="button" aria-label={'查看反向来源 ' + c.ref}
                            onClick={e => jumpQuote(c.ref, c.quote, e.currentTarget, c.start)}>{c.ref}</button>{' '}“{c.quote}”
                          <QuoteContext report={report} citation={c} />
                        </div>
                      ))}
                      {!r.counterCitations?.length && <p>无可核对的反向引文</p>}
                    </td>
                    <td data-label="下一步核查">
                      {reviewFinding(r,report.sources).map((note) => <p key={note} style={{ color: 'var(--warn)' }}>{note}</p>)}
                      {r.check}
                      {!history && retryInput.current && (review?.issues.some(issue => issue.indices.includes(i)) || summaryIssue?.indices.includes(i)) &&
                        <div><button className="btn btn-sm" type="button" disabled={busy}
                          onClick={e => setRetry({row:r,trigger:e.currentTarget})}>单独补充分析</button></div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>}
          <h4>本次资料 · {grid?.materials.length} 个编号{report.sources.length!==(grid?.materials.length??0) && '（另列问题或模型）'}</h4>
          {report.sources.map((s, i) => {
            const back = sourceReturn?.id === s.id ? sourceReturn : undefined;
            const direct = !sourceReturn && history?.citation?.ref === s.id ? history.citation : undefined;
            const hit = back?.location ?? direct?.location;
            const returnButton = direct ? <button className="lg-link lg-back" type="button" onClick={onClose}>{history?.fromList ? '返回引文列表' : '返回看板判断'}</button> : back && <button className="lg-link lg-back" type="button"
              onClick={() => restore(back.trigger)}>返回引用处</button>;
            return (
            <details
              key={s.id}
              ref={(el) => {
                if (el) sourceEls.current.set(s.id, el);
                else sourceEls.current.delete(s.id);
              }}
            >
              <summary>
                {s.id} · {usage.has(s.id) && <>{usage.get(s.id)} · </>}{s.layer === '选中' ? '起始卡片' : s.layer}{materialScope(s).label && ` · ${materialScope(s).label}`}　{s.text.slice(0, 48)}
              </summary>
              {history?.stale && <p className="lg-warning" data-testid="snapshot-caution">历史片段 · 来源资料需复核，引用方向仅对应分析当时的内容。</p>}
              {direct && <b>{direct.direction}引文 · {s.id}</b>}
              {direct?.reason && <p className="lg-warning" tabIndex={-1} data-quote-warning>{direct.reason}，请手动核对“{direct.quote}”。</p>}
              {hit && <b>{sourceLocation(s,hit.start,hit.text)}</b>}
              {s.position?.incomplete && <p className="lg-warning">请核对原文件中的例外和附注。</p>}
              {!hit && returnButton}
              <p>{hit ? <>
                {s.text.slice(0, hit.start)}<mark tabIndex={-1} ref={metricMark} className="lg-metric-hit"
                  aria-label={s.id + ' 原文定位 ' + hit.text}>{hit.text}</mark>{s.text.slice(hit.start + hit.text.length)}
              </> : s.text}</p>
              {hit && <div className="lg-metric-return">{history?.stale && <b>{direct ? '历史引文' : '历史数值'} · 需复核</b>}{returnButton}</div>}
              {s.card && (
                <button className="btn btn-sm" onClick={() => onLocate(s.card!)}>
                  关闭预览并定位原卡
                </button>
              )}
            </details>
            );
          })}
          {!history && (
            <p>
              确认后将保存本次资料片段和分析结果到本机，添加锁定的分析卡和来源连线。
              {preserveLayout ? '新卡将放在空位，已有卡片保持原位。' : '将开启全图自动布局。'}
              可用撤销恢复原图。
            </p>
          )}
        </section>
      ) : (
        p && (
          <fieldset disabled={busy}>
            {reviewKey && <div className="lg-summary" data-testid="review-scope">
              <strong>重新分析 · 核查来源</strong>
              <p>仅预选当前来源的普通片段。敏感片段和关联资料需另行勾选。开始分析前不会调用模型。</p>
              <p>将结果加入看板后，可在核查总览对照快照。历史判断保留。</p>
            </div>}
            {comparison&&<div className="lg-summary" role="status" data-testid="comparison-scope">
              <b>本次只分析 {comparison.options.length} 个备选方案{ids.length>comparison.options.length?'和勾选的关键依据':''}</b>
              <div>敏感片段需要单独勾选。未保存的比较笔记、跟进人和决定理由不会附带发送。</div>
            </div>}
            {batchMode && <div className="lg-summary" role="status" data-testid="batch-scope">
              <strong>本批新增 {ids.length} 个文件</strong>
              {p.materials.some(m => m.layer === '选中' && !usableMaterial(m)) &&
                <span> · {p.materials.filter(m => m.layer === '选中' && !usableMaterial(m)).length} 个正文不可用，已跳过</span>}
              <div>{p.local ? '已预选有正文的新增文件。' : '请逐个勾选允许发送的文件。'}关联资料需另选。</div>
            </div>}
            {!pendingFiles.length && updatedCards.size > 0 && <div ref={updatedSummary} tabIndex={-1} className="lg-summary" role="status" data-testid="text-updated">
              <b>已更新 {updatedCards.size} 张文件卡</b>{!p.local && ' · 变动文件需手动勾选'}
              {p.materials.filter(m=>m.card && updatedCards.has(m.card)).map(m =>
                <div key={m.id} className="lg-file-change">
                  <div>{localLabels.get(m.card!) || '文件卡'}<div>{updatedCards.get(m.card!)}</div></div>
                  <button type="button" className="lg-link" onClick={() => jump(m.id)}
                    aria-label={'查看 ' + m.id + ' · ' + (localLabels.get(m.card!) || '文件卡')}>查看 {m.id} →</button>
                </div>)}
            </div>}
            <fieldset className="am-list am-modes">
              <legend>分析方式</legend>
              <button type="button" aria-pressed={ordinary} onClick={() => setOrdinary(true)}>
                <ModeMap/><b>普通分析</b><span>提取事实、数据、时间、风险和行动</span>
              </button>
              <button type="button" disabled={!!p.chunks} aria-pressed={!ordinary} onClick={() => setOrdinary(false)}>
                <ModeMap cross/><b>思维格栅交叉分析</b><span>用多个思维模型对照依据、分歧与反证</span>
              </button>
            </fieldset>
            {p.local && ids.length===1 && (p.chunks || p.materials.some(m=>m.layer==='选中' && m.fileScope && m.truncated)) &&
              <section className="lg-plan" aria-label="长文件阅读范围">
                <p role="status">{p.chunks
                  ? '当前为本机分块阅读，仅支持普通分析。退出后可选择交叉分析。'
                  : '当前仅预览部分正文。分块阅读会重新预览单份文件，不含关联资料。'}</p>
                <button className="btn btn-sm" type="button" disabled={busy} onClick={()=>void handle(async()=>{
                  // Keep the current mode if the complete index cannot be loaded.
                  await refresh(question,undefined,!p.chunks);
                  if(!p.chunks) setOrdinary(true);
                })}>{p.chunks?'退出分块阅读':ordinary?'预览完整索引并分块阅读':'切换到普通分析并预览分块'}</button>
                {p.chunks && !p.reading && <p role="status">分块范围需重新核对，请更新资料。</p>}
                {p.reading && <p data-testid="reading-progress">{changed || pendingFiles.length ? '请更新资料后查看分块计划。' :
                  '共 '+p.reading.count+' 块 · 可复用 '+p.reading.reusable+' 块 · 需筛选 '+(p.reading.count-p.reading.reusable)+' 块，随后汇总。'}</p>}
                <details><summary>阅读范围与保存说明</summary>
                  <p>仅本机，需完整索引，最多约十万字。开始分析后分批筛选原句再汇总，可能遗漏例外。中断后用相同文件、问题及模型重试可续跑。生成分析卡会保存本次索引快照。</p>
                </details>
              </section>}
            <div className="lg-bar">
              <strong>
                {p.local ? '本机推理' : '云端或局域网'} · {p.ready ? p.model : '未配置'}
              </strong>
              <span>{p.host}</span>
              {!ordinary && <button className="btn btn-sm" onClick={() => setLibrary(!library)}>
                模型库 · 待确认 {p.drafts.length}
                {p.models.some((m) => m.warning) && ' · 待复核 ' + p.models.filter((m) => m.warning).length}
              </button>}
            </div>
            {!ordinary && library && (
              <div className="lg-library">
                {p.drafts.map((d) => {
                  const prior = p.models.find(
                    (m) => m.name.normalize('NFKC').toLowerCase() === d.name.normalize('NFKC').toLowerCase(),
                  );
                  return (
                    <article key={d.id}>
                      <b>待确认 · {d.name}</b>
                      <p>{d.method}</p>
                      <p>限制 · {d.limit}</p>
                      <p>
                        {d.source} · “{d.quote}”
                      </p>
                      {prior && (
                        <p>
                          同名版本 v{prior.version} · {prior.method} · {prior.limit}
                        </p>
                      )}
                      {d.proofs?.slice(1).map((proof) => (
                        <p key={proof.label}>
                          <b>
                            {proof.stance} · {proof.label}
                          </b>{' '}
                          “{proof.quote}”
                        </p>
                      ))}
                      <p className="lg-warning">
                        {(d.proofs?.length ?? 0) < 2
                          ? '仅有一份资料，仍需独立佐证。'
                          : '原文存在，是否支持该模型请人工核对。'}
                        {!!d.rejectedProofs && ' 已剔除 ' + d.rejectedProofs + ' 条无效引用。'}
                      </p>
                      {[true, false].map((accept) => (
                        <button
                          key={String(accept)}
                          disabled={accept && !!prior && !prior.source}
                          className="btn btn-sm"
                          onClick={() =>
                            void handle(async () => {
                              if (
                                !(await confirmDialog(
                                  accept ? '确认启用模型' : '驳回模型草稿',
                                  d.name + ' · ' + d.method,
                                ))
                              )
                                return;
                              await api.latticeReview(d.id, accept);
                              await refresh(query);
                            })
                          }
                        >
                          {accept
                            ? prior
                              ? prior.source
                                ? '确认升级已有版本'
                                : '内置模型不可覆盖'
                              : '审核并启用'
                            : '驳回'}
                        </button>
                      ))}
                    </article>
                  );
                })}
                {p.models.map((m) => (
                  <details key={m.id}>
                    <summary>
                      {m.name} · v{m.version}{m.warning && ' · 暂停使用'}
                    </summary>
                    <p>{m.method}</p>
                    <p>{m.limit}</p>
                    {m.source && (
                      <>
                        <p>
                          {m.source}{m.quote && ' · ' + m.quote}
                        </p>
                        {m.proofs?.slice(1).map((proof) => (
                          <p key={proof.label}>{proof.stance} · {proof.label} · “{proof.quote}”</p>
                        ))}
                        {m.warning ? (
                          <div className="lg-warning">
                            <p>{m.warning}。请先核对下方所选资料。</p>
                            <button className="btn btn-sm" disabled={!eligible} onClick={() => run(true, m.id)}>
                              用所选资料重新提炼
                            </button>
                          </div>
                        ) : <label>
                          <input
                            type="checkbox"
                            checked={custom.includes(m.id)}
                            onChange={(e) => choose(m.id, e.target.checked)}
                          />{' '}
                          允许本次分析使用模型名称、方法和限制
                        </label>}
                      </>
                    )}
                  </details>
                ))}
                {p.previous?.map((m) => (
                  <details key={m.id + '-' + m.version}>
                    <summary>历史版本 · {m.name} · v{m.version}</summary>
                    <p>{m.method}</p>
                    <p>{m.limit}</p>
                    {m.proofs?.map((proof) => <p key={proof.label}>{proof.stance} · {proof.label} · “{proof.quote}”</p>)}
                  </details>
                ))}
              </div>
            )}
            {!p.ready && <div className="lg-warning">可在本地预览资料。请在设置中启用 AI 并配置模型后重新打开。</div>}
            <TemplatePicker projectId={projectId} apply={setQuestion}/>
            <label className="lg-prompt" htmlFor="lg-question">想分析什么？<small>
              {p.materials.some(m => m.fileScope === 'excerpt' || m.fileScope === 'focused' || m.fileScope === 'unmatched')
                ? '输入关键词后点「更新资料」，可查找长文件后文。留空只看开头。'
                : '可选，留空时综合分析所选资料'}
            </small></label>
            <div className="lg-question">
              <input
                id="lg-question" aria-label="分析问题"
                maxLength={400}
                placeholder="例如，哪些因素可能影响交付日期？"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) updatePreview();
                }}
              />
              <button ref={updateButton} className={changed || pendingFiles.length ? 'btn btn-primary' : 'btn'} onClick={updatePreview}>
                更新资料
              </button>
            </div>
            <div className="lg-summary">
              <div data-testid="analysis-scope" aria-live="polite">
                <b>{p.local ? '本机分析' : '待发送资料'}</b>　起始卡片 {primaryCount} / {ids.length} 张 · 补充资料 {extraCount} 段
                {fileCounts && ' · '+fileCounts}
                {!!repeatedFiles.length && ' · '+repeatedFiles.length+' 个文件有多个片段'}
                {sources.some(s => s.layer === '问题') && ' · 问题 1 条'}
                {sources.some(s => (s.fileScope === 'excerpt' || s.fileScope === 'unmatched')) && " · 部分文件仅分析开头"}
                {sources.some(s => s.fileScope === 'focused') && ' · 已按问题选取片段，未覆盖全文'}
                {!!limits.partial.length && ' · 范围受限 '+limits.partial.length+' 份'}
                {!!skipped && ' · 已跳过 '+skipped+' 份无可用正文的资料'}
                {custom.length > 0 && ' · 专业模型 ' + custom.length + ' 个'}
              </div>
              {!ordinary && <><b>分析视角</b>　
              {[...models, ...p.models.filter((m) => custom.includes(m.id))].map((m) => m.name).join('  ·  ')}</>}
              <div>
                已选 {sources.length} / {p.materials.length} 段　{size} 字 · {p.chunks?"每批":"上限"} {p.budget} 字　
                {p.omitted > 0 ? '未纳入 ' + p.omitted + ' 张卡片（无效或超出关联上限）' : ''}
              </div>
            </div>
            {p.chunks?<small>按原句编号引用 · 分块筛选后汇总</small>:<label>
              <input type="checkbox" data-testid="indexed-citations" disabled={!passages}
                checked={indexed && !!passages} onChange={(e) => setIndexed(e.target.checked)} />
              按原句编号引用（试用） · {passages ? '本机还原引文，共 ' + passages.length + ' 句' :
                '当前片段不适合分句，将使用逐字引用'}
            </label>}
            {!ordinary && matches.length > 0 && (
              <section className="lg-matches" data-testid="lens-matches">
                <h4>专业模型推荐</h4>
                <p>{p.local ? '本机最多自动选用两个本项目的高匹配模型，可取消。' :
                  '仅在本地匹配。勾选后才会向服务发送该模型的名称、方法和限制。'}</p>
                {matches.map(({ model, reasons }) => (
                  <div key={model.id}>
                    <label>
                      <input type="checkbox" checked={custom.includes(model.id)}
                        onChange={(e) => choose(model.id, e.target.checked)} />
                      <b>{model.name}</b> · v{model.version}
                      {selection.automatic.includes(model.id) && ' · 自动选用'}
                      {selection.skipped.includes(model.id) && ' · 剩余预算不足'}
                    </label>
                    <small>匹配线索 · {reasons.map((r) => r.ref + '「' + r.term + '」').join('、')}</small>
                    <p>{model.method}</p>
                    <p>限制 · {model.limit}</p>
                  </div>
                ))}
              </section>
            )}
            {!p.local && p.ready && (
              <div className="lg-warning">
                {p.authorized ? (
                  <>
                    已授权向 {p.host} 发送本项目的普通片段。
                    <button
                      className="btn btn-sm"
                      onClick={() =>
                        void handle(async () => {
                          await api.latticeRevoke(projectId);
                          await refresh(query);
                        })
                      }
                    >
                      撤销授权
                    </button>
                  </>
                ) : (
                  <label>
                    <input type="checkbox" ref={grantBox} checked={grant} onChange={(e) => setGrant(e.target.checked)} />{' '}
                    允许向 {p.host} 发送本项目的普通片段。分析成功后记住授权。
                  </label>
                )}
                <div>请核对下方内容，自动脱敏可能遗漏。敏感片段需逐条勾选，仅本次发送。</div>
              </div>
            )}
            {discrepancies}
            {timeline}
            <h4>{p.local ? '本机分析资料' : '待发送资料'} · 已选 {sources.length} 段</h4>
            {p.materials.filter(s=>!comparison||s.layer==='问题'||s.layer==='选中'&&s.card&&ids.includes(s.card)).map((s) => {
              const localName = s.card ? localLabels.get(s.card) : undefined;
              const showLocalName = localName && s.card && localName !== fileForCard?.(s.card)?.fileName;
              const options = p.fileOptions?.filter(o => o.card === s.card) ?? [];
              return (
              <article key={s.id} tabIndex={-1} ref={(el) => {
                if (el) sourceEls.current.set(s.id, el);
                else sourceEls.current.delete(s.id);
              }}>
                <label>
                  <input
                    type="checkbox"
                    aria-describedby={p.chunks && s.fileScope ? undefined : 'lg-material-' + s.id}
                    disabled={!usableMaterial(s)}
                    checked={selected.includes(s.id)}
                    onChange={e => {
                      if (e.target.checked) excluded.current.delete(materialKey(s));
                      else excluded.current.add(materialKey(s));
                      setSelected(toggle(selected, s.id));
                    }}
                  />
                  <b>
                    {s.id} · {s.layer === '选中' ? '起始卡片' : s.layer === '关联' ? '关联卡片' : s.layer}
                  </b>
                  {s.entry ? ' #' + s.entry : ''}
                  {usableMaterial(s) && s.sensitive && (!p.local||comparison) && <strong>　敏感片段 · 仅本次{p.local?'分析':'发送'}</strong>}
                  {showLocalName && <span className="lg-local-name">{localName}（同名区分标识仅在本机显示）</span>}
                  {materialScope(s).label && <strong>　{materialScope(s).label}</strong>}
                </label>
                {options.length > 1 && (
                  <div className="lg-file-choice">
                    <label htmlFor={'lg-file-' + s.id}>选择后文片段 · 按原文顺序</label>
                    <select id={'lg-file-' + s.id} disabled={changed} value={s.focusAt}
                      aria-describedby={'lg-file-help-' + s.id}
                      onChange={e => {
                        const position = Number(e.currentTarget.value);
                        const next = fileChoices.map(c => c.card === s.card ? { ...c, position, compareAt: position === c.compareAt ? undefined : c.compareAt } : c);
                        void handle(() => refresh(query, next));
                      }}>
                      {options.map((o, i) => (
                        <option key={o.position} value={o.position}>{i + 1} / {options.length}　{o.snippet}</option>
                      ))}
                    </select>
                    <label htmlFor={'lg-compare-' + s.id}>对照片段（可选）</label>
                    <select id={'lg-compare-' + s.id} disabled={changed} value={s.compareAt ?? ''}
                      aria-describedby={'lg-file-help-' + s.id}
                      onChange={e => {
                        const compareAt = Number(e.currentTarget.value) || undefined;
                        const next = fileChoices.map(c => c.card === s.card ? { ...c, compareAt } : c);
                        void handle(() => refresh(query, next));
                      }}>
                      <option value="">不对照，只看所选后文</option>
                      {options.map((o, i) => o.position !== s.focusAt && (
                        <option key={o.position} value={o.position}>{i + 1} / {options.length}　{o.snippet}</option>
                      ))}
                    </select>
                    <small id={'lg-file-help-' + s.id}>
                      {p.local ? '仅分析下方预览。' : '切换后需重新勾选敏感资料。仅发送勾选的预览内容。'}原文顺序不代表生效顺序。
                    </small>
                  </div>
                )}
                {s.fileScope && usableMaterial(s) && (p.chunks || s.truncated) &&
                  <SnapshotSearch key={s.card} source={s} unmatched={false} preview/>}
                <div id={'lg-material-' + s.id} className="lg-source"
                  {...(p.chunks && s.fileScope ? {tabIndex:0,role:'region','aria-label':'完整索引正文'} : {})}>{s.text}</div>
              </article>
              );
            })}
          </fieldset>
        )
      )}
      {retry && report && p && <Modal width={560} className="lg-retry"
        title={'补充分析 · ' + report.models.find(m => m.id === retry.row.model)?.name}
        onClose={closeRetry}
        footer={<>
          <button type="button" className="btn" onClick={closeRetry}>
            {busy ? '停止补充并保留原判断' : '保留原判断'}
          </button>
          {!retry.failure && (retry.candidate ?
            <button type="button" className="btn btn-primary" onClick={() => {
              if (!retry.candidate) return;
              const index = report.rows.indexOf(retry.row);
              setSummaryIssue(undefined);
              setSummaryError('');
              setReport(replaceFinding(report,retry.candidate));
              setIssueReturn(undefined);
              setSourceReturn(undefined);
              setRetry(undefined);
              findingEls.current.get(index)?.focus();
            }}>采用新判断</button> :
            <button type="button" className="btn btn-primary" disabled={busy} onClick={retryFinding}>
              {busy ? '补充分析中…' : '开始补充分析'}
            </button>)}
        </>}>
        <p tabIndex={-1} ref={el => { if (el && !el.closest('.modal')?.contains(document.activeElement)) el.focus(); }}>
          {retry.candidate ? '原文匹配只确认引文存在，请核对它能否支持新判断。采用后只更新这一行，原综合判断将失效。' :
            '将本次已选资料交给' + (p.local ? '本机模型' : p.host) + '，仅分析这个视角。其他判断不会发送。'}
        </p>
        {summaryIssue && <p className="lg-warning">本次重点核对　{summaryIssue.message}</p>}
        {retry.failure && <p className="lg-warning" role="alert">{retry.failure}</p>}
        {[retry.row,retry.candidate].map((row,i) => row && <section key={i}>
          <h4>{i ? '新判断' : '原判断'} · {row.evidence}</h4>
          <strong>{row.judgment}</strong>
          {reviewFinding(row,report?.sources).map(note => <p key={note} className="lg-warning">{note}</p>)}
          {row.citations.map((c,k) => <p key={k}>支持 · {c.ref}　{c.quote}</p>)}
          {row.counterCitations?.map((c,k) => <p key={k}>反向 · {c.ref}　{c.quote}</p>)}
          <p>其他解释　{row.counter}</p><p>核查行动　{row.check}</p>
        </section>)}
      </Modal>}
    </Modal>
  );
}
