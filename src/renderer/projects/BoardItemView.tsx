import React, { useEffect, useMemo, useRef, useState } from 'react';
import { metricExcerpt, metricHints, quotedMetrics } from '../../core/analysis-metrics';
import type { FileTextInfo } from '../../core/content';
import { OWNER_LABEL } from '../../core/knowledge';
import { matchesReportText, readSnapshot, visualSources } from '../../core/lattice';
import { reviewedSummary } from '../../core/lattice-coverage';
import { citedDates } from '../../core/lattice-evidence';
import type { BoardEvidence } from '../../core/projects';
import { fmtSize, thumbUrl, type BoardEdge, type BoardItem, type FileRow, type KbCard } from '../api';
import { ComparisonCard } from '../BoardComparison';
import { clueCardAngle, clueNumber, clueTape } from '../clue-appearance';
import { ClueEvidenceCard } from '../ClueBoard';
import { clueLocation } from '../ClueCharts';
import { localFileLabels } from '../fileChanges';
import { FileLabel } from '../FileLabel';
import { Thumb } from '../Grid';
import { biText, useLocale } from '../i18n';
import { OrderCard } from '../OrderDecision';
import { CLUE } from '../snapshot-colors';
import { catColor, Icon } from '../ui';
import { FRAME_COLORS, NOTE_COLORS } from './boardGeometry';

