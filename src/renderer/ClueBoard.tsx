import { FileLabel } from './FileLabel';
import React, { memo } from 'react';
import type { BoardEdge, BoardEvidence, BoardItem, KbCard } from '../core/projects';
import type { FileRow } from '../core/store';
import { clueCurve, clueFileTag, clueNumber, cluePin, clueThread, CLUE_THREADS } from './clue-appearance';
import { biText, useLocale } from './i18n';
import { CLUE } from './snapshot-colors';
import { clueDocLabel, clueLocation } from './ClueCharts';

export function ClueDefs() {
  return (
    <>
      <filter id="clue-thread-shadow" x="-35%" y="-65%" width="170%" height="230%">
        <feDropShadow dx="0" dy="1" stdDeviation=".6" floodOpacity=".16" />
      </filter>
      {Object.entries(CLUE_THREADS).map(([kind, style]) => (
        <marker key={kind} id={`clue-arrow-${kind}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
          <path fill={style.ink} d="M0 0 10 5 0 10z" />
        </marker>
      ))}
    </>
  );
}

/** Unmoved endpoints preserve their identities during a drag; React skips those threads. */
export const ClueEdge = memo(function ClueEdge({ edge, from, to, selected, dimmed, analyze }: {
  edge: BoardEdge; from: BoardItem; to: BoardItem; selected: boolean; dimmed: boolean; analyze: boolean;
}) {
  const { locale } = useLocale();
  const start = cluePin(from);
  const end = cluePin(to);
  const { d, control, label, angle } = clueCurve(start, end, edge.id, edge.meta?.clueBend);
  const flat = (start.x === end.x && control.x === start.x) || (start.y === end.y && control.y === start.y);
  const thread = clueThread(edge);
  const { ink, width, dash } = CLUE_THREADS[thread];
  const marker = `url(#clue-arrow-${thread})`;
  return (
    <g className={`pb-edge clue-thread ${selected ? 'on' : ''} ${dimmed ? 'dimmed' : ''} ${edge.meta?.status === 'rejected' ? 'clue-rejected' : ''}`}
      data-testid="board-edge" data-edge-kind={edge.kind ?? 'normal'} data-clue-edge={edge.id} data-thread={thread}
    >
      <path d={d} className="pb-edge-hit" fill="none" />
      <path d={d} className={`clue-string ${flat ? 'flat' : ''}`} fill="none" stroke={ink} strokeWidth={selected ? width + .8 : width}
        strokeDasharray={dash.join(' ') || undefined} markerEnd={edge.arrow !== 'none' ? marker : undefined} markerStart={edge.arrow === 'both' ? marker : undefined} />
      {(edge.label || analyze) && (
        <foreignObject x={label.x - 100} y={label.y - 15} width="200" height="30"
          transform={`rotate(${angle} ${label.x} ${label.y})`} style={{ overflow: 'visible' }}
        >
          <div className="clue-edge-caption" data-testid="edge-label-text">
            {edge.label && <span title={edge.label}>{thread === 'conflict' && <i aria-hidden="true">×</i>}{edge.label}</span>}
            {analyze && <button type="button" data-clue-analyze="true" data-testid="edge-inline-analyze"
              onMouseDown={(ev) => ev.stopPropagation()} onDoubleClick={(ev) => ev.stopPropagation()}
            >{biText('AI 分析关联', 'Analyze link', locale)}</button>}
          </div>
        </foreignObject>
      )}
    </g>
  );
});

export function ClueBendGrip({ edge, from, to, onDown }: {
  edge: BoardEdge; from: BoardItem; to: BoardItem; onDown: React.MouseEventHandler<SVGSVGElement>;
}) {
  const { locale } = useLocale();
  const { label } = clueCurve(cluePin(from), cluePin(to), edge.id, edge.meta?.clueBend);
  return (
    <svg className="pb-edges clue-grip-layer" width="1" height="1" overflow="visible" onMouseDown={onDown} onDoubleClick={(event) => event.stopPropagation()}>
      <g className="clue-bend-grip" data-clue-edge={edge.id} transform={`translate(${label.x} ${label.y})`}>
        <line x1="0" y1={edge.label ? 10 : 0} x2="0" y2="24" />
        <circle cx="0" cy="23" r="12" className="clue-bend-hit" data-testid="clue-bend-grip">
          <title>{biText('拖动调整弧度', 'Drag to adjust the thread', locale)}</title>
        </circle>
        <circle cx="0" cy="23" r="7" className="clue-bend-knob" />
        <circle cx="0" cy="23" r="2" className="clue-bend-dot" />
      </g>
    </svg>
  );
}

export function ClueEvidenceCard({ item, file, kb, number, children, evidence, state, onOpen, onInspect }: {
  item: BoardItem; file?: FileRow; kb?: KbCard; number: number; children?: React.ReactNode; evidence?: BoardEvidence;
  state?: string; onOpen?: () => void; onInspect?: () => void;
}) {
  const { locale } = useLocale();
  const tag = clueFileTag(item, file);
  const knowledge = item.type === 'knowledge';
  const extract = item.meta?.clueExtract;
  const cite = extract?.clues[0];
  const name = knowledge ? kb?.question ?? item.text : file?.name ?? item.fileName;
  const missing = knowledge ? !kb || kb.missing : !file || state === 'missing';
  const warning = missing
    ? biText('出处缺失', 'Source missing', locale)
    : kb?.stale ? biText('可能过期', 'Possibly stale', locale) : state === 'offline' ? biText('离线', 'Offline', locale) : '';
  return (
    <div className="clue-evidence" title={knowledge ? name : file?.path ?? item.filePath}>
      <div className="clue-badges">
        <span>{biText('证物', 'Evidence', locale)} {clueNumber(number)}</span>
        <span>{extract ? clueDocLabel(extract.docType) : tag}</span>
      </div>
      <div className="clue-filename" data-testid={knowledge ? 'kbcard-question' : undefined}>{knowledge ? name : <FileLabel name={name} />}</div>
      {children}
      {(cite || evidence || kb?.excerpt) && <blockquote className="clue-quote" title={cite?.snippet ?? evidence?.snippet ?? kb?.excerpt}>
        {extract ? extract.clues.slice(0, 2).map((fact) => fact.snippet).join('\n') : evidence?.snippet ?? kb?.excerpt}
      </blockquote>}
      <div className="clue-source">
        {cite && onInspect ? <button type="button" title={clueLocation(cite)} data-testid="clue-card-sources" onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onInspect(); }}>
          <span>{biText('要点与分析', 'This file’s analysis', locale)} ↗</span>
          {extract!.clues.length > 1 && <small>{biText(`${extract!.clues.length} 条`, `${extract!.clues.length} clues`, locale)}</small>}
        </button> : evidence && (onOpen ? (
          <button type="button" onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); onOpen(); }}
            title={biText('在文件详情中查看原文', 'View the source in file details', locale)}
          >{biText(`提取文字第 ${evidence.line} 行 ↗`, `Indexed text, line ${evidence.line} ↗`, locale)}</button>
        ) : <span>{biText(`提取文字第 ${evidence.line} 行`, `Indexed text, line ${evidence.line}`, locale)}</span>)}
        {warning && <span className="clue-warning">{warning}</span>}
      </div>
    </div>
  );
}

