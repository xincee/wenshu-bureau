import React, { memo } from 'react';
import type { BoardEdge, BoardEvidence, BoardItem, KbCard } from '../core/projects';
import type { FileRow } from '../core/store';
import { clueCurve, clueFileTag, clueNumber, cluePin, clueThread, CLUE_THREADS } from './clue-appearance';
import { biText, useLocale } from './i18n';
import { CLUE } from './snapshot-colors';

export function ClueDefs() {
  return (
    <>
      <filter id="clue-thread-shadow" x="-35%" y="-65%" width="170%" height="230%">
        <feDropShadow dx="0" dy="2" stdDeviation="1.3" floodOpacity=".55" />
      </filter>
      {Object.entries(CLUE_THREADS).map(([kind, style]) => (
        <marker key={kind} id={`clue-arrow-${kind}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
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
  const { d, label, angle } = clueCurve(cluePin(from), cluePin(to), edge.id);
  const thread = clueThread(edge);
  const { ink, width, dash } = CLUE_THREADS[thread];
  const marker = `url(#clue-arrow-${thread})`;
  return (
    <g className={`pb-edge clue-thread ${selected ? 'on' : ''} ${dimmed ? 'dimmed' : ''}`}
      data-testid="board-edge" data-edge-kind={edge.kind ?? 'normal'} data-clue-edge={edge.id} data-thread={thread}
    >
      <path d={d} className="pb-edge-hit" fill="none" />
      <path d={d} className="clue-string" fill="none" stroke={ink} strokeWidth={selected ? width + 1.5 : width}
        strokeDasharray={dash.join(' ') || undefined} markerEnd={edge.arrow !== 'none' ? marker : undefined} markerStart={edge.arrow === 'both' ? marker : undefined} />
      {!dash.length && <path d={d} className="clue-string-sheen" transform="translate(0,-.7)" />}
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

export function ClueEvidenceCard({ item, file, kb, number, children, evidence, state, onOpen }: {
  item: BoardItem; file?: FileRow; kb?: KbCard; number: number; children?: React.ReactNode; evidence?: BoardEvidence;
  state?: string; onOpen?: () => void;
}) {
  const { locale } = useLocale();
  const tag = clueFileTag(item, file);
  const knowledge = item.type === 'knowledge';
  const name = knowledge ? kb?.question ?? item.text : file?.name ?? item.fileName;
  const missing = knowledge ? !kb || kb.missing : !file || state === 'missing';
  const warning = missing
    ? biText('出处缺失', 'Source missing', locale)
    : kb?.stale ? biText('可能过期', 'Possibly stale', locale) : state === 'offline' ? biText('离线', 'Offline', locale) : '';
  return (
    <div className="clue-evidence" title={knowledge ? name : file?.path ?? item.filePath}>
      <div className="clue-badges">
        <span>{biText('证物', 'Evidence', locale)} {clueNumber(number)}</span>
        <span style={{ background: tag.ink }}>{tag.label}</span>
      </div>
      <div className="clue-filename" data-testid={knowledge ? 'kbcard-question' : undefined}>{name}</div>
      {children}
      {(evidence || kb?.excerpt) && <blockquote className="clue-quote" title={evidence?.snippet ?? kb?.excerpt}>{evidence?.snippet ?? kb?.excerpt}</blockquote>}
      <div className="clue-source">
        {evidence && (onOpen ? (
          <button type="button" onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); onOpen(); }}
            title={biText('在文件详情中查看原文', 'View the source in file details', locale)}
          >{biText(`原文第 ${evidence.line} 行 ↗`, `Source line ${evidence.line} ↗`, locale)}</button>
        ) : <span>{biText(`原文第 ${evidence.line} 行`, `Source line ${evidence.line}`, locale)}</span>)}
        {warning && <span className="clue-warning">{warning}</span>}
      </div>
    </div>
  );
}

export function ClueLegend() {
  const { locale } = useLocale();
  const labels = {
    normal: biText('推理关联', 'Reasoning link', locale),
    conflict: biText('矛盾冲突', 'Conflicting evidence', locale),
    pending: biText('AI 建议 · 待确认', 'AI suggestion · pending', locale),
    contrast: biText('对比或前置条件', 'Contrast or prerequisite', locale),
    synthesis: biText('综合线', 'Synthesis', locale),
  };
  return (
    <details className="clue-legend" open onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <summary>{biText('连线图例', 'Thread legend', locale)}</summary>
      <ul>{Object.entries(CLUE_THREADS).map(([kind, style]) => (
        <li key={kind}>
          <svg width="39" height="8" aria-hidden="true">
            <path d="M 2 4 H 37" stroke={style.ink} strokeWidth={style.width} strokeDasharray={style.dash.join(' ') || undefined} strokeLinecap="round" />
          </svg>
          {labels[kind as keyof typeof labels]}
        </li>
      ))}</ul>
    </details>
  );
}