export function CardSummary({ text, lead }: { text: string; lead: boolean }) {
  const body = useRef<HTMLSpanElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [long, setLong] = useState(false);
  React.useLayoutEffect(() => {
    const el = body.current!;
    const measure = () => setLong(el.scrollHeight > parseFloat(getComputedStyle(el).lineHeight) * 2 + 2);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);
  return <div className="pb-brief" data-lead={lead} data-open={expanded}>
    <span ref={body}>{text}</span>
    {long && <button type="button" className="pb-history" aria-expanded={expanded}
      onMouseDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
      onClick={e => { e.stopPropagation(); setExpanded(!expanded); }}>
      {expanded ? '收起摘要' : '展开摘要'}
    </button>}
  </div>;
}

export function BoardItemView({
  it, file, fstate, textInfo, textLocated, kbCard, selected, single, editing, dimmed, stale, pendingResynth, canPromote,
  clue, clueNumberValue, clueOptionNumber, clueArchived, clueClosed, frozen, premiseWarning, clueEvidence, onOpenSource, onClueInspect,
  compareState, orderIssue, onOrderDecision, onToggleTask, onHistory, sourceEdges, lookupCard, onLocateChart, locating, onVisual, visualOrigin, traceBadge, traceModel, onTrace, onDown, onResize, onLink, onEdit, onText, onToggleCollapse, onToggleLock, onRecompute, onPromoteKb, onOpenKb, onMenu,
}: {
  it: BoardItem; file?: FileRow; fstate?: string; textInfo?: FileTextInfo; textLocated:boolean; kbCard?: KbCard; selected: boolean; single: boolean; editing: boolean;
  dimmed: boolean; stale: boolean; pendingResynth: boolean; canPromote: boolean;
  clue: boolean; clueNumberValue?: number; clueOptionNumber?: number; clueArchived: boolean; clueClosed: boolean; frozen: boolean;
  premiseWarning: boolean; clueEvidence?: BoardEvidence; onOpenSource?: () => void; onClueInspect?: () => void;
  onDown: (e: React.MouseEvent) => void; onResize: (e: React.MouseEvent) => void; onLink: (e: React.MouseEvent) => void;
  onEdit: () => void; onText: (t: string) => void;
  sourceEdges:BoardEdge[]; lookupCard:(id:string)=>BoardItem|undefined; locating:boolean;
  onLocateChart:(ref:string,trigger:HTMLButtonElement,name:string)=>void;
  visualOrigin:boolean; onVisual:(button:HTMLButtonElement,ref:string|undefined,kind:string,quote:string,fileLabel?:string)=>void;
  traceBadge?: string; traceModel?: string; onTrace: (model: string) => void;
  compareState?:string; orderIssue?:string; onOrderDecision:()=>void; onToggleTask: () => void; onHistory: (metric?: string, date?: string) => void; onToggleCollapse: () => void; onToggleLock: () => void; onRecompute: () => void; onPromoteKb: () => void; onOpenKb?: (id: number) => void;
  onMenu: (e: React.MouseEvent) => void;
}) {
  const { locale } = useLocale();
  const [draft, setDraft] = useState(it.text);
  useEffect(() => setDraft(it.text), [it.text, editing]);
  // Editing can also end by clicking elsewhere on the canvas, which unmounts the editor without a blur event:
  // keep what was typed.
  const live = useRef({ draft, text: it.text, onText });
  live.current = { draft, text: it.text, onText };
  useEffect(() => {
    if (!editing) return undefined;
    return () => {
      if (live.current.draft !== live.current.text) live.current.onText(live.current.draft);
    };
  }, [editing]);

  const snapshot = it.meta?.latticeSnapshot;
  const insight = useMemo(() => {
    if (!snapshot) return null;
    const report = readSnapshot(snapshot);
    // Keep manually edited text visible, even when the original snapshot remains.
    if (!report || !matchesReportText(report,it.text)) return null;
    const review = reviewedSummary(report.models, report.rows, report.summary, report.disagreement, report.consistencyWarnings, report.mode, report.sources);
    const charts = review.accepted ? quotedMetrics(report) : [];

    const question = report.question && !['普通分析', '思维格栅'].includes(report.question) ? report.question : '';
    const heading = question || (review.accepted ? review.summary : review.issues.length + ' 项待复核');
    const events = review.accepted ? citedDates(report) : [];
    const views = charts.map(([name]) => name);
    if (events.length >= 2) views.push('引文时间轴');
    return { report, review, charts, events, views, heading, question };
  }, [snapshot, it.text]);
  const [view, setView] = useState('');
  const [showAll, setShowAll] = useState(false);
  const group = insight?.views.includes(view) ? view : insight?.views[0];
  const points = insight?.charts.find(([name]) => name === group)?.[1];
  const hints = useMemo(()=>metricHints(insight && points ? points.map(point=>metricExcerpt(insight.report,point)) : []),[insight,points]);
  const timeline = group === '引文时间轴';
  const previewSource = (ref:string,quote:string) => {
    const kind = timeline ? '日期' : '数值';
    const from = chartLinks?.get(ref)?.[0]?.from;
    const fileLabel = from && chartLabels?.get(from);
    return {
      onMouseEnter:(e:React.MouseEvent<HTMLButtonElement>) => onVisual(e.currentTarget,ref,kind,quote,fileLabel),
      onMouseLeave:(e:React.MouseEvent<HTMLButtonElement>) => {
        if (!e.currentTarget.matches(':focus-visible')) onVisual(e.currentTarget,undefined,kind,quote);
      },
      onFocus:(e:React.FocusEvent<HTMLButtonElement>) => onVisual(e.currentTarget,ref,kind,quote,fileLabel),
      onBlur:(e:React.FocusEvent<HTMLButtonElement>) => onVisual(e.currentTarget,undefined,kind,quote),
    };
  };
  const showVisual = !!group && !stale && !pendingResynth;
  const chartLinks = useMemo(()=>showVisual ? visualSources(it,sourceEdges) : undefined,[showVisual,it,sourceEdges]);
  const chartLabels = showVisual && insight ? localFileLabels(insight.report.sources,lookupCard) : undefined;
  const locateButton = (ref:string,quote:string) => {
    const link = chartLinks?.get(ref)?.[0];
    const source = link && lookupCard(link.from);
    if (!source) return null;
    const name = chartLabels?.get(source.id) || source.fileName || quote;
    return <button type="button" className="pb-chart-locate" aria-disabled={locating}
      aria-label={'定位来源卡 · ' + ref + ' · ' + quote + (name === quote ? '' : ' · ' + name)} title={'定位来源卡 · ' + name}
      {...previewSource(ref,quote)} onMouseDown={stop} onDoubleClick={stop}
      onClick={e=>{e.stopPropagation(); if (!locating) onLocateChart(ref,e.currentTarget,name);}}>定位</button>;
  };
  const count = points?.length ?? insight?.events.length ?? 0;
  const limit = showAll ? count : 4;
  // Keep the latest fully dated events in view. Dates without a year never displace them.
  const from = timeline && !showAll ? Math.max(0, (insight?.events.filter(e => e.year).length ?? 0) - 4) : 0;
  const max = points ? Math.max(...points.map(p => p.value)) : 0;
  const cardRows = useMemo(() => {
    const rows = insight?.report.rows ?? [];
    if (!showVisual || !insight || insight.views.length < 2) return rows;
    const related = new Set(points ? points.flatMap(p => p.indices) : insight.events.flatMap(e => e.indices));
    return [...rows.filter((_, i) => related.has(i)), ...rows.filter((_, i) => !related.has(i))];
  }, [insight, points, showVisual]);
  const derivedKind = it.meta?.derivedKind;
  const collapsed = !!it.meta?.collapsed;
  const locked = !!it.meta?.locked;
  const style: React.CSSProperties = { left: it.x, top: it.y, width: it.w };
  if (derivedKind) {
    if (!collapsed && it.meta?.latticeSnapshot) style.height = it.h;
    else if (!collapsed) style.minHeight = it.h;
  } else {
    style.height = it.h;
    if (it.type === 'note') style.background = clue ? (CLUE.note[it.color] ?? CLUE.note.yellow) : (NOTE_COLORS[it.color] ?? NOTE_COLORS.yellow);
    if (it.type === 'frame' && !clue) style.background = FRAME_COLORS[it.color] ?? FRAME_COLORS.gray;
  }
  if (clue) {
    const angle = `${clueCardAngle(it)}deg`;
    if (it.type === 'frame') Object.assign(style, { '--clue-frame-angle': angle });
    else style.transform = `rotate(${angle})`;
  }

  const stop = (e: React.MouseEvent) => e.stopPropagation();

  const editor = (
    <textarea
      className="pb-edit"
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onText(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || it.type !== 'note'))) {
          e.preventDefault();
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
      onMouseDown={stop}
    />
  );

  let body: React.ReactNode;
  if (derivedKind) {
    const m = it.meta!;
    body = (
      <div className={`pb-derived-inner is-${derivedKind} ${collapsed ? 'is-collapsed' : ''}`}>
        <div className={`pb-derived-head is-${derivedKind}`}>
          {insight ? <>
            <span className="pb-derived-kind">{m.revisionOf?'修订建议':insight.report.mode === 'ordinary' ? '普通分析' : '思维格栅'}</span>
            {collapsed && insight.question && !insight.review.accepted && <b className="pb-review-state">待复核</b>}
          </> : <>
          <span className="pb-derived-kind">{derivedKind === 'relation' ? '关联分析卡' : '综合洞察卡'}</span>
          <span className="pb-derived-badge" data-testid="derived-type-badge">
            {derivedKind === 'relation' ? (m.relationType || '关联') : `综合 ${m.sourceItemIds?.length ?? 0} 张卡`}
          </span>
          {m.perspective && m.perspective !== '通用洞察' && (
            <span className="pb-derived-persp" title={`视角：${m.perspective}`}>{m.perspective}</span>
          )}
          </>}
          <span className="spacer" />
          {snapshot && <button type="button" className="pb-history" onMouseDown={stop} onDoubleClick={stop}
            onClick={e => { e.stopPropagation(); onHistory(); }} data-testid="lattice-history">
            {stale ? '复核来源' : insight?.report.mode === 'ordinary' ? '查看分析记录' : '查看历史矩阵'}
          </button>}
          <button
            className="pb-derived-toggle"
            onMouseDown={stop}
            onDoubleClick={stop}
            onClick={(e) => { e.stopPropagation(); onToggleCollapse(); }}
            aria-expanded={!collapsed}
            data-testid="card-toggle-collapse"
          >
            {collapsed ? '展开' : '收起'}
          </button>
        </div>

        {(pendingResynth || stale) && (
          <div className="pb-derived-alert-row" onMouseDown={stop} onDoubleClick={stop}>
            {pendingResynth && derivedKind === 'synthesis' ? (
              <button className="pb-derived-stale" onClick={onRecompute} data-testid="card-resynthesize">
                <Icon name="refresh" size={11} /> 已接入新卡片 · 重新综合
              </button>
            ) : (
              <button className="pb-derived-stale" onClick={onRecompute} data-testid="card-recompute-stale">
                <Icon name="refresh" size={11} /> {locked ? '源资料已变（已锁定）' : '源资料已变 · 重算'}
              </button>
            )}
          </div>
        )}

        <div className="pb-derived-body" tabIndex={snapshot && !collapsed ? 0 : undefined}>
          {editing ? editor : insight ? (
            <div className="pb-insight" data-testid="derived-conclusion">
              {!collapsed && !insight.question && insight.review.accepted
                ? <CardSummary key={insight.report.key} text={insight.heading} lead />
                : <strong title={insight.heading}>{insight.heading}</strong>}
              {!collapsed && <>
                <div className="pb-insight-meta" data-review={!insight.review.accepted}>
                  {insight.question && !insight.review.accepted && <b>待复核</b>}
                  {it.meta?.findingReviews && <b>已审核 {it.meta.findingReviews.entries.length}/{insight.report.rows.length} · 摘要为原稿</b>}
                  <span>{insight.report.sources.filter((source) => source.layer !== '问题').length} 份资料</span>
                  <span>{insight.review.coverage.supported} / {insight.review.coverage.requested} {insight.report.mode === 'ordinary' ? '条信息有引文' : '个视角有引文'}</span>
                </div>
                {insight.review.accepted ? (insight.question
                  ? <CardSummary key={insight.report.key} text={insight.review.summary} lead={false} /> : null) : (
                  <ul>{insight.review.issues.map(({ note }, i) => <li key={i}>{note.replace(/^待复核 · /u, '')}</li>)}</ul>
                )}
                {showVisual && (
                  <section data-expanded={showAll && count > 4} className={timeline ? 'pb-timeline' : 'pb-mini-chart'}
                    data-testid={timeline ? 'card-timeline' : 'card-metrics'}
                    aria-label={timeline ? '引文时间轴' : '原文数值对照 ' + group}>
                    <div>
                      {insight.views.length > 1 ?
                        <select aria-label={insight.events.length >= 2 ? '切换卡片视图' : '切换对照指标'} value={group} title={group}
                          onMouseDown={stop} onDoubleClick={stop} onClick={stop}
                          onChange={e => { setView(e.currentTarget.value); setShowAll(false); }}>
                          {insight.views.map((name, index) =>
                            <option key={name} value={name}>{index + 1} / {insight.views.length}　{name}</option>)}
                        </select> : <b>{group}</b>}
                      {count > 4 ?
                        <button type="button" className="pb-history" aria-expanded={showAll}
                          onMouseDown={stop} onDoubleClick={stop} onClick={e => { e.stopPropagation(); setShowAll(!showAll); }}>
                          {showAll ? '收起至 4 ' : '展开全部 ' + count + ' '}{timeline ? '条' : '项'}
                        </button> :
                        <span aria-live="polite">{timeline ? count + ' 条' : '原文对照 · ' + count + ' 项'}</span>}
                    </div>
                    {count > 4 && !showAll && <small className="pb-window" aria-live="polite">
                      显示第 {from + 1}–{from + 4} {timeline ? '条' : '项'}
                      {timeline && insight.events.slice(from + 4).some(e => !e.year) && ' · 展开可看年份未明的记录'}
                    </small>}
                    {hints.common && <small className="am-hint">全部数值 · {hints.common}</small>}
                    {points ? points.slice(0, limit).map((point, i) => {
                      const caption = point.caption.before + point.caption.amount + point.caption.after;
                      return (
                      <span className="pb-visual-row" key={group + ':' + i}>
                      <button type="button" className="pb-read" {...previewSource(point.ref,caption)} onMouseDown={stop} onDoubleClick={stop}
                        aria-label={point.ref+' · '+caption+(hints.rows[i] ? '，'+hints.rows[i] : '')}
                        title={'查看原文数值 · ' + point.quote}
                        onClick={e => { e.stopPropagation(); onHistory(point.ref + ':' + point.location.start); }}>
                        <span>{point.ref}</span><span>{point.caption.before}<b className="metric-amount">{point.caption.amount}</b>{point.caption.after}
                          {!hints.common && hints.rows[i] && <small className="am-hint">{hints.rows[i]}</small>}
                        </span>
                        <span aria-hidden="true"><i style={{ width: (max ? point.value / max * 100 : 0) + '%' }} /></span>
                      </button>
                      {locateButton(point.ref,caption)}
                      </span>
                    );}) : insight.events.slice(from, from + limit).map(event => (
                      <span className="pb-visual-row" key={event.ref + ':' + event.start} data-undated={!event.year}>
                      <button type="button" className="pb-read" {...previewSource(event.ref,event.clause || event.date)} data-undated={!event.year} onMouseDown={stop} onDoubleClick={stop}
                        title={event.context} onClick={e => {
                          e.stopPropagation();
                          onHistory(undefined, event.ref + ':' + event.start);
                        }}>
                        <span>{event.year ? event.year + '-' + String(event.month).padStart(2, '0') + '-' + String(event.day).padStart(2, '0')
                          : <>{event.date}<small> · 年份未明</small></>}</span>
                        <b data-kind={event.kind}>{event.kind}</b>
                        <span>{event.clause || '查看上下文'}</span>
                        <span>{event.ref}</span>
                      </button>
                      {locateButton(event.ref,event.clause || event.date)}
                      </span>
                    ))}
                  </section>
                )}
                {cardRows.map((row) => {
                  const review=it.meta?.findingReviews?.entries.find(e=>e.index===insight.report.rows.indexOf(row));
                  return (
                  <div className="pb-insight-row" key={row.model} data-tracing={traceModel === row.model}>
                    {!stale && !pendingResynth && <button type="button" className="pb-history pb-trace"
                      aria-pressed={traceModel === row.model} aria-label={'追溯连线 · ' + row.judgment}
                      onMouseDown={stop} onDoubleClick={stop}
                      onClick={e => { e.stopPropagation(); onTrace(row.model); }}>
                      {traceModel === row.model ? '退出追溯' : '追溯连线'}
                    </button>}
                    <b>{insight.report.models.find((model) => model.id === row.model)?.name}</b>
                    <span>{[...new Set(row.citations.map(c => c.ref))].join('、') || '缺支持引文'}</span>
                    {!!row.counterCitations?.length && <span className="warn-text">反向 {[...new Set(row.counterCitations.map(c => c.ref))].join('、')}</span>}
                    <p>{review?.action==='修改'?<>人工修订 · {review.text}<small>（连线对应原稿）</small></>:
                      <>{review && (review.action==='驳回'?'已驳回 · ':'已采纳 · ')}{row.judgment}</>}</p>
                  </div>
                );})}
              </>}
            </div>
          ) : (
            <div className={`pb-derived-conclusion ${collapsed ? 'clamp' : ''}`} data-testid="derived-conclusion">
              {it.text || '（暂无结论）'}
            </div>
          )}

          {!collapsed && !editing && !insight && (
            <div className="pb-derived-details" data-testid="derived-details">
              {m.points && m.points.length > 0 && (
                <ul className="pb-derived-points">
                  {m.points.map((pt, idx) => <li key={idx}>{pt}</li>)}
                </ul>
              )}
              {m.blindspot && (
                <div className="pb-derived-block is-blindspot">
                  <b>盲区风险：</b>{m.blindspot}
                </div>
              )}
              {m.actionHint && (
                <div className="pb-derived-block is-hint">
                  <b>{derivedKind === 'synthesis' ? '延伸建议：' : '建议动作：'}</b>{m.actionHint}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="pb-derived-foot" onMouseDown={stop} onDoubleClick={stop}>
          <button
            className={`pb-derived-pill ${locked ? 'is-locked' : ''}`}
            onClick={(e) => { e.stopPropagation(); onToggleLock(); }}
            data-testid="card-toggle-lock"
            title={locked ? '已锁定：重算或自动刷新不会覆盖；点击解锁' : '可重算：允许AI更新结论；点击锁定'}
          >
            <Icon name="lock" size={11} /> {locked ? '已锁定' : '可重算'}
          </button>
          <button
            className="pb-derived-pill"
            onClick={(e) => { e.stopPropagation(); onRecompute(); }}
            disabled={locked}
            data-testid="card-reanalyze"
          >
            重算
          </button>
          <span className="spacer" />
          {kbCard ? (
            <button
              className="pb-derived-pill is-kb"
              onClick={(e) => { e.stopPropagation(); onOpenKb?.(kbCard.id); }}
              data-testid="card-open-promoted-kb"
            >
              <Icon name="book" size={11} /> 已入知识库
            </button>
          ) : canPromote ? (
            <button
              className="pb-derived-pill is-promote"
              onClick={(e) => { e.stopPropagation(); onPromoteKb(); }}
              data-testid="card-promote-kb"
            >
              <Icon name="book" size={11} /> 升格进知识库
            </button>
          ) : null}
        </div>
      </div>
    );
  } else if (clue && (it.type === 'file' || it.type === 'knowledge')) {
    body = <ClueEvidenceCard item={it} file={file} kb={it.type === 'knowledge' ? kbCard : undefined}
      number={clueNumberValue ?? 1} evidence={clueEvidence} state={fstate} onOpen={onOpenSource} onInspect={onClueInspect}>
      {file?.thumb === 'ok' && <div className="clue-thumb"><img src={thumbUrl(file.id, file.mtime)} alt="" draggable={false} loading="lazy" /></div>}
    </ClueEvidenceCard>;
  } else if (it.type === 'file') {
    const dangling = !file;
    body = (
      <div className={`pb-file ${dangling ? 'dangling' : ''}`} title={file?.path ?? it.filePath}>
        <div className="pb-thumb">
          {file ? <Thumb f={file} hover={false} /> : <div className="ph"><Icon name="file" size={28} /><div className="ph-note">文件已不在文枢里</div></div>}
          {!clue && textInfo && <span className="pb-text-status" data-indexed={textInfo.indexed}
            title={textInfo.detail}>{textInfo.label}</span>}
          {fstate === 'offline' && <span className="badge-off">离线</span>}
          {fstate === 'missing' && <span className="badge-off">找不到原文件</span>}
        </div>
        <div className="pb-fname"><FileLabel name={file?.name ?? it.fileName} /></div>
        <div className="pb-fsub">
          {dangling ? <span className="warn-text">已移出文枢 · 原位置 {it.filePath}</span> : (
            <>
              <span className="cat-dot" style={{ background: catColor(file!.category) }} />
              {file!.category ?? '未分类'}<span className="muted"> · {fmtSize(file!.size)}</span>
            </>
          )}
        </div>
      </div>
    );
  } else if (it.type === 'knowledge') {
    body = kbCard ? (
      <div className="pb-kb" title="点一下打开这条知识">
        <div className="pb-kb-head">
          <Icon name="book" size={13} /><span className="pb-kb-tag">知识</span>
          {kbCard.type && <span className="kb-pill type">{kbCard.type}</span>}
          <span className={`kb-pill owner-${kbCard.owner}`} data-testid="kbcard-owner">{OWNER_LABEL[kbCard.owner]}</span>
          {kbCard.stale && <span className="kb-pill warn" data-testid="kbcard-stale">可能过期</span>}
          {kbCard.missing && <span className="kb-pill danger">出处缺失</span>}
        </div>
        <div className="pb-kb-q" data-testid="kbcard-question">{kbCard.question}</div>
        <div className="pb-kb-a">{kbCard.excerpt || <span className="muted">（还没有写回答）</span>}</div>
      </div>
    ) : (
      <div className="pb-kb dead" title="这条知识已经从知识库删除，卡片留作记号" data-testid="kbcard-dead">
        <div className="pb-kb-head"><Icon name="book" size={13} /><span className="kb-pill danger">这条知识已删除</span></div>
        <div className="pb-kb-q">{it.text || '（没有留下问题）'}</div>
        <div className="pb-kb-a muted">知识库里已经没有这一条了。画布上的连线还在；不需要的话可以把这张卡片移除。</div>
      </div>
    );
  } else if(it.type==='note'&&it.meta?.comparison){
    body=<ComparisonCard value={it.meta.comparison} state={compareState||'待核对'} open={onEdit}/>;
  } else if(it.type==='note'&&it.meta?.orderDecision){
    body=<OrderCard issue={orderIssue} value={it.meta.orderDecision} open={onOrderDecision}/>;
  } else if (it.type === 'note' && it.meta?.taskSource && !editing) {
    body = (
      <div className="pb-check" data-testid="check-card">
        <button type="button" data-testid="toggle-check" aria-pressed={!!it.meta.taskDone}
          disabled={frozen || clueArchived} onMouseDown={stop} onDoubleClick={stop}
          onClick={(e) => { e.stopPropagation(); onToggleTask(); }}>
          {it.meta.taskDone ? '✓ 已完成' : '○ 待核查'}
        </button>
        <small>{it.meta.perspective}</small>
        {stale && <strong>来源已变化或移除，请复核</strong>}
        <div>{it.text}</div>
      </div>
    );
  } else if (it.type === 'frame') {
    body = <>
      {clue && <div className="clue-case-head">
        <span>{biText('案卷', 'Case file', locale)} {clueNumber(clueNumberValue ?? 1)}</span>
        <b>{clueClosed ? biText('已结案', 'Closed', locale) : clueArchived ? biText('已归档', 'Archived', locale) : biText('侦办中', 'Open', locale)}</b>
      </div>}
      <div className="pb-frame-title" onDoubleClick={(e) => { e.stopPropagation(); onEdit(); }}>{editing ? <input className="input input-xs" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => onText(draft)} onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && (e.target as HTMLInputElement).blur()} onMouseDown={stop} /> : it.text || (clue ? biText('分组', 'Group', locale) : '分组')}</div>
    </>;
  } else {
    body = editing ? editor : <>
      <div className={`pb-text-body ${it.type === 'text' ? 'label' : ''}`} title={clue ? it.text : undefined}>{it.text || <span className="muted">{it.type === 'note' ? (clue ? biText('双击写便签', 'Double-click to add a note', locale) : '双击写点什么') : (clue ? biText('双击编辑', 'Double-click to edit', locale) : '双击编辑')}</span>}</div>
      {clue && it.meta?.clueFact && onOpenSource && <button className="clue-note-source" onMouseDown={stop}
        title={clueLocation(it.meta.clueFact)} onClick={(e) => { e.stopPropagation(); onOpenSource(); }}>
        {biText('查看原文', 'View source', locale)} ↗
      </button>}
    </>;
  }

  return (
    <div
      className={`pb-item pb-${it.type} ${derivedKind ? `pb-derived is-${derivedKind}` : ''} ${selected ? 'sel' : ''} ${dimmed ? 'dimmed' : ''} ${stale ? 'is-stale' : ''} ${collapsed ? 'is-collapsed' : ''} ${it.color === 'ai' && !derivedKind ? 'ai' : ''}`}
      style={style}
      data-item={it.id}
      data-text-located={textLocated || undefined}
      data-visual-origin={visualOrigin || undefined}
      data-clue-role={clue ? it.meta?.role : undefined}
      data-clue-fact={clue && it.meta?.clueFact ? true : undefined}
      data-clue-tape={clue && it.type === 'note' && !derivedKind ? clueTape(it.id) : undefined}
      data-testid={`board-item-${it.type}`}
      data-lattice={it.meta?.latticeSnapshot ? true : undefined}
      data-derived-kind={derivedKind ?? undefined}
      onMouseDown={onDown}
      onDoubleClick={(e) => { e.stopPropagation(); onEdit(); }}
      onContextMenu={(e) => { e.stopPropagation(); onMenu(e); }}
    >
      {traceBadge && <span className="pb-trace-badge" data-testid="trace-source">{traceBadge}</span>}
      {clue && it.type === 'frame'
        ? <div className="clue-frame-face"><span aria-hidden="true" className="clue-pin" />{body}
          {premiseWarning && <span className="clue-case-warning">{biText('前提变了', 'Assumption changed', locale)}</span>}
        </div>
        : <>{clue && <span aria-hidden="true" className="clue-pin" />}{body}
          {clue && clueOptionNumber && <span className="clue-option-tag">
            {biText('选项', 'Option', locale)} {clueNumber(clueOptionNumber)}
          </span>}
          {clue && it.meta?.role === 'premise' && it.meta.premise?.expiresAt &&
            <span className="clue-premise-date" title={biText('前提有效至', 'Assumption valid through', locale)}>{it.meta.premise.expiresAt}</span>}
          {clue && premiseWarning && <span className="clue-case-warning">{biText('前提变了', 'Assumption changed', locale)}</span>}
        </>}
      {kbCard && it.type !== 'knowledge' && !derivedKind && <span className="pb-kbmark" title={`已在知识库：${kbCard.question}`} data-testid="card-kb-mark"><Icon name="book" size={11} /> 知识</span>}
      {!frozen && single && !editing && (
        <>
          <div className="pb-resize" onMouseDown={onResize} title="拖动改变大小" />
          <div className="pb-linkh" onMouseDown={onLink} title="拖到另一张卡片：连线" data-testid="link-handle"><Icon name="link" size={11} /></div>
        </>
      )}
    </div>
  );
}