export function ClueLegend({ showRejected, onShowRejected, count }: {
  showRejected: boolean; onShowRejected: (show: boolean) => void; count: number;
}) {
  const { locale } = useLocale();
  const labels = {
    normal: biText('推理关联', 'Reasoning link', locale),
    conflict: biText('矛盾冲突', 'Conflicting evidence', locale),
    pending: biText('AI 建议 · 待确认', 'AI suggestion · pending', locale),
    contrast: biText('对比或前置条件', 'Contrast or prerequisite', locale),
    synthesis: biText('综合线', 'Synthesis', locale),
  };
  return (
    <details className="clue-legend" onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <summary>{biText('连线图例', 'Thread legend', locale)}</summary>
      <ul>{Object.entries(CLUE_THREADS).map(([kind, style]) => (
        <li key={kind}>
          <svg width="39" height="8" aria-hidden="true">
            <path d="M 2 4 H 37" stroke={style.ink} strokeWidth={style.width} strokeDasharray={style.dash.join(' ') || undefined} strokeLinecap="round" />
          </svg>
          {labels[kind as keyof typeof labels]}
        </li>
      ))}</ul>
      {!!count && <label className="clue-legend-rejected">
        <input type="checkbox" checked={showRejected} onChange={(e) => onShowRejected(e.target.checked)} />
        {biText(`已驳回连线（${count}）`, `Rejected threads (${count})`, locale)}
      </label>}
    </details>
  );
}
