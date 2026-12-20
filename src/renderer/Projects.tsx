import {OrderCard,OrderDecisionDesk,useFulfillment} from './OrderDecision';
import {ComparisonCard,ComparisonDialog} from './BoardComparison';
import {canCompare,comparisonState,chosen,type CompareAction} from '../core/board-comparison';
import {needsDecision} from '../core/order-decision';
import { Folio } from './BureauArt';
import {Attendance} from './Attendance';
import {revisionQueue,revisionRun,refreshRevisionTasks} from '../core/report-revision';
import {checkRisks} from '../core/risk-facts';
import {sha256Hex as reviewDigest} from '../core/projects';
import { indexChanged, sourceImpacts } from '../core/lattice-impact';
import type { FileTextInfo } from '../core/content';
import { citedDates, type FindingQuote } from '../core/lattice-evidence';
import { quotedMetrics, metricExcerpt, metricHints } from '../core/analysis-metrics';
import { ExportModal } from './ExportModal';
import { FileLabel } from './FileLabel';
import { CheckOverview } from './CheckOverview';
import {LatticeDialog} from './LatticeDialog';
import { reviewedSummary } from '../core/lattice-coverage';
import {localFileLabels} from './fileChanges';
import {useRiskDeadlines} from './useRiskDeadlines';
import {followRisks} from '../core/risk-tasks';
import {visualSources,visualSourceEdges,findingLinks,analysisLink,matchesReportText,arrange,addReport,addCheckTasks,checkTasks,readSnapshot,type Report} from '../core/lattice';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  api, fmtDate, fmtSize, isDerivedCardStale, thumbUrl,
  type AppState, type BoardData, type BoardEdge, type BoardItem, type BoardItemMeta,
  type DiscoverySuggestion, type EdgeKind, type FileRow, type KbCard, type KbEntry,
  type KbPrefill, type ProjectRec, type Viewport,
} from './api';
import { CARD_H, CARD_W, frameOf, KB_CARD_H, KB_CARD_W, MAX_CLUE_BEND, type BoardSkin, type BoardEvidence, type ClueBend } from '../core/projects';
import { OWNER_LABEL } from '../core/knowledge';
import { AiModal } from './Ai';
import { BoardDiscoverPanel, BoardHarvestModal, BoardPerspectiveDialog } from './BoardAiModals';
import { ClueBendGrip, ClueDefs, ClueEdge, ClueEvidenceCard, ClueLegend } from './ClueBoard';
import { ClueComparison } from './ClueComparison';
import { ClueCharts, ClueNoteGroups, clueLocation } from './ClueCharts';
import { ClueDecision, ClueDocumentReview, ClueOptions, ClueThreadReview } from './ClueReview';
import { DecisionReasoningPanel, DecisionWorkbench, PremiseEditor } from './DecisionWorkbench';
import { DecisionLifecycle } from './DecisionLifecycle';
import { cleanConflictTask, openConflicts, premiseAlerts, type ConflictTask, type Decision, type DecisionAction, type DecisionPremise } from '../core/decision';
import { ymd } from '../core/calendar';
import { applyClueBatch, clueCharts, clueNoteGroups, clueNotesToAdd } from '../core/clue-layout';
import { clueFingerprint, type ClueExtract, type ClueFact, type ClueJobState, type ClueQuote, type ClueRole } from '../core/clue-types';
import type { ClueConfiguration } from './api';
import { clueBounds, clueCardAngle, clueCurve, clueNumber, cluePin, clueTape } from './clue-appearance';
import { renderClueSnapshot } from './clue-snapshot';
import { canDrop, DRAG_MIME, idsFromDrop, kbIdsFromDrop, setDragIds, setDragKb } from './dnd';
import { Thumb } from './Grid';
import { biText, useLocale } from './i18n';
import { NoteEditor } from './Notes';
import { CLUE, PAPER } from './snapshot-colors';
import { attempt, catColor, confirmDialog, Icon, Modal, openContextMenu, promptDialog, toast } from './ui';

/**
 * v0.3 项目画布: a free-form board. Cards reference library files (never copied or moved); notes, text labels, frames
 * (groups) and connectors are the project's own. Every change autosaves; Ctrl+Z / Ctrl+Y undo and redo.
 *
 * v0.5: cards can go into the knowledge base (「加入知识库」 opens the usual knowledge editor, filled in from the
 * cards), and knowledge entries can sit on the canvas as knowledge cards that open the entry when clicked.
 */

/** What the canvas needs from the app to talk to the knowledge base. */
export interface BoardKb {
  /** Open the knowledge editor with this content; `onSaved` gets the new entry. */
  create: (prefill: KbPrefill & { from?: string }, onSaved: (e: KbEntry) => void) => void;
  /** Show a knowledge entry (without leaving the canvas). */
  open: (entryId: number) => void;
}

type Snap = { items: BoardItem[]; edges: BoardEdge[] };
type Tool = 'select' | 'hand' | 'note' | 'text' | 'frame' | 'link';

function bendThread(board: Snap, id: string, bend?: ClueBend): Snap {
  return { ...board, edges: board.edges.map((edge) => {
    if (edge.id !== id) return edge;
    const meta = { ...edge.meta };
    if (bend && (bend.x || bend.y)) meta.clueBend = bend;
    else delete meta.clueBend;
    return { ...edge, meta: Object.keys(meta).length ? meta : null };
  }) };
}

// On screen the note and group colours are theme variables; the exported picture uses the fixed PAPER colours.
const NOTE_COLORS: Record<string, string> = Object.fromEntries(['yellow', 'green', 'blue', 'pink', 'purple', 'gray', 'ai'].map((c) => [c, `var(--note-${c})`]));
const FRAME_COLORS: Record<string, string> = Object.fromEntries(['gray', 'blue', 'green', 'yellow', 'pink'].map((c) => [c, `var(--frame-${c})`]));
const COLOR_LABEL: Record<string, string> = { yellow: '黄', green: '绿', blue: '蓝', pink: '粉', purple: '紫', gray: '灰' };
let seq = 0;
const newId = (p: string) => `${p}${Date.now().toString(36)}${(seq++ % 1296).toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;
const clone = (s: Snap): Snap => ({
  items: s.items.map((i) => ({
    ...i,
    meta: i.meta
      ? {
          ...i.meta,
          points: i.meta.points ? [...i.meta.points] : undefined,
          sourceItemIds: i.meta.sourceItemIds ? [...i.meta.sourceItemIds] : undefined,
        }
      : i.meta,
  })),
  edges: s.edges.map((e) => ({ ...e, meta: e.meta ? { ...e.meta } : e.meta })),
});
const center = (i: BoardItem) => ({ x: i.x + i.w / 2, y: i.y + i.h / 2 });

/** Point where the segment from the centre of `r` towards `to` leaves the rectangle. */
function edgePoint(r: BoardItem, to: { x: number; y: number }) {
  const c = center(r);
  const dx = to.x - c.x;
  const dy = to.y - c.y;
  if (!dx && !dy) return c;
  const sx = dx ? r.w / 2 / Math.abs(dx) : Infinity;
  const sy = dy ? r.h / 2 / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return { x: c.x + dx * s, y: c.y + dy * s };
}

function synthPath(p1: { x: number; y: number }, p2: { x: number; y: number }) {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  if (Math.abs(dy) > Math.abs(dx) * 1.35) {
    const cy = p1.y + dy * 0.55;
    return `M ${p1.x} ${p1.y} C ${p1.x} ${cy}, ${p2.x} ${cy}, ${p2.x} ${p2.y}`;
  }
  const cx = p1.x + dx * 0.55;
  return `M ${p1.x} ${p1.y} C ${cx} ${p1.y}, ${cx} ${p2.y}, ${p2.x} ${p2.y}`;
}

function bbox(items: BoardItem[]) {
  const x1 = Math.min(...items.map((i) => i.x));
  const y1 = Math.min(...items.map((i) => i.y));
  const x2 = Math.max(...items.map((i) => i.x + i.w));
  const y2 = Math.max(...items.map((i) => i.y + i.h));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export function ProjectView({ projectId, state, dataVersion, onChanged, onSelect, onOpenProject, onDeleted, highlightItem, kb }: {
  projectId: number; state: AppState; dataVersion: number; onChanged: () => void; onSelect: (fileId: number) => void; onDeleted: () => void; highlightItem?: string | null; kb?: BoardKb;
  onOpenProject: (id: number) => void;
}) {
  const { locale } = useLocale();
  const [project, setProject] = useState<ProjectRec | null>(null);
  const [skinBusy, setSkinBusy] = useState(false);
  const [tab, setTab] = useState<'canvas' | 'note' | 'files'>('canvas');
  const [exporting, setExporting] = useState(false);
  const [ai, setAi] = useState<null | 'ask' | 'summary'>(null);
  const boardApi = useRef<{ addNote: (text: string, color?: string) => void; snapshot: () => Promise<string | null>; flush: () => Promise<void> } | null>(null);
  const load = useCallback(async () => setProject(await api.getProject(projectId)), [projectId]);
  useEffect(() => {
    setTab('canvas');
    void load();
  }, [projectId]);
  useEffect(() => {
    if (dataVersion) void load();
  }, [dataVersion]);
  if (!project) return <div className="page"><div className="muted">加载中…</div></div>;
  const archived = project.status === 'archived';
  const closed = project.decisionClosedAt !== undefined;
  const rename = async () => {
    const n = await promptDialog('项目名称', '名称', project.name);
    if (n && n !== project.name) await attempt(async () => { setProject(await api.updateProject(project.id, { name: n })); onChanged(); }, '已改名');
  };
  const describe = async () => {
    const d = await promptDialog('项目说明', '一句话说明（客户、订单号、时间…）', project.description);
    if (d !== null) await attempt(async () => { setProject(await api.updateProject(project.id, { description: d })); onChanged(); });
  };
  return (
    <div className="project" data-testid="project-view">
      <div className="project-head">
        <div className="project-title">
          <h2 onDoubleClick={rename} title="双击改名" data-testid="project-name">{project.name}</h2>
          {archived && <span className="mini-badge off">已归档</span>}
          {closed && <span className="mini-badge off" data-testid="decision-closed">{biText('已结案', 'Case closed', locale)}</span>}
          <button className="link muted" onClick={describe}>{project.description || '+ 添加说明'}</button>
        </div>
        <div className="tabs project-tabs">
          <button className={tab === 'canvas' ? 'on' : ''} onClick={() => setTab('canvas')} data-testid="ptab-canvas"><Icon name="board" size={14} /> 画布</button>
          <button className={tab === 'note' ? 'on' : ''} onClick={async () => { await boardApi.current?.flush(); setTab('note'); }} data-testid="ptab-note"><Icon name="note" size={14} /> 笔记</button>
          <button className={tab === 'files' ? 'on' : ''} onClick={async () => { await boardApi.current?.flush(); setTab('files'); }} data-testid="ptab-files"><Icon name="list" size={14} /> 文件清单（{project.fileCount}）</button>
        </div>
        {tab === 'canvas' && (
          <select className="input input-xs board-skin" data-testid="board-skin" value={project.boardSkin} disabled={skinBusy}
            aria-label={biText('画布外观', 'Board appearance', locale)}
            onChange={async (event) => {
              const boardSkin = event.currentTarget.value as BoardSkin;
              setSkinBusy(true);
              try {
                const updated = await attempt(() => api.updateProject(project.id, { boardSkin }));
                if (updated) setProject((current) => current?.id === updated.id ? { ...current, boardSkin: updated.boardSkin } : current);
              } finally {
                setSkinBusy(false);
              }
            }}>
            <option value="standard">{biText('标准画布', 'Standard canvas', locale)}</option>
            <option value="clue">{biText('线索墙', 'Clue wall', locale)}</option>
          </select>
        )}
        <div className="spacer" />
        {state.ai.enabled && !closed && (
          <>
            <button className="btn btn-sm" onClick={async () => { await boardApi.current?.flush(); setAi('ask'); }} data-testid="project-ai"><Icon name="ai" size={14} /> 问 AI</button>
            <button className="btn btn-sm" onClick={async () => { await boardApi.current?.flush(); setAi('summary'); }} data-testid="project-ai-summary">AI 总结</button>
          </>
        )}
        <button className="btn btn-sm" onClick={async () => { await boardApi.current?.flush(); setExporting(true); }} data-testid="project-export"><Icon name="word" size={14} /> 导出 Word</button>
        <button className="icon-btn" title="更多" data-testid="project-more" onClick={(e) => openContextMenu(e, [
          { label: '改名', onClick: rename },
          { label: archived ? '恢复（取消归档）' : '归档（从侧边栏收起）', testid: 'project-archive', onClick: () => attempt(async () => { setProject(await api.archiveProject(project.id, !archived)); onChanged(); }, archived ? '已恢复' : '已归档，可在侧边栏「已归档」里找到') },
          { label: '', sep: true, onClick: () => {} },
          { label: '删除项目…', testid: 'project-delete', onClick: async () => {
            if (await confirmDialog('删除项目', <p>删除「{project.name}」的画布和笔记？<br />画布上引用的文件<b>不会</b>被删除或移动。</p>, '删除项目', true)) {
              await attempt(() => api.deleteProject(project.id), '项目已删除');
              onDeleted();
            }
          } },
        ])}>⋯</button>
      </div>
      {tab === 'canvas' && <BoardCanvas key={project.id} projectId={project.id} skin={project.boardSkin} archived={archived} closed={closed}
        state={state} dataVersion={dataVersion} onSelect={onSelect} onOpenProject={onOpenProject} onChanged={() => { void load(); onChanged(); }} apiRef={boardApi} highlightItem={highlightItem} kb={kb} />}
      {tab === 'note' && <NoteEditor projectId={project.id} onSelect={onSelect} onChanged={() => { void load(); onChanged(); }} />}
      {tab === 'files' && <ProjectFiles projectId={project.id} state={state} onSelect={onSelect} />}
      {exporting && <ExportModal project={project} onClose={() => setExporting(false)} snapshot={() => boardApi.current?.snapshot() ?? renderSnapshotFor(project)} />}
      {ai && (
        <AiModal
          title={ai === 'summary' ? `AI 总结项目「${project.name}」` : `问 AI · 项目「${project.name}」`}
          target={{ projectId: project.id }}
          initialKind={ai === 'summary' ? 'summary' : 'ask'}
          kinds={['ask', 'summary']}
          onSelect={onSelect}
          onClose={() => setAi(null)}
          onSummary={async (text) => {
            if (tab !== 'canvas') setTab('canvas');
            setTimeout(() => {
              boardApi.current?.addNote(`AI 草稿（请核对）\n${text}`, 'ai');
              toast('已在画布上放了一张「AI 草稿」便签，可以改或删', 'ok');
            }, 60);
          }}
        />
      )}
    </div>
  );
}

// ================================================================================================ canvas

function QuoteList({ quotes, judgment, onPick, onClose }: {
  quotes: FindingQuote[];
  judgment: string;
  onPick: (quote: FindingQuote, trigger: HTMLButtonElement) => void;
  onClose: () => void;
}) {
  const groups = new Map<string, FindingQuote[]>();
  for (const quote of quotes) {
    const key = quote.ref + ' · ' + quote.direction + '引文';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(quote);
  }
  return <Modal title="查看引文" width={560} className="pb-quote-list" onClose={onClose}>
    <strong>{judgment}</strong>
    {Array.from(groups, ([label, rows], groupIndex) =>
      <section key={label} aria-label={label}>
        <h4>{label}（{rows.length}）</h4>
        {rows.map((q, i) => <button type="button" key={i} autoFocus={!groupIndex && !i}
          onClick={e => onPick(q, e.currentTarget)}>
          {q.quote}{q.reason && <small>{q.reason}，需核对</small>}
        </button>)}
      </section>)}
  </Modal>;
}

function BoardCanvas({ projectId, skin, archived, closed, state, dataVersion, onSelect, onOpenProject, onChanged, apiRef, highlightItem, kb }: {
  projectId: number; state: AppState; dataVersion: number; onSelect: (id: number) => void; onChanged: () => void;
  skin: BoardSkin; archived: boolean; closed: boolean; onOpenProject: (id: number) => void;
  apiRef: React.MutableRefObject<{ addNote: (text: string, color?: string) => void; snapshot: () => Promise<string | null>; flush: () => Promise<void> } | null>;
  highlightItem?: string | null; kb?: BoardKb;
}) {
  const clue = skin === 'clue';
  const [clueConfig, setClueConfig] = useState<ClueConfiguration | null>(null);
  const [clueJob, setClueJob] = useState<ClueJobState>({ status: 'idle', total: 0, completed: 0, failures: [] });
  const [cluePanel, setCluePanel] = useState<'charts' | 'comparison' | 'options' | 'decision' | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [decisionOpen, setDecisionOpen] = useState(false);
  const [lifecycleOpen, setLifecycleOpen] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const decisionRequest = useRef(false);
  const [premiseEditor, setPremiseEditor] = useState<string | null>(null);
  const [showRejected, setShowRejected] = useState(false);
  const readOnly = closed || !!decision?.verdict;
  const [clueThread, setClueThread] = useState<string | null>(null);
  const [clueDocument, setClueDocument] = useState<ClueExtract | null>(null);
  const [folderPending, setFolderPending] = useState<number[]>([]);
  const claimedClueBatch = useRef<number | undefined>(undefined);
  const reviewAfterClue = useRef<string | undefined>(undefined);
  const [board, setBoard] = useState<Snap>({ items: [], edges: [] });
  const [evidence, setEvidence] = useState<BoardData['evidence']>({});
  const [kbWarnings, setKbWarnings] = useState(new Map<string, string[]>());
  const [kbCards, setKbCards] = useState<Map<number, KbCard>>(new Map());
  const [kbDrawer, setKbDrawer] = useState(false);
  const [files, setFiles] = useState<Map<number, FileRow>>(new Map());
  const [textInfo,setTextInfo] = useState<Record<number,FileTextInfo>>({});
  const [textTrigger,setTextTrigger] = useState<HTMLButtonElement>();
  const [onlyProblems,setOnlyProblems] = useState(false);
  const [textPeek,setTextPeek] = useState<{id:string; original:Viewport; trigger:HTMLButtonElement}>();
  const [checkingText,setCheckingText] = useState(false);
  const [textNotice,setTextNotice] = useState('');
  const [fileState, setFileState] = useState<Record<number, string>>({});
  const [comparisonFiles,setComparisonFiles]=useState<Record<number,string>>({});
  const [vp, setVp] = useState<Viewport>({ x: 40, y: 40, zoom: 1 });
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [selEdge, setSelEdge] = useState<string | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const moreTools = useRef<HTMLButtonElement>(null);
  const [narrow,setNarrow] = useState(false);
  const [expandedTools,setExpandedTools] = useState(false);
  React.useLayoutEffect(() => {
    const bar = toolbarRef.current;
    if (!bar) return;
    const measure = () => {
      const compact = bar.clientWidth < 760;
      setNarrow(compact);
      if (!compact) setExpandedTools(false);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  },[]);
  const [showEmptyTools, setShowEmptyTools] = useState(false);
  const [tool, setTool] = useState<Tool>('select');
  const [edgeMode, setEdgeMode] = useState<EdgeKind>('normal');
  const [edgeFilter, setEdgeFilter] = useState<'all' | 'relation' | 'synthesis'>('all');
  const [chartPeek,setChartPeek] = useState<{target:string;source:string;ref:string;snapshot:string;original:Viewport;
    trigger:HTMLButtonElement;scroll:number;name:string}>();
  const [visual,setVisual] = useState<{id:string;ref:string;snapshot:string;button:HTMLButtonElement;kind:string;quote:string;fileLabel?:string}>();
  const [trace, setTrace] = useState<{ id: string; model: string; snapshot: string }>();
  const [focusChain, setFocusChain] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [box, setBox] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [linkDraft, setLinkDraft] = useState<{ from: string; x: number; y: number } | null>(null);
  const [saving, setSaving] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved');
  const [drawer, setDrawer] = useState(false);
  const [dropHot, setDropHot] = useState(false);
  const [locatingCheck,setLocatingCheck]=useState(false);
  const [attendance,setAttendance]=useState(false);
  const [showChecks, setShowChecks] = useState(false);
  const [orderIssues,setOrderIssues]=useState<Record<string,string>>({});
  const [orderFocus,setOrderFocus]=useState<string|null>(null);
  const [comparing,setComparing]=useState<{id:string;ids:string[]}>();
  const [comparisonsOpen,showComparisons]=useState(false);
  const [returnLink, setReturnLink] = useState<{ from: string; to: string }>();
  const [historyGrid,setHistoryGrid]=useState<{source:string;report:Report;citation?:FindingQuote;fromList?:boolean;trigger?:HTMLButtonElement;ref?:string;metric?:string;date?:string}|null>(null);
  const [reviewResult,setReviewResult]=useState<import('../core/pin-comparison').ReviewResult>();
  const [reviewKey,setReviewKey]=useState<string>();
  const [gridIds,setGridIds]=useState<string[]|null>(null);
  const [newFiles,setNewFiles] = useState<{ids:string[]; skipped:number}>();
  const [batchMode,setBatchMode] = useState<'ordinary'|'grid'>();
  const batchTrigger = useRef<HTMLButtonElement | null>(null);
  const layoutKey = 'lattice-auto-' + projectId;
  const [layoutMode, setLayoutMode] = useState(() => localStorage.getItem(layoutKey));
  const autoGrid = layoutMode === 'on';
  const changeLayout = (mode: string | null) => {
    if (mode === null) localStorage.removeItem(layoutKey);
    else localStorage.setItem(layoutKey, mode);
    setLayoutMode(mode);
  };
  const [harvestModal, setHarvestModal] = useState<null | { scopeKind: 'board' | 'frame' | 'selection' }>(null);
  const [perspModal, setPerspModal] = useState<
    | null
    | { kind: 'relation'; fromId: string; toId: string; edgeId?: string; defaultPerspective?: string; force?: boolean; title: string; subtitle: string }
    | { kind: 'synthesis'; sourceItemIds: string[]; existingCardId?: string; defaultPerspective?: string; force?: boolean; title: string; subtitle: string }
  >(null);
  const [perspBusy, setPerspBusy] = useState(false);
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [discoverBusy, setDiscoverBusy] = useState(false);
  const [discoverBusyId, setDiscoverBusyId] = useState<string | null>(null);
  const [discoverList, setDiscoverList] = useState<DiscoverySuggestion[]>([]);
  const [pendingResynthId, setPendingResynthId] = useState<string | null>(null);
  const [, force] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  type HistoryEntry = { board: Snap; layout?: string | null };
  const hist = useRef<{ past: HistoryEntry[]; future: HistoryEntry[] }>({ past: [], future: [] });
  const boardRef = useRef(board);
  boardRef.current = board;
  const vpRef = useRef(vp);
  vpRef.current = vp;
  // A temporary file inspection must not replace the saved camera on autosave or unmount.
  const savedView = useRef(vp);
  savedView.current = chartPeek?.original ?? textPeek?.original ?? vp;
  const returnToChart = () => {
    if (!chartPeek) return;
    setVp(chartPeek.original);
    setChartPeek(undefined);
    const pane = chartPeek.trigger.closest('.pb-derived-body');
    if (pane) pane.scrollTop = chartPeek.scroll;
    chartPeek.trigger.focus({preventScroll:true});
  };
  const returnFromText = () => {
    if (!textPeek) return;
    setVp(textPeek.original);
    setTextPeek(undefined);
    textPeek.trigger.focus({preventScroll:true});
  };
  const edgeModeRef = useRef(edgeMode);
  edgeModeRef.current = edgeMode;
  const saveTimer = useRef<any>(null);
  const savePromise = useRef<Promise<void> | null>(null);
  const space = useRef(false);

  // ---------------------------------------------------------------- load / save
  const applyData = (b: BoardData) => {
    setComparisonFiles(b.comparisonFiles||b.fileState);
    setFiles(new Map(b.files.map((f) => [f.id, f])));
    setFileState(b.fileState);setOrderIssues(b.orderIssues||{}); setTextInfo(b.textInfo ?? {});
    setKbCards(new Map(b.kb.map((k) => [k.id, k])));
    setEvidence(b.evidence);
    setKbWarnings(new Map(Object.entries(b.knowledgeWarnings ?? {})));
    setBoard({ items: b.items, edges: b.edges });
  };
  const reload = async (keepView = true) => {
    const b = await api.getBoard(projectId);
    applyData(b);
    if (!keepView) {
      if (b.viewport) setVp(b.viewport);
      else setTimeout(() => fit(b.items), 0);
    }
    setLoaded(true);
  };
  const openBoard = () => {
    setLoadFailed(false);
    void reload(false).catch(() => setLoadFailed(true));
  };
  useEffect(() => {
    hist.current = { past: [], future: [] };
    setDiscoverOpen(false);
    setDiscoverList([]);
    setPendingResynthId(null);
    openBoard();
  }, [projectId]);
  useEffect(() => {
    if (!clue) return;
    let active = true;
    void api.getBoard(projectId).then((b) => { if (active) setEvidence(b.evidence); }).catch(() => {});
    void api.decisionGet(projectId).then((value) => { if (active) setDecision(value); }).catch(() => {});
    return () => { active = false; };
  }, [projectId, clue]);
  useEffect(() => {
    if (!clue) return;
    let active = true;
    void api.clueConfig(projectId).then((c) => { if (active) setClueConfig(c); }).catch(() => {});
    const poll = () => void api.clueJob(projectId).then((next) => {
      if (active) setClueJob((previous) =>
        previous.status === next.status && previous.total === next.total && previous.completed === next.completed &&
        previous.phase === next.phase && previous.failures.length === next.failures.length && previous.batch?.id === next.batch?.id &&
        (!next.batch || claimedClueBatch.current === next.batch.id)
          ? previous : next);
    }).catch(() => {});
    poll();
    const interval = setInterval(poll, 900);
    const folders = () => void api.clueFolderPending(projectId).then((ids) => { if (active) setFolderPending(ids); }).catch(() => {});
    folders();
    const unsubscribe = window.suku.on((event) => { if (event.type === 'clue-new-files' && event.projectId === projectId) folders(); });
    return () => { active = false; clearInterval(interval); unsubscribe(); };
  }, [projectId, clue, state.ai.enabled]);
  useEffect(() => {
    // Library changes (renames, files gone): refresh card info without touching the history.
    // Cards added from elsewhere (detail panel「加到项目」) show up too, as long as nothing here is waiting to be saved.
    let active = true;
    if (dataVersion && loaded && saving === 'saved') {
      void api.getBoard(projectId).then((b) => {
        if (!active || saveTimer.current || drag.current?.t === 'bend') return;
        // (a knowledge entry deleted elsewhere also changes the cards: the links are gone)
        const links = (list: BoardItem[]) => list.map((i) => `${i.id}:${i.kbId ?? ''}`).join(',');
        if (b.items.length !== boardRef.current.items.length || b.edges.length !== boardRef.current.edges.length || links(b.items) !== links(boardRef.current.items)) applyData(b);
        else { setKbWarnings(new Map(Object.entries(b.knowledgeWarnings ?? {}))); setFiles(new Map(b.files.map((f) => [f.id, f]))); setFileState(b.fileState);setComparisonFiles(b.comparisonFiles||b.fileState);setOrderIssues(b.orderIssues||{}); setTextInfo(b.textInfo ?? {}); setKbCards(new Map(b.kb.map((k) => [k.id, k]))); if (clue) setEvidence(b.evidence); }
      });
    }
    return () => { active = false; };
  }, [dataVersion, saving, loaded]);
  useEffect(()=>{
    if(clue||!loaded)return;
    let active=true,seq=0;
    const refreshDecisions=()=>{
      if(!boardRef.current.items.some(i=>i.meta?.comparison||i.meta?.orderDecision))return;
      const n=++seq;
      void api.getBoard(projectId).then(b=>{
        if(!active||seq!==n)return;
        setComparisonFiles(b.comparisonFiles||b.fileState);
        setOrderIssues(b.orderIssues||{});
        setFiles(new Map(b.files.map(f=>[f.id,f])));
        setFileState(b.fileState);
        setTextInfo(b.textInfo||{});
        setKbCards(new Map(b.kb.map(k=>[k.id,k])));
      }).catch(()=>{/* The save path independently checks the selected sources. */});
    };
    window.addEventListener('focus',refreshDecisions);
    return ()=>{active=false;window.removeEventListener('focus',refreshDecisions)};
  },[projectId,clue,loaded]);
  useEffect(() => {
    if (highlightItem && loaded) {
      const it = boardRef.current.items.find((i) => i.id === highlightItem);
      if (it) {
        setSel(new Set([it.id]));
        centerOn(it);
      }
    }
  }, [highlightItem, loaded]);

  const doSave = async () => {
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    setSaving('saving');
    const currentDrag = drag.current;
    const b = currentDrag?.t === 'bend' ? bendThread(boardRef.current, currentDrag.id, currentDrag.initial) : boardRef.current;
    const p = api.saveBoard(projectId, { items: b.items, edges: b.edges, viewport: savedView.current }).then(
      () => setSaving((s) => (s === 'saving' ? 'saved' : s)),
      (e) => {
        setSaving('error');
        toast(`画布保存失败：${e?.message ?? e}`, 'error');
      },
    );
    savePromise.current = p;
    await p;
    onChanged();
  };
  const scheduleSave = () => {
    setSaving('dirty');
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void doSave(), 600);
  };
  const flush = async () => {
    if (saveTimer.current) await doSave();
    else if (savePromise.current) await savePromise.current;
  };
  useEffect(() => () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      const b = boardRef.current;
      void api.saveBoard(projectId, { items: b.items, edges: b.edges, viewport: savedView.current });
    }
  }, [projectId]);
  // Viewport changes are saved quietly (no history entry).
  const vpTimer = useRef<any>(null);
  useEffect(() => {
    if (!loaded) return;
    clearTimeout(vpTimer.current);
    vpTimer.current = setTimeout(() => {
      if (!saveTimer.current) void api.saveViewport(projectId, savedView.current);
    }, 1200);
  }, [vp]);
  useEffect(() => () => clearTimeout(vpTimer.current), []);

  /** Apply a change: remember the previous board for undo, then autosave. */
  const commit = (next: Snap, before: Snap = boardRef.current, automatic = autoGrid, preference?: 'on' | 'off') => {
    if (!loaded || readOnly) return;
    if(automatic && !archived && (next.items.length!==before.items.length || next.edges!==before.edges ||
      next.items.some((it,i)=>it.text!==before.items[i]?.text))) next=arrange(next);
    const entry: HistoryEntry = { board: clone(before) };
    if (preference !== undefined && preference !== layoutMode) {
      entry.layout = layoutMode;
      changeLayout(preference);
    }
    hist.current.past.push(entry);
    if (hist.current.past.length > 100) hist.current.past.shift();
    hist.current.future = [];
    setBoard(next);
    boardRef.current = next;
    scheduleSave();
  };
  const travel = (direction: 'past' | 'future') => {
    if (readOnly) return;
    const target = hist.current[direction].pop();
    if (!target) {
      if (direction === 'past') toast('没有可以撤销的操作', 'info');
      return;
    }
    const current: HistoryEntry = { board: clone(boardRef.current) };
    if (target.layout !== undefined) {
      current.layout = localStorage.getItem(layoutKey);
      changeLayout(target.layout);
    }
    hist.current[direction === 'past' ? 'future' : 'past'].push(current);
    setBoard(target.board);
    boardRef.current = target.board;
    setSel(new Set());
    scheduleSave();
  };
  const undo = () => travel('past');
  const redo = () => travel('future');

  // ---------------------------------------------------------------- geometry
  const toWorld = (cx: number, cy: number) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: (cx - r.left - vpRef.current.x) / vpRef.current.zoom, y: (cy - r.top - vpRef.current.y) / vpRef.current.zoom };
  };
  const viewCenter = () => {
    const r = wrap.current!.getBoundingClientRect();
    return toWorld(r.left + r.width / 2, r.top + r.height / 2);
  };
  const fit = (items = boardRef.current.items) => {
    const el = wrap.current;
    if (!el) return;
    if (!items.length) return setVp({ x: 60, y: 60, zoom: 1 });
    const b = clue ? clueBounds(items, boardRef.current.edges) : bbox(items);
    const legend = clue ? el.querySelector<HTMLElement>('.clue-legend') : null;
    const bottomInset = clue ? Math.max(76, (legend?.offsetHeight ?? 0) + 29) : 40;
    const visibleHeight = el.clientHeight - bottomInset + 40;
    const zoom = Math.max(0.1, Math.min(1.25, Math.min((el.clientWidth - 80) / b.w, (visibleHeight - 80) / b.h)));
    const next={ zoom, x: (el.clientWidth - b.w * zoom) / 2 - b.x * zoom, y: (visibleHeight - b.h * zoom) / 2 - b.y * zoom };
    setVp(next);
    return next;
  };
  const centerOn = (it: BoardItem) => {
    const el = wrap.current;
    if (!el) return;
    const z = Math.max(vpRef.current.zoom, 0.8);
    const next={ zoom: z, x: el.clientWidth / 2 - (it.x + it.w / 2) * z, y: el.clientHeight / 2 - (it.y + it.h / 2) * z };
    setVp(next);
    return next;
  };
  const zoomAt = (factor: number, cx?: number, cy?: number) => {
    const el = wrap.current!;
    const r = el.getBoundingClientRect();
    const px = cx ?? r.left + r.width / 2;
    const py = cy ?? r.top + r.height / 2;
    const v = vpRef.current;
    const z = Math.max(0.1, Math.min(3, v.zoom * factor));
    const wx = (px - r.left - v.x) / v.zoom;
    const wy = (py - r.top - v.y) / v.zoom;
    setVp({ zoom: z, x: px - r.left - wx * z, y: py - r.top - wy * z });
  };
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('.pb-drawer, textarea')) return;
      const body = (e.target as HTMLElement).closest('[data-lattice] .pb-derived-body');
      if (!e.ctrlKey && body && body.scrollHeight > body.clientHeight) return;
      e.preventDefault();
      if (e.ctrlKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
      else setVp((v) => ({ ...v, x: v.x - e.deltaX }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // ---------------------------------------------------------------- item helpers
  const maxZ = () => boardRef.current.items.reduce((m, i) => Math.max(m, i.z), 0);
  const addItem = (type: BoardItem['type'], at: { x: number; y: number }, patch: Partial<BoardItem> = {}) => {
    const size = type === 'note' ? (clue ? { w: 264, h: 172 } : { w: 200, h: 160 })
      : type === 'text' ? { w: 240, h: 44 } : { w: 520, h: 360 };
    const it: BoardItem = {
      id: newId(type[0]), type, x: Math.round(at.x - (type === 'frame' ? 0 : size.w / 2)), y: Math.round(at.y - (type === 'frame' ? 0 : size.h / 2)), ...size,
      z: type === 'frame' ? -1 : maxZ() + 1, color: type === 'note' ? 'yellow' : type === 'frame' ? 'gray' : '', text: type === 'frame' ? '分组' : type === 'text' ? '文字' : '',
      fileId: null, fileName: '', filePath: '', kbId: null, ...patch,
    };
    commit({ ...boardRef.current, items: [...boardRef.current.items, it] });
    setSel(new Set([it.id]));
    setSelEdge(null);
    setEditing(type === 'frame' ? null : it.id);
    setTool('select');
    return it;
  };
  const deleteSel = () => {
    const ids = sel;
    if (selEdge && !ids.size) {
      commit({ ...boardRef.current, edges: boardRef.current.edges.filter((e) => e.id !== selEdge) });
      setSelEdge(null);
      return;
    }
    if (!ids.size) return;
    const b = boardRef.current;
    const n = b.items.filter((i) => ids.has(i.id)).length;
    const nf = b.items.filter((i) => ids.has(i.id) && i.type === 'file').length;
    commit({ items: b.items.filter((i) => !ids.has(i.id)), edges: b.edges.filter((e) => !ids.has(e.from) && !ids.has(e.to)) });
    setSel(new Set());
    toast(`已从画布移除 ${n} 个卡片${nf ? '（原文件没有动）' : ''}，Ctrl+Z 可撤销`, 'info');
  };
  const align = (how: 'left' | 'top' | 'cx' | 'cy' | 'dh' | 'dv') => {
    const b = boardRef.current;
    const chosen = b.items.filter((i) => sel.has(i.id));
    if (chosen.length < 2) return;
    const bb = bbox(chosen);
    const pos = new Map<string, { x: number; y: number }>();
    if (how === 'left') chosen.forEach((i) => pos.set(i.id, { x: bb.x, y: i.y }));
    if (how === 'top') chosen.forEach((i) => pos.set(i.id, { x: i.x, y: bb.y }));
    if (how === 'cx') chosen.forEach((i) => pos.set(i.id, { x: Math.round(bb.x + bb.w / 2 - i.w / 2), y: i.y }));
    if (how === 'cy') chosen.forEach((i) => pos.set(i.id, { x: i.x, y: Math.round(bb.y + bb.h / 2 - i.h / 2) }));
    if (how === 'dh' || how === 'dv') {
      const h = how === 'dh';
      const sorted = [...chosen].sort((a, c) => (h ? a.x - c.x : a.y - c.y));
      const total = sorted.reduce((s, i) => s + (h ? i.w : i.h), 0);
      const gap = ((h ? bb.w : bb.h) - total) / Math.max(1, sorted.length - 1);
      let at = h ? bb.x : bb.y;
      for (const i of sorted) {
        pos.set(i.id, h ? { x: Math.round(at), y: i.y } : { x: i.x, y: Math.round(at) });
        at += (h ? i.w : i.h) + gap;
      }
    }
    commit({ ...b, items: b.items.map((i) => (pos.has(i.id) ? { ...i, ...pos.get(i.id)! } : i)) });
  };
  const group = () => {
    const b = boardRef.current;
    const chosen = b.items.filter((i) => sel.has(i.id) && i.type !== 'frame');
    if (!chosen.length) return;
    const bb = bbox(chosen);
    const pad = 28;
    const fr: BoardItem = { id: newId('g'), type: 'frame', x: bb.x - pad, y: bb.y - pad - 18, w: bb.w + pad * 2, h: bb.h + pad * 2 + 18, z: Math.min(...b.items.map((i) => i.z)) - 1, color: 'blue', text: '新分组', fileId: null, fileName: '', filePath: '', kbId: null };
    commit({ ...b, items: [...b.items, fr] });
    setSel(new Set([fr.id]));
    setEditing(fr.id);
  };
  const setColor = (color: string) => {
    const b = boardRef.current;
    commit({ ...b, items: b.items.map((i) => (sel.has(i.id) && (i.type === 'note' || i.type === 'frame') ? { ...i, color } : i)) });
  };
  const setText = (id: string, text: string) => {
    const b = boardRef.current;
    const it = b.items.find((i) => i.id === id);
    if (!it || it.text === text) return;
    commit({ ...b, items: b.items.map((i) => (i.id === id ? { ...i, text } : i)) });
  };
  const addFiles = async (ids: number[], at?: { x: number; y: number }) => {
    if (!ids.length || readOnly) return;
    setNewFiles(undefined);
    await flush();
    const before = clone(boardRef.current);
    const r = await attempt(() => api.addToProject(projectId, ids, at ? { x: Math.round(at.x), y: Math.round(at.y) } : undefined));
    if (!r) return;
    if (r.added) {
      hist.current.past.push({ board: before });
      hist.current.future = [];
      await reload();
      setSel(new Set(r.itemIds));
      setSelEdge(null);
      if (!clue && !archived) {
        setNewFiles({ids:r.itemIds,skipped:r.skipped});
        setTrace(undefined);
      }
      onChanged();
      if (clue) void api.clueFolderPending(projectId).then(setFolderPending).catch(() => {});
      if (clue && clueConfig?.available) {
        reviewAfterClue.current = r.itemIds.length === 1 ? r.itemIds[0] : undefined;
        void attempt(async () => setClueJob(await api.clueRun(projectId, r.itemIds, r.itemIds)));
      }
    }
    if (clue || !r.added) toast(r.added ? `已加到画布：${r.added} 个文件${r.skipped ? `（${r.skipped} 个已经在画布上）` : ''}` : '这些文件已经在画布上了', r.added ? 'ok' : 'info');
  };

  useEffect(() => {
    const batch = clueJob.batch;
    if (readOnly || !clue || !batch || !clueConfig || !loaded || saving !== 'saved' || claimedClueBatch.current === batch.id || drag.current) return;
    claimedClueBatch.current = batch.id;
    const current = boardRef.current;
    void (async () => {
      try {
        const latest = await api.getBoard(projectId);
        if (boardRef.current !== current || saveTimer.current || drag.current) { claimedClueBatch.current = undefined; return; }
        const known = new Set(current.items.map((i) => i.id));
        const items = [...current.items, ...latest.items.filter((i) => !known.has(i.id))];
        const newFiles = new Map(latest.files.map((f) => [f.id, f]));
        const next = applyClueBatch({ items, edges: current.edges }, batch, newFiles, () => newId('cl'),
          clueConfig.settings.autoConfirm, clueConfig.settings.autoNotes ? () => newId('cn') : undefined);
        setFiles(newFiles);
        setFileState(latest.fileState);
        commit(next, current);
        if (items.length && items.every((item) => !item.meta?.userFixed &&
          batch.cards.some((card) => card.fresh && card.itemId === item.id && card.x === item.x && card.y === item.y))) {
          setSel(new Set());
          fit(next.items);
        }
        const reviewId = reviewAfterClue.current;
        if (reviewId && batch.cards.some((card) => card.itemId === reviewId)) {
          reviewAfterClue.current = undefined;
          if (!cluePanel && !clueDocument) setClueDocument(next.items.find((item) => item.id === reviewId)?.meta?.clueExtract ?? null);
        }
        // The completion is acknowledged only after the usual board save has persisted it.
        await flush();
        const saved = await api.getBoard(projectId);
        const savedItems = new Map(saved.items.map((i) => [i.id, i]));
        const savedEdges = new Set(saved.edges.map((e) => e.id));
        if (next.edges.some((e) => e.id.startsWith('cl') && !savedEdges.has(e.id)) ||
          next.items.some((i) => (i.meta?.clueExtract || i.meta?.clueFact) &&
            (!savedItems.has(i.id) || savedItems.get(i.id)?.meta?.clueExtract?.fingerprint !== i.meta.clueExtract?.fingerprint))) {
          claimedClueBatch.current = undefined;
          return;
        }
        await api.clueAcknowledged(projectId, batch.id);
      } catch { claimedClueBatch.current = undefined; }
    })();
  }, [clue, clueJob, clueConfig, loaded, saving, readOnly]);

  const runClueAi = async (ids?: string[]) => {
    await flush();
    const state = await attempt(() => api.clueRun(projectId, ids));
    if (state) setClueJob(state);
  };

  const splitClueNotes = (facts: ClueFact[]) => {
    if (readOnly) return;
    const current = boardRef.current;
    const additions = clueNotesToAdd(current.items, facts, () => newId('cn'));
    setClueDocument(null);
    if (!additions.length) return;
    commit({ ...current, items: [...current.items, ...additions] });
    setSel(new Set(additions.map((n) => n.id)));
    centerOn(additions[0]);
  };

  const markClueEdges = (ids: string[], status: 'confirmed' | 'rejected' | 'todo', detail?: string | ConflictTask) => {
    const reason = status === 'rejected' && typeof detail === 'string' ? detail.trim() : undefined;
    const task = status === 'todo' ? cleanConflictTask(detail) : undefined;
    if ((status === 'rejected' && !reason) || (status === 'todo' && !task) || archived || readOnly) return;
    const wanted = new Set(ids);
    const current = boardRef.current;
    const conflicts = new Set(openConflicts(current).map((edge) => edge.id));
    commit({ ...current, edges: current.edges.map((edge) => wanted.has(edge.id) &&
      (conflicts.has(edge.id) || (!task && edge.meta?.status === 'suggested'))
      ? { ...edge, meta: { ...edge.meta, suggested: false, status, rejectReason: reason, conflictTask: task } } : edge) });
    setClueThread(null);
  };

  const setClueRole = (id: string, role: ClueRole) => {
    if (role === 'premise') { setPremiseEditor(id); return; }
    const b = boardRef.current;
    commit({ ...b, items: b.items.map((item) => item.id === id ? { ...item, meta: { ...item.meta, role, premise: undefined, userFixed: true } } : item) });
  };

  const savePremise = (id: string, premise: DecisionPremise | undefined) => {
    const b = boardRef.current;
    commit({ ...b, items: b.items.map((item) => item.id === id
      ? { ...item, meta: { ...item.meta, role: 'premise', premise, userFixed: true } } : item) });
    setPremiseEditor(null);
  };

  const changeScore = async (action: DecisionAction) => {
    if (decisionRequest.current || (archived || readOnly) && action.kind !== 'retrospective') return false;
    decisionRequest.current = true;
    setDecisionBusy(true);
    try {
      await flush();
      const next = await attempt(() => api.decisionChange(projectId, action));
      if (!next) return false;
      setDecision(next);
      if (action.kind === 'seal') {
        setEditing(null);
        setDrawer(false);
        setKbDrawer(false);
        setTool('select');
        await reload();
        setClueConfig(await api.clueConfig(projectId));
      }
      if (action.kind === 'start') await reload();
      if (action.kind === 'details' || action.kind === 'template' || action.kind === 'start' && action.templateId) {
        setClueConfig(await api.clueConfig(projectId));
      }
      onChanged();
      return true;
    } finally { decisionRequest.current = false; setDecisionBusy(false); }
  };
  const exportDecision = async () => {
    const file = await attempt(() => api.decisionExport(projectId));
    if (file) toast(biText('决策记录已导出', 'Decision record exported'), 'ok');
  };
  const recreateDecision = async () => {
    if (decisionRequest.current) return;
    const next = await attempt(() => api.decisionReopen(projectId));
    if (next) onOpenProject(next.id);
  };

  // ---------------------------------------------------------------- 知识库
  /** Knowledge cards for entries (from the drawer, a drop, or 「放到画布」). */
  const addKnowledge = async (ids: number[], at?: { x: number; y: number }) => {
    if (!ids.length || readOnly) return;
    await flush();
    const before = clone(boardRef.current);
    const r = await attempt(() => api.kbAddToProject(projectId, ids, at ? { x: Math.round(at.x), y: Math.round(at.y) } : undefined));
    if (!r) return;
    if (r.added) {
      hist.current.past.push({ board: before });
      hist.current.future = [];
      await reload();
      setSel(new Set(r.itemIds));
      onChanged();
    }
    toast(r.added ? `已放到画布：${r.added} 条知识${r.skipped ? `（${r.skipped} 条已经在画布上）` : ''}` : '这些知识已经在画布上了', r.added ? 'ok' : 'info');
  };
  /** The entry a card already belongs to (a knowledge card's own entry, or the entry made from a note / file card). */
  const linked = (it: BoardItem) => (it.kbId !== null ? kbCards.get(it.kbId) : undefined);
  /** 「加入知识库」 for these cards: the knowledge editor opens filled in; saving creates ONE entry and marks the cards. */
  const toKnowledge = async (ids: string[]) => {
    if (!kb) return;
    await flush();
    const pre = await attempt(() => api.kbFromCards(projectId, ids));
    if (!pre) return;
    if (!pre.itemIds.length) {
      if (pre.existing.length) kb.open(pre.existing[0].entryId);
      else toast('选中的卡片里没有可以加入知识库的内容（分组框不算）', 'info');
      return;
    }
    if (pre.existing.length) toast(`${pre.existing.reduce((n, x) => n + x.itemIds.length, 0)} 张卡片已经在知识库里，这次不重复加`, 'info');
    const marked = new Set(pre.itemIds);
    kb.create({ question: pre.question, answer: pre.answer, sources: pre.sources, from: `画布上的 ${pre.itemIds.length} 张卡片` }, (e) => {
      const b = boardRef.current;
      commit({ ...b, items: b.items.map((i) => (marked.has(i.id) ? { ...i, kbId: e.id } : i)) });
      setKbCards((m) => new Map(m).set(e.id, { id: e.id, question: e.question, excerpt: '', type: e.type, owner: e.owner, stale: e.stale, missing: e.missing, draft: e.status === 'draft' }));
      toast('已加入知识库，卡片上有了「知识」标记', 'ok');
      void flush().then(() => reload());
    });
  };
  /** Menu entries about the knowledge base for a set of cards. */
  const kbMenu = (ids: string[]) => {
    if (!kb) return [];
    const cards = boardRef.current.items.filter((i) => ids.includes(i.id) && i.type !== 'frame');
    if (!cards.length) return [];
    const have = cards.map(linked).filter((c): c is KbCard => !!c);
    const freshN = cards.filter((i) => !linked(i) && i.type !== 'knowledge').length;
    return [
      ...(freshN ? [{ label: cards.length > 1 ? `加入知识库（${freshN} 张卡片合成一条）` : '加入知识库', testid: 'card-to-kb', onClick: () => void toKnowledge(ids) }] : []),
      ...(have.length ? [{ label: `打开已有知识「${have[0].question.slice(0, 18)}${have[0].question.length > 18 ? '…' : ''}」`, testid: 'card-open-kb', onClick: () => kb.open(have[0].id) }] : []),
    ];
  };

  const onLinkCompleteRef = useRef<(fromId: string, toId: string) => void>(() => undefined);
  onLinkCompleteRef.current = (fromId, toId) => {
    const b = boardRef.current;
    const fromItem = b.items.find((i) => i.id === fromId);
    const toItem = b.items.find((i) => i.id === toId);
    if (!fromItem || !toItem) return;
    const mode = edgeModeRef.current;

    if (mode === 'normal') {
      if (!b.edges.some((x) => (x.from === fromId && x.to === toId) || (x.from === toId && x.to === fromId))) {
        const edge: BoardEdge = { id: newId('e'), from: fromId, to: toId, label: '', arrow: 'end', color: '', kind: 'normal' };
        commit({ ...b, edges: [...b.edges, edge] });
        setSelEdge(edge.id);
        setSel(new Set());
      }
      return;
    }

    if (fromItem.type === 'frame' || toItem.type === 'frame') {
      toast('分组框不能参与 AI 语义连线，请连接具体卡片', 'info');
      return;
    }

    if (mode === 'relation') {
      const existing = b.edges.find(
        (x) => (x.kind ?? 'normal') === 'relation' && ((x.from === fromId && x.to === toId) || (x.from === toId && x.to === fromId)),
      );
      let edgeId = existing?.id;
      if (!existing) {
        const edge: BoardEdge = {
          id: newId('e'),
          from: fromId,
          to: toId,
          label: '待分析',
          arrow: 'end',
          color: '',
          kind: 'relation',
          meta: { relationType: '' },
        };
        edgeId = edge.id;
        commit({ ...b, edges: [...b.edges, edge] });
      }
      setSelEdge(edgeId ?? null);
      setSel(new Set());
      setPerspModal({
        kind: 'relation',
        fromId,
        toId,
        edgeId,
        title: '两两关联分析',
        subtitle: `分析「${itemSummaryName(fromItem)}」与「${itemSummaryName(toItem)}」的关系，生成关联分析卡`,
      });
      return;
    }

    // mode === 'synthesis'
    const toIsSyn = toItem.meta?.derivedKind === 'synthesis';
    const fromIsSyn = fromItem.meta?.derivedKind === 'synthesis';
    if (toIsSyn || fromIsSyn) {
      const hub = toIsSyn ? toItem : fromItem;
      const src = toIsSyn ? fromItem : toItem;
      const curSources = hub.meta?.sourceItemIds ?? [];
      const nextSources = curSources.includes(src.id) ? curSources : [...curSources, src.id];
      const hasEdge = b.edges.some((x) => x.kind === 'synthesis' && x.from === src.id && x.to === hub.id);
      const nextEdge: BoardEdge | null = hasEdge
        ? null
        : {
            id: newId('s'),
            from: src.id,
            to: hub.id,
            label: '',
            arrow: 'end',
            color: '',
            kind: 'synthesis',
            meta: {
              groupId: hub.meta?.groupId,
              cardId: hub.id,
              perspective: hub.meta?.perspective,
            },
          };
      const nextItems = b.items.map((it) =>
        it.id === hub.id ? { ...it, meta: { ...(it.meta ?? {}), sourceItemIds: nextSources } } : it,
      );
      const nextEdges = nextEdge ? [...b.edges, nextEdge] : b.edges;
      commit({ items: nextItems, edges: nextEdges });
      setSel(new Set([hub.id]));
      setSelEdge(null);
      setPendingResynthId(hub.id);
      toast('已追加到综合洞察卡，点击卡片上的「重新综合」即可更新洞察', 'ok');
      return;
    }

    // Neither card is a synthesis card yet: create a golden synthesis edge (and trigger synthesis if one is a derived card).
    if (!b.edges.some((x) => x.kind === 'synthesis' && ((x.from === fromId && x.to === toId) || (x.from === toId && x.to === fromId)))) {
      const edge: BoardEdge = { id: newId('s'), from: fromId, to: toId, label: '', arrow: 'end', color: '', kind: 'synthesis' };
      commit({ ...b, edges: [...b.edges, edge] });
      setSelEdge(edge.id);
    }
    if (fromItem.meta?.derivedKind || toItem.meta?.derivedKind) {
      setPerspModal({
        kind: 'synthesis',
        sourceItemIds: [fromId, toId],
        title: '多点综合洞察',
        subtitle: '将选中的分析结果与其他卡片综合提炼为高阶洞察卡',
      });
    } else {
      toast('已画出金橙综合线；多选 3 张以上卡片点「生成综合卡」，或连向已有综合洞察卡', 'info');
    }
  };

  function itemSummaryName(it: BoardItem): string {
    if (it.type === 'file') return files.get(it.fileId ?? -1)?.name ?? (it.fileName || '文件卡');
    if (it.type === 'knowledge') return kbCards.get(it.kbId ?? -1)?.question ?? (it.text || '知识卡');
    return (it.text.split('\n')[0] || (it.meta?.derivedKind === 'synthesis' ? '综合洞察卡' : it.meta?.derivedKind === 'relation' ? '关联分析卡' : '便签')).slice(0, 22);
  }

  // ---------------------------------------------------------------- pointer interactions
  type Drag =
    | { t: 'pan'; sx: number; sy: number; vx: number; vy: number }
    | { t: 'box'; sx: number; sy: number; add: Set<string> }
    | { t: 'move'; sx: number; sy: number; start: Map<string, { x: number; y: number }>; before: Snap; moved: boolean; click?: string }
    | { t: 'resize'; id: string; sx: number; sy: number; w: number; h: number; before: Snap }
    | { t: 'bend'; id: string; sx: number; sy: number; initial?: ClueBend; moved: boolean; review: boolean }
    | { t: 'link'; from: string };
  const drag = useRef<Drag | null>(null);

  const onBgDown = (e: React.MouseEvent) => {
    if (e.button === 2) return;
    setEditing(null);
    const w = toWorld(e.clientX, e.clientY);
    if (e.button === 1 || tool === 'hand' || space.current) {
      drag.current = { t: 'pan', sx: e.clientX, sy: e.clientY, vx: vp.x, vy: vp.y };
      return;
    }
    if (tool === 'note' || tool === 'text' || tool === 'frame') {
      // Keep the focus in the new item's editor (the default mousedown would blur it right away).
      e.preventDefault();
      addItem(tool, w);
      return;
    }
    setSelEdge(null);
    const keep = e.shiftKey || e.ctrlKey ? new Set(sel) : new Set<string>();
    if (!e.shiftKey && !e.ctrlKey) setSel(new Set());
    drag.current = { t: 'box', sx: w.x, sy: w.y, add: keep };
    setBox({ x1: w.x, y1: w.y, x2: w.x, y2: w.y });
  };
  const onItemDown = (e: React.MouseEvent, it: BoardItem) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (editing === it.id) return;
    if (readOnly && tool !== 'hand' && !space.current) {
      setSel(new Set([it.id]));
      setSelEdge(null);
      if (it.fileId && files.has(it.fileId)) onSelect(it.fileId);
      if (it.type === 'knowledge') openKbCard.current(it.id);
      return;
    }
    // With the note / text / frame tool, a click on a card places the new item there (like on the empty canvas).
    if ((tool === 'note' || tool === 'text' || tool === 'frame') && !space.current) {
      e.preventDefault();
      setEditing(null);
      addItem(tool, toWorld(e.clientX, e.clientY));
      return;
    }
    if (tool === 'hand' || space.current) {
      drag.current = { t: 'pan', sx: e.clientX, sy: e.clientY, vx: vp.x, vy: vp.y };
      return;
    }
    if (tool === 'link') {
      drag.current = { t: 'link', from: it.id };
      const w = toWorld(e.clientX, e.clientY);
      setLinkDraft({ from: it.id, x: w.x, y: w.y });
      return;
    }
    setSelEdge(null);
    let next = new Set(sel);
    if (e.shiftKey || e.ctrlKey) {
      if (next.has(it.id)) next.delete(it.id);
      else next.add(it.id);
    } else if (!next.has(it.id)) next = new Set([it.id]);
    setSel(next);
    if (it.type === 'file' && it.fileId && files.has(it.fileId) && !e.shiftKey && !e.ctrlKey) onSelect(it.fileId);
    const b = boardRef.current;
    const moving = new Set([...next].filter((id) => b.items.some((x) => x.id === id)));
    // Moving a frame moves what is inside it.
    const frames = b.items.filter((x) => x.type === 'frame');
    for (const fr of b.items.filter((x) => moving.has(x.id) && x.type === 'frame')) {
      for (const x of b.items) if (!moving.has(x.id) && frameOf(x, frames)?.id === fr.id) moving.add(x.id);
    }
    const start = new Map(b.items.filter((x) => moving.has(x.id)).map((x) => [x.id, { x: x.x, y: x.y }]));
    const w = toWorld(e.clientX, e.clientY);
    // A plain click (no drag, no Shift / Ctrl) on a knowledge card opens the entry.
    drag.current = { t: 'move', sx: w.x, sy: w.y, start, before: clone(b), moved: false, click: it.type === 'knowledge' && !e.shiftKey && !e.ctrlKey ? it.id : undefined };
  };
  const onResizeDown = (e: React.MouseEvent, it: BoardItem) => {
    e.stopPropagation();
    const w = toWorld(e.clientX, e.clientY);
    drag.current = { t: 'resize', id: it.id, sx: w.x, sy: w.y, w: it.w, h: it.h, before: clone(boardRef.current) };
  };
  const onLinkHandleDown = (e: React.MouseEvent, it: BoardItem) => {
    e.stopPropagation();
    drag.current = { t: 'link', from: it.id };
    const w = toWorld(e.clientX, e.clientY);
    setLinkDraft({ from: it.id, x: w.x, y: w.y });
  };
  const onClueThreadDown = (event: React.MouseEvent<SVGSVGElement>) => {
    if (event.button !== 0 || tool !== 'select' || space.current) return;
    const id = (event.target as Element).closest('[data-clue-edge]')?.getAttribute('data-clue-edge');
    const edge = boardRef.current.edges.find((item) => item.id === id);
    if (!edge) return;
    event.stopPropagation();
    if (readOnly) {
      setSelEdge(edge.id);
      if (edge.meta?.quotes?.length || edge.meta?.relationType === '矛盾冲突') setClueThread(edge.id);
      return;
    }
    setEditing(null);
    setSelEdge(edge.id);
    setSel(new Set());
    const point = toWorld(event.clientX, event.clientY);
    const grip = (event.target as Element).closest('[data-testid="clue-bend-grip"]');
    drag.current = { t: 'bend', id: edge.id, sx: point.x, sy: point.y, initial: edge.meta?.clueBend,
      moved: false, review: !grip && edge.meta?.relationType === '矛盾冲突' };
  };
  const finishBend = (bend: Extract<Drag, { t: 'bend' }>, cancel = false) => {
    if (!bend.moved) return;
    const next = boardRef.current;
    const before = bendThread(next, bend.id, bend.initial);
    if (cancel) {
      boardRef.current = before;
      setBoard(before);
    } else {
      const value = next.edges.find((edge) => edge.id === bend.id)?.meta?.clueBend;
      if (value?.x !== bend.initial?.x || value?.y !== bend.initial?.y) commit(next, before, false);
    }
  };
  useEffect(() => {
    const move = (e: MouseEvent) => {
      const d = drag.current;
      if (!d) return;
      if (d.t === 'pan') {
        setVp((v) => ({ ...v, x: d.vx + e.clientX - d.sx, y: d.vy + e.clientY - d.sy }));
        return;
      }
      const w = toWorld(e.clientX, e.clientY);
      if (d.t === 'bend') {
        const dx = Math.round(w.x - d.sx);
        const dy = Math.round(w.y - d.sy);
        if (!d.moved && (Math.abs(dx) + Math.abs(dy)) * vpRef.current.zoom < 3) return;
        d.moved = true;
        const limit = (n: number) => Math.max(-MAX_CLUE_BEND, Math.min(MAX_CLUE_BEND, n));
        const next = bendThread(boardRef.current, d.id, { x: limit((d.initial?.x ?? 0) + dx), y: limit((d.initial?.y ?? 0) + dy) });
        boardRef.current = next;
        setBoard(next);
        return;
      }
      if (d.t === 'box') setBox({ x1: d.sx, y1: d.sy, x2: w.x, y2: w.y });
      if (d.t === 'move') {
        const dx = Math.round(w.x - d.sx);
        const dy = Math.round(w.y - d.sy);
        if (!d.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
        d.moved = true;
        const b = boardRef.current;
        const next = { ...b, items: b.items.map((i) => (d.start.has(i.id) ? { ...i, x: d.start.get(i.id)!.x + dx, y: d.start.get(i.id)!.y + dy } : i)) };
        boardRef.current = next;
        setBoard(next);
      }
      if (d.t === 'resize') {
        const b = boardRef.current;
        const next = { ...b, items: b.items.map((i) => (i.id === d.id ? { ...i, w: Math.max(60, Math.round(d.w + w.x - d.sx)), h: Math.max(32, Math.round(d.h + w.y - d.sy)) } : i)) };
        boardRef.current = next;
        setBoard(next);
      }
      if (d.t === 'link') setLinkDraft((l) => (l ? { ...l, x: w.x, y: w.y } : l));
    };
    const up = (e: MouseEvent) => {
      const d = drag.current;
      drag.current = null;
      if (!d) return;
      if (d.t === 'bend') {
        if (!d.moved && d.review) setClueThread(d.id);
        finishBend(d);
        return;
      }
      if (d.t === 'box') {
        setBox(null);
        const w = toWorld(e.clientX, e.clientY);
        const x1 = Math.min(d.sx, w.x);
        const x2 = Math.max(d.sx, w.x);
        const y1 = Math.min(d.sy, w.y);
        const y2 = Math.max(d.sy, w.y);
        if (x2 - x1 < 3 && y2 - y1 < 3) return;
        const hit = boardRef.current.items.filter((i) => i.x < x2 && i.x + i.w > x1 && i.y < y2 && i.y + i.h > y1 && (i.type !== 'frame' || (i.x >= x1 && i.x + i.w <= x2 && i.y >= y1 && i.y + i.h <= y2)));
        setSel(new Set([...d.add, ...hit.map((i) => i.id)]));
      }
      if (d.t === 'move' && d.moved) {
        const b = boardRef.current;
        const mark = wrap.current?.classList.contains('skin-clue');
        commit(mark ? { ...b, items: b.items.map((i) => d.start.has(i.id) ? { ...i, meta: { ...i.meta, userFixed: true } } : i) } : b, d.before);
      }
      if (d.t === 'move' && !d.moved && d.click) openKbCard.current(d.click);
      if (d.t === 'resize') commit(boardRef.current, d.before);
      if (d.t === 'link') {
        setLinkDraft(null);
        const target = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest('[data-item]')?.getAttribute('data-item');
        if (target && target !== d.from) onLinkCompleteRef.current(d.from, target);
        setTool('select');
      }
    };
    const blur = () => {
      const d = drag.current;
      if (d?.t !== 'bend') return;
      drag.current = null;
      finishBend(d);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      window.removeEventListener('blur', blur);
    };
  }, [projectId, loaded, readOnly, archived, layoutMode]);

  const openKbCard = useRef<(itemId: string) => void>(() => undefined);
  openKbCard.current = (itemId) => {
    const it = boardRef.current.items.find((i) => i.id === itemId);
    const c = it ? linked(it) : undefined;
    if (c) kb?.open(c.id);
    else if (it?.type === 'knowledge') toast('这条知识已经从知识库删除了，卡片只是留个记号。可以从画布移除它。', 'info');
  };

  // ---------------------------------------------------------------- keyboard
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (!loaded) return;
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (document.querySelector('.modal-mask, .palette-mask')) return;
      if (expandedTools && e.key === 'Escape' && toolbarRef.current?.contains(t) && moreTools.current) {
        setExpandedTools(false);
        moreTools.current.focus();
        e.preventDefault();
        return;
      }
      if (chartPeek && e.key === 'Escape' && !drag.current) {
        returnToChart();
        e.preventDefault();
        return;
      }
      if (visual && e.key === 'Escape' && !drag.current) {
        setVisual(undefined);
        e.preventDefault();
        return;
      }
      if (textPeek && e.key === 'Escape' && !drag.current) {
        returnFromText();
        e.preventDefault();
        return;
      }
      if (trace && e.key === 'Escape' && !drag.current) {
        setTrace(undefined);
        e.preventDefault();
        return;
      }
      const k = e.key.toLowerCase();
      if (e.key === ' ') {
        if (t.closest('button, summary, [role="button"]')) return;
        space.current = true;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (readOnly) {
        if (k === '0' || e.key === 'Home') fit();
        if (k === 'v' || k === 'h') setTool(k === 'h' ? 'hand' : 'select');
        if (e.key === 'Escape') { setSel(new Set()); setSelEdge(null); }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); undo(); return; }
      if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); e.stopPropagation(); redo(); return; }
      if ((e.ctrlKey || e.metaKey) && k === 'a') { e.preventDefault(); e.stopPropagation(); setSel(new Set(boardRef.current.items.map((i) => i.id))); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); deleteSel(); return; }
      if (e.key === 'Escape') {
        const currentDrag = drag.current;
        if (currentDrag?.t === 'bend') {
          drag.current = null;
          finishBend(currentDrag, true);
        }
        setSel(new Set()); setSelEdge(null); setTool('select'); return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tk: Record<string, Tool> = { v: 'select', h: 'hand', n: 'note', t: 'text', f: 'frame', l: 'link' };
      if (tk[k]) setTool(tk[k]);
      if (k === '0' || e.key === 'Home') fit();
    };
    const upk = (e: KeyboardEvent) => {
      if (e.key === ' ') space.current = false;
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', upk);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', upk);
    };
  });

  apiRef.current = {
    addNote: (raw, color = 'yellow') => {
      if (!loaded) { toast('看板尚未载入，请稍后再添加', 'info'); return; }
      if (readOnly) return;
      // AI answers cite files as [#id]: in a note that becomes the file's name.
      const text = raw.replace(/\[#(\d+)\]/g, (_m, id) => {
        const f = files.get(Number(id));
        return f ? `（见 ${f.name}）` : '';
      });
      const lines = Math.min(30, Math.ceil(text.length / 22) + text.split('\n').length);
      const w = 320;
      const h = Math.max(160, Math.min(560, 24 + lines * 19));
      // Next to everything already on the canvas, so it covers nothing.
      const cur = boardRef.current.items;
      const b = cur.length ? bbox(cur) : null;
      const c = b ? { x: b.x + b.w + 60 + w / 2, y: b.y + h / 2 } : viewCenter();
      const it = addItem('note', c, { text, color, w, h });
      setEditing(null);
      setTimeout(() => centerOn(it), 0);
    },
    snapshot: async () => {
      if (!clue) return renderSnapshot(boardRef.current, files);
      const b = await api.getBoard(projectId);
      return renderClueSnapshot(boardRef.current, files, b.kb, b.evidence, archived, clueConfig?.settings.groups, readOnly);
    },
    flush,
  };

  // ---------------------------------------------------------------- render
  const items = board.items;
  const orderCards=items.filter(it=>it.type==='note'&&it.meta?.orderDecision);
  const fulfillment=useFulfillment(orderCards);
  const comparisonCards=items.filter(it=>it.type==='note'&&it.meta?.comparison);
  const compareContext={items,files,kb:kbCards,state:comparisonFiles,textInfo};
  const compareStates=new Map(comparisonCards.map(i=>[i.id,comparisonState(i.meta!.comparison!,compareContext)]));
  const compareDue=comparisonCards.filter(i=>!['已决定','已达标','已跟进'].includes(compareStates.get(i.id)!)).length;
  const currentCompare=items.find(i=>i.id===comparing?.id);
  const locateCompare=(id:string)=>{
    const target=boardRef.current.items.find(i=>i.id===id);
    if(target){setComparing(undefined);showComparisons(false);setSelEdge(null);setSel(new Set([id]));centerOn(target)}
  };
  const applyReport=(report:Report,automatic:boolean,risks:import('../core/risk-facts').RiskCheck[])=>{
    const next = addReport(boardRef.current, report, () => newId('ge'));
    const reportId=next.items[next.items.length-1].id;
    const result=followRisks(next,reportId,risks,()=>newId('ge'));
    const balanceTasks=checkTasks(result.board,reportId,report).filter(t=>t.automatic && t.status==='待创建');
    const applied=balanceTasks.length?addCheckTasks(result.board,reportId,balanceTasks.map(t=>t.id),()=>newId('ge')):result.board;
    commit(applied, boardRef.current, automatic, automatic ? 'on' : 'off');
    const notices=[(balanceTasks.length+result.created) && '新增 '+(balanceTasks.length+result.created)+' 项核实任务',result.changed && result.changed+' 项风险变化'].filter(Boolean);
    toast(['已生成分析卡',...notices,'整批操作可撤销'].join('，'),'ok');
    return reportId;
  };
  const recordComparison=async(action:CompareAction)=>{
   if(!comparing||archived||readOnly||saving==='error')throw Error('请先检查当前看板是否已保存');
   const {id}=comparing;
   const initial=currentCompare?.meta?.comparison;
   const expected=initial?reviewDigest(JSON.stringify(initial)):'';
   if(saveTimer.current||saving==='saving')await flush();
   const {item,links}=await api.saveComparison({projectId,id,expected,action});
   const patch=(b:Snap)=>{
    const ids=new Set(b.items.map(i=>i.id));
    const updated=ids.has(item.id)?b.items.map(i=>i.id===item.id?{...i,meta:{...i.meta,comparison:item.meta!.comparison}}:i):[...b.items,item];
    const keep=b.edges.filter(e=>e.to!==item.id||!e.id.startsWith('bce_'));
    return {items:updated,edges:[...keep,...links.filter(e=>ids.has(e.from))]};
   };
   for(const entry of [...hist.current.past,...hist.current.future])entry.board=patch(entry.board);
   boardRef.current=patch(boardRef.current);setBoard(boardRef.current);
   setComparing(undefined);setSelEdge(null);setSel(new Set());
   const related=new Set([item.id,...links.map(e=>e.from)]);
   const group=boardRef.current.items.filter(i=>related.has(i.id)),bounds=bbox(group);
   const screen=wrap.current;
   const view=screen&&bounds.w<(screen.clientWidth-80)*1.9&&bounds.h<(screen.clientHeight-80)*1.9?fit(group):centerOn(item);
   // Auto layout may have moved the whole board while the comparison was
   // open. Persist the new focus before users leave or reload immediately.
   if(view&&!chartPeek&&!textPeek){
    savedView.current=view;
    clearTimeout(vpTimer.current);
    void api.saveViewport(projectId,view).catch(()=>toast('决定已保存，暂未记住查看位置','info'));
   }
   onChanged();
   toast(action.kind==='draft'?'已存为草稿':action.kind==='review'?'已记录复盘':action.kind==='follow'?'已记录跟进结果':'已记录决定和复盘目标','ok');
  };
  const taskItems = items.filter((it) => it.type === 'note' && it.meta?.taskSource);
  const toggleTask = (id: string) => {
    if (readOnly || archived) return;
    const current = boardRef.current;
    const task=current.items.find(item=>item.id===id);
    const issue=task?.meta?.risk?.issue;
    if (issue && task?.meta?.taskDone && current.items.some(item=>item.meta?.risk?.issue===issue && !item.meta.taskDone)) {
      toast('该事项已有进行中的核实任务，请在核查总览查看');
      return;
    }
    commit({ ...current, items: current.items.map((item) => item.id === id && item.meta?.taskSource
      ? { ...item, meta: { ...item.meta, taskDone: !item.meta.taskDone } } : item) });
  };
  const datedEvidence = useMemo(() => clue && timelineOpen ? clueCharts(items, files).timeline : [], [clue, timelineOpen, items, files]);
  const changedPremises = useMemo(() => clue ? premiseAlerts(board, files, ymd()) : [], [clue, items, files]);
  const decisionBoard = useMemo(() => ({ items, edges: board.edges, files: [...files.values()] }), [items, board.edges, files]);
  const decisionSources = useMemo(() => {
    const sources = new Map<string, ClueQuote>();
    if (!clue || !decisionOpen) return sources;
    for (const item of items) {
      const file = item.fileId === null ? undefined : files.get(item.fileId);
      if (!file) continue;
      const extract = item.meta?.clueExtract;
      const quote = extract?.fingerprint === clueFingerprint(file) ? extract.clues[0] : evidence[file.id];
      if (quote) sources.set(item.id, { ...quote, fileId: file.id, itemId: item.id });
    }
    return sources;
  }, [clue, decisionOpen, items, files, evidence]);
  const addDecisionEvidence = async (option: string, item: string) => {
    const cite = decisionSources.get(item);
    if (!cite || option === item || archived) return;
    const current = boardRef.current;
    const existing = current.edges.find((edge) => edge.meta?.status === 'confirmed' &&
      ((edge.from === item && edge.to === option) || (edge.to === item && edge.from === option)) &&
      edge.meta.relationType !== '矛盾冲突' && edge.meta.quotes?.some((quote) => quote.itemId === item));
    if (existing) return existing.id;
    const edge: BoardEdge = { id: newId('ev'), from: item, to: option, kind: 'relation', arrow: 'end', color: '',
      label: biText('评分证物', 'Scoring evidence'), meta: { status: 'confirmed', quotes: [cite] } };
    commit({ ...current, edges: [...current.edges, edge] });
    await flush();
    return edge.id;
  };
  const noteGroups = useMemo(() => clue && clueConfig?.settings.groups !== false ? clueNoteGroups(items) : [], [clue, clueConfig?.settings.groups, items]);
  const pendingClueEdges = useMemo(() => [...new Map([...board.edges.filter((e) => e.meta?.status === 'suggested'),
    ...openConflicts(board)].map((edge) => [edge.id, edge])).values()], [board.edges]);
  const byId = new Map(items.map((i) => [i.id, i]));
  const framesList = useMemo(() => items.filter((i) => i.type === 'frame'), [items]);
  const ordered = [...items].sort((a, b) => (a.type === 'frame' ? 0 : 1) - (b.type === 'frame' ? 0 : 1) || a.z - b.z);
  const numbers = useMemo(() => {
    const evidenceIds = items.filter((i) => i.type === 'file' || i.type === 'knowledge').map((i) => i.id).sort();
    const frameIds = items.filter((i) => i.type === 'frame').map((i) => i.id).sort();
    return new Map([...evidenceIds.map((id, n) => [id, n + 1] as const), ...frameIds.map((id, n) => [id, n + 1] as const)]);
  }, [items]);
  const optionNumbers = useMemo(() => new Map(items.filter((item) => item.meta?.role === 'option')
    .sort((a, b) => Number(b.id === decision?.baselineItemId) - Number(a.id === decision?.baselineItemId) || a.x - b.x || a.id.localeCompare(b.id))
    .map((item, n) => [item.id, n + 1])), [items, decision?.baselineItemId]);
  const selItems = items.filter((i) => sel.has(i.id));
  const selNonFrame = selItems.filter((i) => i.type !== 'frame');
  const compareSelection=selNonFrame.filter(canCompare);
  const validSelection=compareSelection.length>=2&&compareSelection.length<=5&&compareSelection.length===selNonFrame.length;
  const startComparison=()=>{
    const candidates=items.filter(canCompare);
    const pick=validSelection?compareSelection:candidates.length===2?candidates:[];
    showComparisons(false);setComparing({id:'',ids:pick.map(i=>i.id)});
  };
  const edge = board.edges.find((e) => e.id === selEdge) ?? null;
  const gripFrom = clue && edge ? byId.get(edge.from) : undefined;
  const gripTo = clue && edge ? byId.get(edge.to) : undefined;
  const single = selItems.length === 1 ? selItems[0] : null;
  const counts = useMemo(() => ({ files: items.filter((i) => i.type === 'file').length, dangling: items.filter((i) => i.type === 'file' && (i.fileId === null || !files.has(i.fileId))).length, kb: items.filter((i) => i.type === 'knowledge').length }), [items, files]);

  const scopeCards = selItems.length ? selNonFrame : items.filter(it => it.type !== 'frame');
  const scopeLabel = selItems.length && !selNonFrame.length ? '请选框内卡片'
    : !scopeCards.length ? '请先添加卡片'
    : (selNonFrame.length ? '已选 ' : '整板 ') + scopeCards.length + ' 张';
  const toggleFiles = () => { setDrawer(!drawer); setKbDrawer(false); setDiscoverOpen(false); };
  const analysisTrigger = useRef<HTMLButtonElement>(null);
  const batch = newFiles && !readOnly && !archived && !clue && !edge &&
    newFiles.ids.length === sel.size && newFiles.ids.every(id => sel.has(id) && byId.get(id)?.type === 'file') ? newFiles : undefined;
  useEffect(() => { if (newFiles && !batch) setNewFiles(undefined); }, [newFiles,batch]);
  const selectedFiles = useMemo(() => items.filter(item => item.type === 'file' && sel.has(item.id)),[items,sel]);
  const textScope = batch ? '本批' : selectedFiles.length ? '选中' : '整板';
  const reviewFiles = useMemo(() => (selectedFiles.length ? selectedFiles : items.filter(item => item.type === 'file')).map(item => {
    const info = item.fileId === null ? undefined : textInfo[item.fileId];
    const state = item.fileId === null ? undefined : fileState[item.fileId];
    return {item,info,file:item.fileId === null ? undefined : files.get(item.fileId),state,needsAttention:!info?.indexed || state === 'offline' || state === 'missing'};
  }),[items,selectedFiles,textInfo,fileState,files]);
  const textFilterRef = useRef<HTMLInputElement>(null);
  const lastTextControl = useRef<HTMLElement | null>(null);
  React.useLayoutEffect(() => {
    const control = lastTextControl.current;
    if (textTrigger && control && !control.isConnected && document.activeElement === document.body) {
      textFilterRef.current?.focus({preventScroll:true});
    }
    if (!textTrigger || !control?.isConnected) lastTextControl.current = null;
  },[reviewFiles,textTrigger]);
  const textFilesRef = useRef(files);
  textFilesRef.current = files;
  const textScopeRef = useRef(reviewFiles);
  textScopeRef.current = reviewFiles;
  useEffect(() => {
    if (clue) return;
    let active = true;
    const pending = new Map<number,symbol>();
    const off = window.suku.on(async event => {
      if (event.type !== 'file-text-updated' || !textFilesRef.current.has(event.fileId)) return;
      const id:number = event.fileId;
      const request = Symbol();
      pending.set(id,request);
      try {
        const result = await api.boardFileTextState(projectId,id);
        const file = textFilesRef.current.get(id);
        if (!active || !file || !result || pending.get(id) !== request) return;
        setTextInfo(prev => ({...prev,[id]:result.info}));
        setFileState(prev => ({...prev,[id]:result.state}));
        if (textScopeRef.current.some(row => row.item.fileId === id)) {
          setTextNotice(file.name + ' · ' + result.info.label);
        }
      } catch {
        if (active && pending.get(id) === request) setTextNotice('未能更新正文状态，请手动刷新');
      } finally {
        if (pending.get(id) === request) pending.delete(id);
      }
    });
    return () => { active = false; off(); };
  },[projectId,clue]);
  const indexedCount = reviewFiles.filter(f => f.info?.indexed).length;
  const problems = reviewFiles.filter(f => f.needsAttention);
  const openText = (trigger:HTMLButtonElement) => {
    setTextNotice('');
    setOnlyProblems(false);
    setTextTrigger(trigger);
  };
  useEffect(() => {
    if (clue || !reviewFiles.length) setTextTrigger(undefined);
  },[clue,reviewFiles.length]);
  useEffect(() => { setTextPeek(undefined); }, [sel,clue]);
  const closeText = () => {
    setTextTrigger(undefined);
    textTrigger?.focus({preventScroll:true});
  };
  const refreshText = async (retryId?:number) => {
    let queued = false;
    setCheckingText(true);
    setTextNotice('');
    try {
      if (retryId !== undefined) queued = await api.retryBoardText(projectId,retryId);
      const next = await api.getBoard(projectId);
      setFiles(new Map(next.files.map(f => [f.id,f])));
      setTextInfo(next.textInfo ?? {});
      setFileState(next.fileState);
      setComparisonFiles(next.comparisonFiles||next.fileState);
      setOrderIssues(next.orderIssues||{});
      setTextNotice(retryId === undefined ? '已刷新正文状态' : queued
        ? '已提交本地提取' : '文件或索引状态已变化，未重新排队');
    } catch {
      setTextNotice(queued ? '已提交提取，刷新失败，请稍后刷新' : '操作失败，请刷新状态后重试');
    } finally {
      setCheckingText(false);
    }
  };
  const openBatch = async (mode:'ordinary'|'grid', trigger:HTMLButtonElement) => {
    if (!batch) return;
    await flush();
    if (!trigger.isConnected) return;
    batchTrigger.current = trigger;
    setBatchMode(mode);
    setGridIds(batch.ids);
  };
  const linkTarget = edge ? byId.get(edge.to) : undefined;

  const locateInput = (from: string, to: string) => {
    const item = byId.get(from);
    if (!item) return toast('原卡已移除，仍可查看历史片段','info');
    setHistoryGrid(null);
    setQuoteTrigger(undefined);
    setReturnLink({ from, to });
    setSelEdge(null);
    setSel(new Set([from]));
    centerOn(item);
  };
  const canPairAnalyze = selNonFrame.length === 2;
  const canMultiSynthesis = selNonFrame.length >= 3 || (selNonFrame.length >= 2 && selNonFrame.some((i) => !!i.meta?.derivedKind));

  const kbSnapshotList = useMemo(() => [...kbCards.values()], [kbCards]);
  const fileSnapshotList = useMemo(() => [...files.values()], [files]);
  const staleById = useMemo(() => {
    const map = new Map<string, boolean>();
    const snap = { items, files: fileSnapshotList, kb: kbSnapshotList };
    for (const it of items) {
      if (it.meta?.derivedKind) map.set(it.id, kbWarnings.has(it.id) || isDerivedCardStale(snap, it) || !!(it.meta.latticeSnapshot &&
        indexChanged(readSnapshot(it.meta.latticeSnapshot),textInfo)));
    }
    return map;
  }, [items, fileSnapshotList, kbSnapshotList, kbWarnings,textInfo]);

  const revisionParent=historyGrid && items.find(i=>i.id===historyGrid.source)?.meta?.revisionOf;
  const attemptedRevisions=useRef(new Set<string>());
  const refreshedChecks=useRef(new Set<string>());
  useEffect(()=>{
    if(!loaded || archived || readOnly || clue || editing || saving!=='saved' || gridIds || historyGrid || showChecks) return;
    const queue=revisionQueue({items,files:fileSnapshotList,kb:kbSnapshotList},staleById,textInfo);
    if(!queue.length) return;
    let stopped=false;
    let running='';
    let inFlight='';
    const timer=setTimeout(async()=>{
      for(const job of queue){
        if(stopped || boardRef.current!==board || drag.current) return;
        if(!refreshedChecks.current.has(job.key)){
          refreshedChecks.current.add(job.key);
          try{
            const next=refreshRevisionTasks(board,job,()=>newId('ge'));
            if(next!==board){
              commit(next,board,false);
              toast('来源已变化，关联核查任务已更新。可撤销。','info');
              return;
            }
          }catch{toast('未能更新核查任务，请检查画布容量。','info');}
        }
        if(!job.selection || attemptedRevisions.current.has(job.key)) continue;
        try{
          const pre=await api.latticePreview(projectId,job.selection);
          if(stopped) return;
          const input=revisionRun(job.report,pre);
          if(!input) continue;
          attemptedRevisions.current.add(job.key);
          inFlight=job.key;
          running=newId('revision');
          const {report}=await api.latticeRun(projectId,input,running);
          running='';
          if(stopped || !report || report.key===job.report.key) continue;
          const risks=await checkRisks(report,(kind,scope)=>kind==='budget'?
            api.projectBudgetLimit(projectId,scope):api.projectDeadlineLimit(projectId,scope));
          const current=await api.latticePreview(projectId,job.selection);
          if(stopped || boardRef.current!==board || drag.current || current.hash!==pre.hash){attemptedRevisions.current.delete(job.key);return;}
          if(board.items.some(i=>i.meta?.latticeSnapshot && readSnapshot(i.meta.latticeSnapshot)?.key===report.key)) continue;
          const next=addReport(board,report,()=>newId('ge'));
          const draft=next.items.at(-1)!;
          draft.meta={...draft.meta,revisionOf:job.id};
          const result=followRisks(next,draft.id,risks,()=>newId('ge'));
          inFlight='';
          commit(result.board,board,false);
          toast('资料已变化，已生成修订建议。请逐条审核。','ok');
          return;
        }catch{
          if(!stopped) toast('自动复查未完成，请从原分析卡复核来源。','info');
        }
      }
    },1500);
    return ()=>{stopped=true;clearTimeout(timer);if(running){attemptedRevisions.current.delete(inFlight);void api.aiCancel(running).catch(()=>{});}};
  },[loaded,projectId,archived,readOnly,clue,editing,saving,gridIds,historyGrid,showChecks,board,staleById,textInfo]);
  const notices=useRiskDeadlines(projectId,items,staleById,!!(archived || readOnly || gridIds || historyGrid));
  const impacts = useMemo(()=>historyGrid && staleById.get(historyGrid.source) ?
    sourceImpacts(historyGrid.report,{items,files:fileSnapshotList,kb:kbSnapshotList},kbWarnings.get(historyGrid.source),textInfo,fileState) : [],
    [historyGrid,staleById,items,fileSnapshotList,kbSnapshotList,kbWarnings,textInfo,fileState]);
  const traced = useMemo(() => {
    if (!trace || pendingResynthId === trace.id || staleById.get(trace.id)) return;
    const target = items.find(it => it.id === trace.id);
    if (!target || target.meta?.collapsed || target.meta?.latticeSnapshot !== trace.snapshot || editing === target.id) return;
    return findingLinks(target, board.edges, trace.model);
  }, [trace, staleById, items, board.edges, editing, pendingResynthId]);
  useEffect(() => { if (trace && !traced) setTrace(undefined); }, [trace, traced]);
  const [quoteTrigger, setQuoteTrigger] = useState<HTMLButtonElement>();
  const groupedQuotes = traced && (traced.quotes.length > 2 || (traced.quotes.length === 2 &&
    traced.quotes[0].ref === traced.quotes[1].ref && traced.quotes[0].direction === traced.quotes[1].direction));
  useEffect(() => { if (!groupedQuotes) setQuoteTrigger(undefined); }, [groupedQuotes]);
  const openQuote = (citation: FindingQuote, trigger: HTMLButtonElement) => {
    if (traced) setHistoryGrid({source:traced.target, report:traced.report, ref:citation.ref, citation, fromList:!!quoteTrigger, trigger});
  };
  const usage = useMemo(() => {
    const original = edge && analysisLink(edge, linkTarget);
    const scoped = edge && traced?.links.get(edge.id);
    return original && scoped ? { ...original, ...scoped } : original;
  }, [edge, linkTarget, traced]);
  const focusActiveIds = useMemo(() => {
    if (traced) return traced.cards;
    if (!focusChain || (!sel.size && !selEdge)) return null;
    const active = new Set<string>(sel);
    if (selEdge) {
      const se = board.edges.find((e) => e.id === selEdge);
      if (se) {
        active.add(se.from);
        active.add(se.to);
      }
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const e of board.edges) {
        if (active.has(e.from) && !active.has(e.to)) {
          active.add(e.to);
          changed = true;
        }
        if (active.has(e.to) && !active.has(e.from)) {
          active.add(e.from);
          changed = true;
        }
      }
      for (const it of items) {
        const srcs = it.meta?.sourceItemIds ?? [];
        if (!srcs.length) continue;
        if (active.has(it.id)) {
          for (const sid of srcs) {
            if (!active.has(sid)) {
              active.add(sid);
              changed = true;
            }
          }
        } else if (srcs.some((sid) => active.has(sid))) {
          active.add(it.id);
          changed = true;
        }
      }
    }
    return active;
  }, [focusChain, sel, selEdge, board.edges, items, traced]);

  const isItemDimmed = (it: BoardItem) => {
    if (!focusActiveIds) return false;
    if (focusActiveIds.has(it.id)) return false;
    if (it.type === 'frame') {
      return !items.some((x) => x.type !== 'frame' && focusActiveIds.has(x.id) && frameOf(x, framesList)?.id === it.id);
    }
    return true;
  };

  const availableEdges = useMemo(() => board.edges.filter(e =>
    e.meta?.status !== 'rejected' || (clue && showRejected)), [board.edges, clue, showRejected]);
  const visibleEdges = useMemo(() => traced ? availableEdges.filter(e => traced.links.has(e.id)) :
    edgeFilter === 'all' ? availableEdges :
    availableEdges.filter(e => e.kind === edgeFilter), [availableEdges, edgeFilter, traced]);
  const locateChart = (target:BoardItem,ref:string,trigger:HTMLButtonElement,name:string) => {
    const snapshot = target.meta?.latticeSnapshot;
    if (!snapshot || chartPeek || textPeek || staleById.get(target.id)) return;
    const link = visualSourceEdges(target,availableEdges,ref)[0];
    const source = link && byId.get(link.from);
    if (!source) return;
    setVisual(undefined);
    setChartPeek({target:target.id,source:source.id,ref,snapshot,trigger,name,original:vpRef.current,
      scroll:trigger.closest('.pb-derived-body')?.scrollTop ?? 0});
    centerOn(source);
  };
  React.useLayoutEffect(() => {
    if (!chartPeek) return;
    const target = items.find(item=>item.id === chartPeek.target);
    if (!chartPeek.trigger.isConnected || !target || staleById.get(target.id) ||
        target.meta?.latticeSnapshot !== chartPeek.snapshot || !items.some(item=>item.id === chartPeek.source) ||
        visualSourceEdges(target,availableEdges,chartPeek.ref)[0]?.from !== chartPeek.source) returnToChart();
  },[chartPeek,items,availableEdges,staleById,editing,pendingResynthId]);
  const visualEdges = useMemo(() => {
    if (!visual || trace || historyGrid || staleById.get(visual.id) || pendingResynthId === visual.id || editing === visual.id) return [];
    const target = items.find(it=>it.id === visual.id);
    if (!target || target.meta?.collapsed || target.meta?.latticeSnapshot !== visual.snapshot) return [];
    return visualSourceEdges(target,availableEdges,visual.ref);
  },[visual,trace,historyGrid,staleById,pendingResynthId,editing,items,availableEdges]);
  const visualCard = byId.get(visualEdges[0]?.from);
  const origin = visualCard?.id;
  const visualName = visualCard?.type === 'file' ? visual?.fileLabel || visualCard.fileName :
    visualCard?.type === 'knowledge' ? '知识卡' : visualCard?.meta?.latticeSnapshot ? '分析卡' : '便签';
  React.useLayoutEffect(() => {
    if (visual && (!visual.button.isConnected || !origin)) setVisual(undefined);
  });
  // Temporarily reveal only the verified source without changing the saved filter or selection.
  const displayEdges = origin ? [...visibleEdges, ...visualEdges.filter(e=>!visibleEdges.includes(e))] : visibleEdges;
  const previousEdges = useRef(board.edges);
  React.useLayoutEffect(() => {
    const before = previousEdges.current;
    previousEdges.current = board.edges;
    if (!availableEdges.length) {
      setEdgeFilter('all');
      setFocusChain(false);
    } else if (edgeFilter !== 'all' && before !== board.edges) {
      const oldIds = new Set(before.map(e => e.id));
      if (availableEdges.some(e => !oldIds.has(e.id) && e.kind !== edgeFilter)) {
        setEdgeFilter('all');
        return;
      }
    }
    // A filtered-out selection must not remain a target for Delete.
    if (selEdge && !visibleEdges.some(e => e.id === selEdge)) setSelEdge(null);
  }, [availableEdges, visibleEdges, board.edges, edgeFilter, selEdge]);

  // ---------------------------------------------------------------- AI actions (relation / synthesis / discover / harvest / promote)
  const toggleDerivedMeta = async (it: BoardItem, patch: Partial<BoardItemMeta>) => {
    const nextMeta: BoardItemMeta = { ...(it.meta ?? {}), ...patch };
    const nextBoard = {
      ...boardRef.current,
      items: boardRef.current.items.map((x) => (x.id === it.id ? { ...x, meta: nextMeta } : x)),
    };
    boardRef.current = nextBoard;
    setBoard(nextBoard);
    if (saveTimer.current) {
      await flush();
    } else {
      await attempt(() => api.boardUpdateItemMeta(projectId, it.id, patch));
    }
  };

  const openPairDialog = (a: BoardItem, b: BoardItem, edgeId?: string, force = false, defaultPerspective?: string) => {
    setPerspModal({
      kind: 'relation',
      fromId: a.id,
      toId: b.id,
      edgeId,
      force,
      defaultPerspective,
      title: force ? '重算关联分析卡' : '两两关联分析',
      subtitle: `分析「${itemSummaryName(a)}」与「${itemSummaryName(b)}」之间的业务关联并生成分析卡`,
    });
  };

  const openSynthesisDialog = (cards: BoardItem[], existingCardId?: string, force = false, defaultPerspective?: string) => {
    setPerspModal({
      kind: 'synthesis',
      sourceItemIds: cards.map((c) => c.id),
      existingCardId,
      force,
      defaultPerspective,
      title: existingCardId ? '重算综合洞察卡' : '多点综合洞察',
      subtitle: `跨 ${cards.length} 张卡片提炼共性规律、信息盲区与可执行延伸建议`,
    });
  };

  const recomputeDerivedCard = (it: BoardItem) => {
    if (it.meta?.locked) {
      toast('卡片已锁定，请先点击「已锁定」解锁后再重算', 'info');
      return;
    }
    const srcs = (it.meta?.sourceItemIds ?? []).map((id) => boardRef.current.items.find((x) => x.id === id)).filter((x): x is BoardItem => !!x);
    if (it.meta?.derivedKind === 'relation') {
      if (srcs.length < 2) {
        toast('原始卡片已不在画布上，无法重算', 'info');
        return;
      }
      const linkedEdge = boardRef.current.edges.find(
        (e) => (e.kind ?? 'normal') === 'relation' && (e.meta?.cardId === it.id || ((e.from === srcs[0].id && e.to === srcs[1].id) || (e.from === srcs[1].id && e.to === srcs[0].id))),
      );
      openPairDialog(srcs[0], srcs[1], linkedEdge?.id, true, it.meta.perspective);
      return;
    }
    if (it.meta?.derivedKind === 'synthesis') {
      if (srcs.length < 2) {
        toast('综合来源卡片不足 2 张，无法重算', 'info');
        return;
      }
      openSynthesisDialog(srcs, it.id, true, it.meta.perspective);
    }
  };

  const submitPerspective = async (perspective: string, customPrompt: string) => {
    if (!perspModal) return;
    await flush();
    setPerspBusy(true);
    if (perspModal.kind === 'relation') {
      const res = await attempt(() =>
        api.boardAnalyzeRelation(projectId, perspModal.fromId, perspModal.toId, {
          edgeId: perspModal.edgeId,
          perspective,
          customPrompt: customPrompt || undefined,
          force: perspModal.force,
        }),
      );
      setPerspBusy(false);
      if (res) {
        setPerspModal(null);
        if (res.locked) toast('关联分析卡已锁定，未覆盖原内容', 'info');
        else toast(`已生成关联分析卡（${res.result.relationType}）`, 'ok');
        await reload(true);
        setSel(new Set([res.card.id]));
        setSelEdge(null);
        onChanged();
      }
      return;
    }

    const res = await attempt(() =>
      api.boardAnalyzeSynthesis(projectId, perspModal.sourceItemIds, {
        existingCardId: perspModal.existingCardId,
        perspective,
        customPrompt: customPrompt || undefined,
        force: perspModal.force,
      }),
    );
    setPerspBusy(false);
    if (res) {
      setPerspModal(null);
      setPendingResynthId(null);
      if (res.locked) toast('综合洞察卡已锁定，未覆盖原内容', 'info');
      else toast(`已生成综合洞察卡（综合 ${res.result.sourceItemIds.length} 张卡）`, 'ok');
      await reload(true);
      setSel(new Set([res.card.id]));
      setSelEdge(null);
      onChanged();
    }
  };

  const promoteDerivedCard = async (it: BoardItem) => {
    if (!kb) return;
    await flush();
    const pre = await attempt(() => api.boardPromoteCardPrefill(projectId, it.id));
    if (!pre) return;
    if (!pre.itemIds.length && pre.existing.length) {
      kb.open(pre.existing[0].entryId);
      return;
    }
    kb.create(
      {
        question: pre.question,
        answer: pre.answer,
        type: pre.type,
        sources: pre.sources,
        from: it.meta?.derivedKind === 'relation' ? '关联分析卡升格' : '综合洞察卡升格',
      },
      (e) => {
        const b = boardRef.current;
        commit({ ...b, items: b.items.map((i) => (i.id === it.id ? { ...i, kbId: e.id } : i)) });
        setKbCards((m) =>
          new Map(m).set(e.id, {
            id: e.id,
            question: e.question,
            excerpt: '',
            type: e.type,
            owner: e.owner,
            stale: e.stale,
            missing: e.missing,
            draft: e.status === 'draft',
          }),
        );
        toast('已升格进知识库，已自动带上溯源出处', 'ok');
        void flush().then(() => reload());
      },
    );
  };

  const runDiscover = async () => {
    await flush();
    setDiscoverBusy(true);
    const list = await attempt(() => api.boardDiscoverConnections(projectId));
    setDiscoverBusy(false);
    if (list) setDiscoverList(list);
  };

  const openDiscover = () => {
    setDiscoverOpen(true);
    setDrawer(false);
    setKbDrawer(false);
    void runDiscover();
  };

  const acceptSuggestion = async (s: DiscoverySuggestion) => {
    await flush();
    setDiscoverBusyId(s.id);
    if (s.kind === 'relation') {
      const res = await attempt(() =>
        api.boardAnalyzeRelation(projectId, s.sourceItemIds[0], s.sourceItemIds[1], { perspective: s.perspective }),
      );
      setDiscoverBusyId(null);
      if (res) {
        setDiscoverList((prev) => prev.filter((x) => x.id !== s.id));
        await reload(true);
        setSel(new Set([res.card.id]));
        setSelEdge(null);
        onChanged();
        toast(`已采纳关联建议并生成「${res.result.relationType}」分析卡`, 'ok');
      }
      return;
    }
    const res = await attempt(() =>
      api.boardAnalyzeSynthesis(projectId, s.sourceItemIds, { perspective: s.perspective }),
    );
    setDiscoverBusyId(null);
    if (res) {
      setDiscoverList((prev) => prev.filter((x) => x.id !== s.id));
      await reload(true);
      setSel(new Set([res.card.id]));
      setSelEdge(null);
      onChanged();
      toast('已采纳综合建议并生成综合洞察卡', 'ok');
    }
  };

  const dismissSuggestion = (id: string) => {
    setDiscoverList((prev) => prev.filter((x) => x.id !== id));
  };

  const focusSuggestion = (s: DiscoverySuggestion) => {
    const targets = boardRef.current.items.filter((i) => s.sourceItemIds.includes(i.id));
    if (!targets.length) return;
    setSel(new Set(targets.map((t) => t.id)));
    setSelEdge(null);
    centerOn(targets[0]);
  };

  const fileMenu = (e: React.MouseEvent, it: BoardItem) => {
    const f = it.fileId !== null ? files.get(it.fileId) : undefined;
    openContextMenu(e, [
      { label: '打开', disabled: !f || fileState[f.id] !== 'ok', onClick: () => attempt(() => api.openFile(f!.id)) },
      { label: '在资源管理器中显示', disabled: !f || fileState[f.id] !== 'ok', onClick: () => attempt(() => api.showInFolder(f!.id)) },
      { label: '在素材库中显示详情', disabled: !f, onClick: () => f && onSelect(f.id) },
      ...(clue ? [
        { label: biText('设为选项', 'Set as option'), onClick: () => setClueRole(it.id, 'option') },
        { label: biText('设为前提', 'Set as premise'), onClick: () => setClueRole(it.id, 'premise') },
        { label: biText('设为证物', 'Set as evidence'), onClick: () => setClueRole(it.id, 'evidence') },
      ] : []),
      ...(f ? kbMenu([it.id]) : []),
      { label: '', sep: true, onClick: () => {} },
      { label: '从画布移除（文件不动）', testid: 'card-remove', onClick: () => { setSel(new Set([it.id])); setTimeout(() => deleteSel(), 0); } },
    ]);
  };

  // Keep recovery controls and pending work visible when the last card disappears.
  const canSimplify = loaded && !items.length && !readOnly && !decision && !drawer && !kbDrawer &&
    !discoverOpen && !folderPending.length && !pendingClueEdges.length && !timelineOpen &&
    !hist.current.past.length && !hist.current.future.length && tool === 'select';
  const simpleStart = !loaded || (canSimplify && !showEmptyTools);
  const compact = narrow && !clue && loaded && items.length > 0;
  const folded = compact && !expandedTools;
  const activeTool = {select:'选择',hand:'平移',note:'便签',text:'文字',frame:'分组',
    link:edgeMode === 'normal' ? '普通连线' : edgeMode === 'relation' ? '两两关联' : '多点综合'}[tool];
  const toolButtons = ([
    ['select', 'pointer', '选择（V）', 'Select (V)', '移动', 'Move'],
    ['hand', 'hand', '拖动画面（H，或按住空格）', 'Pan (H or hold Space)', '平移', 'Pan'],
    ['note', 'note', '便签（N）', 'Note (N)', '便签', 'Note'],
    ['text', 'text', '文字（T）', 'Text (T)', '文字', 'Text'],
    ['frame', 'frame', '框 / 分组（F）', 'Frame (F)', '案卷', 'Frame'],
    ['link', 'link', '连线（L）：从一张卡片拖到另一张', 'Link (L): drag between cards', '连线', 'Link'],
  ] as const).map(([t, icon, zh, en, compactZh, compactEn]) => {
    const title = clue ? (t === 'select' ? biText('拖动卡片或连线（V）', 'Move cards or threads (V)') : biText(zh, en)) : zh;
    return <button key={t} className={`pb-tool ${tool === t ? 'on' : ''}`} title={title} aria-label={title}
      aria-pressed={tool === t} onClick={() => setTool(t)} data-testid={`tool-${t}`}><Icon name={icon} size={16} />{clue && <span>{biText(compactZh, compactEn)}</span>}</button>;
  });
  const fitButton = <button className="pb-tool" title={clue ? biText('适应画面（0）', 'Fit board (0)') : '适应画面（0）'} onClick={() => fit()} data-testid="board-fit" aria-label={clue ? biText('适应画面', 'Fit board') : '适应画面'}><Icon name="fit" size={16} /></button>;
  const addFilesButton = <button className={`btn btn-sm ${drawer ? 'btn-on' : clue ? 'btn-primary' : ''}`} aria-expanded={drawer} onClick={toggleFiles} data-testid="board-add-files"><Icon name="plus" size={14} /> {clue ? biText('添加文件', 'Add files') : '添加文件'}</button>;
  const compactTools = compact && <>
    {!readOnly && addFilesButton}
    {fitButton}
    <button ref={moreTools} type="button" title={readOnly ? '缩放和连线筛选' : '布局、绘图、连线、缩放与知识工具'} className="btn btn-sm" data-testid="board-more-tools"
      aria-expanded={expandedTools} onClick={()=>setExpandedTools(value=>!value)}>
      {expandedTools ? '收起工具' : '更多工具'}
    </button>
    {folded && !readOnly && tool !== 'select' && <button type="button" className="btn btn-sm btn-on"
      onClick={()=>{setTool('select'); moreTools.current?.focus();}} title="切换回选择工具">{activeTool} · 退出</button>}
  </>;
  const viewButtons = <>
    {!readOnly && <><button className="pb-tool" title={clue ? biText('撤销（Ctrl+Z）', 'Undo (Ctrl+Z)') : '撤销（Ctrl+Z）'} onClick={undo} data-testid="board-undo"><Icon name="undoArrow" size={16} /></button>
      <button className="pb-tool" title={clue ? biText('重做（Ctrl+Y）', 'Redo (Ctrl+Y)') : '重做（Ctrl+Y）'} onClick={redo} data-testid="board-redo"><Icon name="redo" size={16} /></button></>}
    <span className="pb-sep" />
    <button className="pb-tool" title={clue ? biText('缩小', 'Zoom out') : '缩小'} onClick={() => zoomAt(1 / 1.2)}><Icon name="zoomOut" size={16} /></button>
    <span className="pb-zoom" data-testid="board-zoom">{Math.round(vp.zoom * 100)}%</span>
    <button className="pb-tool" title={clue ? biText('放大', 'Zoom in') : '放大'} onClick={() => zoomAt(1.2)}><Icon name="zoomIn" size={16} /></button>
    {!compact && fitButton}
  </>;
  return (
    <div className="pb-wrap">
      <div ref={toolbarRef} data-compact={compact} data-folded={folded} className={`pb-toolbar ${clue ? 'clue-controls' : ''}`} data-empty={loaded && !items.length} role="group" aria-label="看板工具" data-testid="board-toolbar">
        {!loaded && (loadFailed ? <span role="alert">看板未能载入　<button type="button" className="btn btn-sm" onClick={openBoard}>重新载入</button></span>
          : <span role="status" className="muted small">{biText('正在载入看板…','Loading board…')}</span>)}
        {canSimplify && <button className="btn btn-sm" data-testid="empty-tools" aria-expanded={showEmptyTools}
          onClick={() => setShowEmptyTools(value => !value)}>
          {showEmptyTools ? biText('收起工具', 'Hide tools') : biText('展开看板工具', 'Show board tools')}
        </button>}
        {!simpleStart && <>
        {returnLink && single?.id === returnLink.from && byId.has(returnLink.to) &&
          <button className="btn btn-sm" data-testid="return-analysis" onClick={() => {
            const target = byId.get(returnLink.to)!;
            setReturnLink(undefined);
            setSelEdge(null);
            setSel(new Set([target.id]));
            centerOn(target);
          }}>返回分析卡</button>}
        {!clue&&orderCards.length>0&&<button className="btn btn-sm" data-testid="order-desk" onClick={()=>setOrderFocus('')}>
          订单决策 · 待处理 {orderCards.filter(it=>orderIssues[it.id]||fulfillment[it.id]||needsDecision(it.meta!.orderDecision!)).length}
        </button>}
        {!clue&&(comparisonCards.length>0||!readOnly&&!archived&&items.filter(canCompare).length>=2)&&
         <button className="btn btn-sm" data-testid="compare-desk" onClick={()=>comparisonCards.length?showComparisons(true):startComparison()}>
          方案对比{compareDue?' · 待处理 '+compareDue:''}
         </button>}
        {(taskItems.length > 0 || locatingCheck) && (
          <button className="btn btn-sm" data-testid="open-checks" onClick={() => {setLocatingCheck(false);setShowChecks(true);}}>
            {locatingCheck?'返回来源复查':'核查总览'} · 完成 {taskItems.filter((it) => it.meta?.taskDone).length}/{taskItems.length}{notices.size>0 && ` · 期限提醒 ${notices.size}`}{(archived || readOnly) && ' · 只读'}
          </button>
        )}
        {!readOnly && <>
        {!archived && <>
          {!clue && <button type="button" className="btn btn-sm" data-testid="attendance-open" onClick={async()=>{await flush();setAttendance(true);}}>考勤与工资</button>}
          <button ref={analysisTrigger} className="btn btn-sm btn-primary" data-testid="lattice-open" disabled={!scopeCards.length}
            title={scopeCards.length ? '先预览卡片和关联资料，确认后再分析' : scopeLabel} onClick={async()=>{
              const ids = scopeCards.map(it => it.id);
              if (batch && analysisTrigger.current) return openBatch('grid',analysisTrigger.current);
              batchTrigger.current = null;
              setBatchMode(undefined);
              await flush();setGridIds(ids);
            }}><Icon name="ai" size={14}/> AI 分析 · {scopeLabel}</button>
        </>}
        {compactTools}
        {!folded && <>
        {!archived && <button className={'btn btn-sm '+(autoGrid?'btn-on':'')} data-testid="lattice-auto" aria-pressed={autoGrid}
            title={autoGrid ? '关闭后保留当前位置' : '开启前确认整板重排'}
            onClick={async e => {
              const trigger = e.currentTarget;
              if (!autoGrid) {
                const confirmed = await confirmDialog('开启自动布局？',
                  '整张看板将立即重新排列。之后增删卡片、修改文字或连线也会重排。撤销可恢复原位置和开关。', '重排并开启');
                if (!trigger.isConnected) return;
                trigger.focus();
                if (!confirmed) return;
              }
              const before = boardRef.current;
              const next = autoGrid ? before : arrange(before);
              commit(next, before, false, autoGrid ? 'off' : 'on');
              if (!autoGrid) fit(next.items);
            }}>自动布局 · {autoGrid?'开':'关'}</button>}
        {!clue && toolButtons}
        <div className="pb-edge-modes" title={clue ? biText('选择连线类型后拖动卡片', 'Choose a thread type, then drag between cards') : '选择连线模式后再拖卡片连线'}>
          <button
            className={`pb-mode-pill ${edgeMode === 'normal' ? 'on' : ''}`}
            onClick={() => setEdgeMode('normal')}
            data-testid="edge-mode-normal"
          >
            {clue ? biText('普通', 'Normal') : '普通连线'}
          </button>
          <button
            className={`pb-mode-pill is-relation ${edgeMode === 'relation' ? 'on' : ''}`}
            onClick={() => { setEdgeMode('relation'); setTool('link'); }}
            data-testid="edge-mode-relation"
          >
            {clue ? biText('关联', 'Relation') : '两两关联'}
          </button>
          <button
            className={`pb-mode-pill is-synthesis ${edgeMode === 'synthesis' ? 'on' : ''}`}
            onClick={() => { setEdgeMode('synthesis'); setTool('link'); }}
            data-testid="edge-mode-synthesis"
          >
            {clue ? biText('综合', 'Synthesis') : '多点综合'}
          </button>
        </div>
        <span className="pb-sep" />
        {!clue && <>{viewButtons}<span className="pb-sep" /></>}
        {!compact && addFilesButton}
        {kb && <button className={`btn btn-sm ${kbDrawer ? 'btn-on' : ''}`} onClick={() => { setKbDrawer(!kbDrawer); setDrawer(false); setDiscoverOpen(false); }} data-testid="board-add-kb" title={clue ? biText('把知识条目放到线索墙上', 'Pin a knowledge entry') : '把知识库里的条目放到画布上'}><Icon name="book" size={14} /> {clue ? biText('添加知识', 'Add knowledge') : '添加知识'}</button>}
        <span className="pb-sep" />
        <button className="btn btn-sm" onClick={() => setHarvestModal({ scopeKind: 'board' })} data-testid="board-harvest-open" disabled={clue && !clueConfig?.available}
          title={clue && !clueConfig?.available ? biText('请先配置并开启 AI', 'Configure and enable AI first') : '从看板自动梳理提炼知识条目并检查重复与冲突'}>
          <Icon name="book" size={14} /> {clue ? biText('摘取知识', 'Extract knowledge') : '摘取知识'}
        </button>
        {!clue && <button className={`btn btn-sm ${discoverOpen ? 'btn-on' : ''}`} onClick={() => (discoverOpen ? setDiscoverOpen(false) : openDiscover())} data-testid="board-discover-open" title="让 AI 在画布卡片中发现未连线的潜在关联与综合簇">
          <Icon name="ai" size={14} /> {clue ? biText('发现关联', 'Discover links') : '发现关联'}
        </button>}
        </>}
        </>}
        {readOnly && compactTools}
        {readOnly && <span className="clue-case-seal" data-testid="clue-read-only">{biText('已结案 · 只读', 'Closed · read-only')}</span>}
        {readOnly && !clue && !folded && viewButtons}
        {clue && <>
          {!readOnly && <>
          <button className="btn btn-sm" data-testid="clue-ai-run" disabled={!clueConfig?.available || clueJob.status === 'running'}
            title={!clueConfig?.available ? biText('在设置中开启 AI，并核对项目权限', 'Enable AI and check project permissions in settings') : undefined}
            onClick={() => void runClueAi()}><Icon name="ai" size={14} /> {biText('AI 整理', 'Organize with AI')}</button>
          <button className="btn btn-sm" data-testid="clue-ai-options" onClick={() => setCluePanel('options')}>
            {pendingClueEdges.length
              ? biText(`待核对 ${pendingClueEdges.length}`, `Review ${pendingClueEdges.length}`)
              : biText('AI 设置', 'AI options')}
          </button>
          </>}
          <button className="btn btn-sm" data-testid="clue-compare" onClick={() => setCluePanel('comparison')}>{biText('条款对照', 'Compare terms')}</button>
          <button className="btn btn-sm" data-testid="clue-charts" onClick={() => setCluePanel('charts')}>{biText('图表', 'Charts')}</button>
          {!readOnly && <button className="btn btn-sm" data-testid="clue-decision" onClick={() => setCluePanel('decision')}>{biText('决策依据', 'Decision evidence')}</button>}
          <button className="btn btn-sm" data-testid="clue-score-open" onClick={() => setDecisionOpen(true)}>{biText('决策评分', 'Decision scoring')}</button>
          {decision && <button className={`btn btn-sm ${readOnly ? 'btn-primary' : ''}`} data-testid="clue-case-open" onClick={() => setLifecycleOpen(true)}>
            {readOnly ? biText('结案复盘', 'Review case') : biText('结案与执行', 'Close decision')}</button>}
          <button className={`btn btn-sm ${timelineOpen ? 'btn-on' : ''}`} data-testid="clue-timeline-toggle" aria-pressed={timelineOpen}
            onClick={() => setTimelineOpen(!timelineOpen)}>{biText('时间线', 'Timeline')}</button>
          {!readOnly && !!folderPending.length && <button className="btn btn-sm" onClick={() => void addFiles(folderPending)}>
            {biText(`添入 ${folderPending.length} 份新增资料`, `Add ${folderPending.length} new files`)}
          </button>}
          {!readOnly && <button className="btn btn-sm" data-testid="clue-split-all" disabled={!items.some((i) => i.meta?.clueExtract)}
            onClick={() => splitClueNotes(items.flatMap((i) => i.meta?.clueExtract?.clues ?? []))}>{biText('拆出便签', 'Split into notes')}</button>}
        </>}
        {traced ? <>
          <span role="status" className="pb-trace-count" data-testid="finding-trace">
            {traced.decision?'原稿追溯 · '+traced.decision.action:'当前判断'} · {traced.links.size ? `支持 ${traced.support} · 反向 ${traced.counter} · 未引用 ${traced.unused}` : '没有可追溯的来源线'}
            {traced.invalid > 0 && ` · 需复核 ${traced.invalid}`}
          </span>
          {groupedQuotes ? <button className="btn btn-sm" type="button" aria-haspopup="dialog"
            onClick={e => setQuoteTrigger(e.currentTarget)}>查看 {traced.quotes.length} 条引文</button>
            : traced.quotes.map(q => <button key={q.ref + q.direction} type="button" className="btn btn-sm"
              title={q.quote} onClick={e => openQuote(q, e.currentTarget)}>{q.direction}引文 · {q.ref}</button>)}
          <button type="button" className="btn btn-sm" onClick={() => setTrace(undefined)}>退出追溯</button>
        </> : availableEdges.length > 0 && <>
        {folded ? <>
          {edgeFilter !== 'all' && <button type="button" className="btn btn-sm btn-on" onClick={()=>{setEdgeFilter('all'); moreTools.current?.focus();}}>
            {edgeFilter === 'relation' ? '仅关联线' : '仅综合线'} · 显示全部
          </button>}
          {focusChain && <button type="button" className="btn btn-sm btn-on" onClick={()=>{setFocusChain(false); moreTools.current?.focus();}}>链路聚焦 · 退出</button>}
        </> : <>
        <span className="pb-sep" />
        {clue ? <select className="input input-xs clue-filter" aria-label={biText('筛选连线', 'Filter threads')}
          value={edgeFilter} onChange={(e) => setEdgeFilter(e.currentTarget.value as typeof edgeFilter)}>
          <option value="all">{biText('全部连线', 'All threads')}</option>
          <option value="relation">{biText('仅关联线', 'Relations only')}</option>
          <option value="synthesis">{biText('仅综合线', 'Synthesis only')}</option>
        </select> : <div className="pb-edge-filters" role="group" aria-label="筛选连线">
          <button className={`pb-filter-pill ${edgeFilter === 'all' ? 'on' : ''}`} onClick={() => setEdgeFilter('all')} aria-pressed={edgeFilter === 'all'} data-testid="edge-filter-all">全部连线</button>
          <button className={`pb-filter-pill is-relation ${edgeFilter === 'relation' ? 'on' : ''}`} onClick={() => setEdgeFilter('relation')} aria-pressed={edgeFilter === 'relation'} data-testid="edge-filter-relation">仅关联线</button>
          <button className={`pb-filter-pill is-synthesis ${edgeFilter === 'synthesis' ? 'on' : ''}`} onClick={() => setEdgeFilter('synthesis')} aria-pressed={edgeFilter === 'synthesis'} data-testid="edge-filter-synthesis">仅综合线</button>
        </div>}
        <button
          className={`btn btn-sm ${focusChain ? 'btn-on' : ''}`}
          onClick={() => setFocusChain(!focusChain)}
          data-testid="board-focus-chain" aria-pressed={focusChain}
          title={clue ? biText('聚焦相连的卡片与线', 'Focus connected cards and threads') : '开启后，选中任意卡片或连线只高亮其上下游链路，其余虚化'}
        >
          <Icon name="eye" size={14} /> {clue ? biText('链路聚焦', 'Focus links') : '链路聚焦'}
        </button>
        </>}
          {edgeFilter !== 'all' && <span role="status" data-testid="edge-filter-count">
            {biText(`显示 ${visibleEdges.length} / ${availableEdges.length} 条连线`, `Showing ${visibleEdges.length} / ${availableEdges.length} links`)}
          </span>}
        </>}
        </>}
        <span className="spacer" />
        {!clue && !batch && !!reviewFiles.length && <button type="button" className="btn btn-sm"
          aria-haspopup="dialog" data-testid="board-text-state" onClick={e => openText(e.currentTarget)}>
          正文状态 · {textScope} {reviewFiles.length}{problems.length > 0 && ' · ' + problems.length + ' 需处理'}
        </button>}
        {loaded && <span className="muted small" data-testid="board-status">
          {clue ? <>
            {biText(`${items.length} 张卡片 · ${board.edges.length} 根线`, `${items.length} cards · ${board.edges.length} threads`)} ·{' '}
            <span aria-live="polite" className={saving === 'error' ? 'warn-text' : ''}>{saving === 'saved' ? biText('已保存', 'Saved') : saving === 'error' ? biText('保存失败', 'Save failed') : biText('保存中…', 'Saving…')}</span>
          </> : <>
            {!folded && <>{items.filter(it => it.type !== 'frame').length} 张卡片 · {counts.files - counts.dangling} 个文件{counts.dangling ? <span className="warn-text"> · 另有 {counts.dangling} 张卡片的文件已不在文枢</span> : null}{counts.kb ? ` · ${counts.kb} 张知识卡` : ''} · {board.edges.length} 条连线 ·{' '}</>}
            {folded && !readOnly && !archived && (autoGrid ? '自动布局 · ' : '手动布局 · ')}
            {folded && !!counts.dangling && <span className="warn-text">{counts.dangling} 个文件缺失 · </span>}
            {saving === 'saved' ? '已自动保存' : saving === 'error' ? <span className="warn-text">保存失败</span> : '保存中…'}
          </>}
        </span>}
      </div>

      <div
        ref={wrap}
        aria-busy={!loaded}
        style={loaded?undefined:{pointerEvents:'none'}}
        className={`pb-canvas ${clue ? 'pb-board skin-clue ' : ''}tool-${tool} edge-mode-${edgeMode} ${dropHot ? 'drop-hot' : ''}`}
        onMouseDown={onBgDown}
        onDragOver={(e) => {
          if (readOnly || !canDrop(e)) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'copy';
          setDropHot(true);
        }}
        onDragLeave={() => setDropHot(false)}
        onDrop={async (e) => {
          if (readOnly || !canDrop(e)) return;
          e.preventDefault();
          e.stopPropagation();
          setDropHot(false);
          const at = toWorld(e.clientX, e.clientY);
          const kbIds = kbIdsFromDrop(e);
          if (kbIds.length) return void addKnowledge(kbIds, { x: at.x - KB_CARD_W / 2, y: at.y - KB_CARD_H / 2 });
          setNewFiles(undefined);
          const r = await idsFromDrop(e, clue ? projectId : undefined);
          if (r.missing.length && !r.ids.length) toast('这些文件还不在文枢里。先把所在文件夹关联进来，再拖到画布上。', 'info');
          else if (r.missing.length) toast(`${r.missing.length} 个文件不在文枢里，没有加到画布`, 'info');
          await addFiles(r.ids, { x: at.x - CARD_W / 2, y: at.y - CARD_H / 2 });
        }}
        data-testid="board-canvas"
      >
        {chartPeek && <div className="pb-chart-return">
          <button type="button" autoFocus className="btn btn-sm" onMouseDown={e=>e.stopPropagation()}
            title="返回图表（Esc）" onClick={returnToChart}>返回图表</button>
          <span role="status">{chartPeek.ref} · {chartPeek.name}</span>
        </div>}
        {visual && visualCard && <div role="status" className="pb-visual-hint" data-testid="visual-source-hint">
          <b>{visual.ref} · {visual.kind}来源</b>
          <span>{visualName} · {visual.quote}</span>
        </div>}
        {textPeek && byId.has(textPeek.id) && <button type="button" className="btn btn-sm pb-text-return"
          autoFocus title="返回原视图（Esc）" onMouseDown={e=>e.stopPropagation()} onClick={returnFromText}>返回原视图</button>}
        {clue && clueJob.status === 'running' && <div className="clue-worker-status" role="status" onMouseDown={(e) => e.stopPropagation()}>
          <span>{clueJob.phase === 'linking' ? biText('正在核对关联', 'Checking relationships')
            : biText(`正在读第 ${Math.min(clueJob.total, clueJob.completed + 1)}/${clueJob.total} 份文件`, `Reading file ${Math.min(clueJob.total, clueJob.completed + 1)}/${clueJob.total}`)}</span>
          <button className="btn btn-xs" onClick={() => void api.clueCancel(projectId)}>{biText('取消', 'Cancel')}</button>
        </div>}
        {!readOnly && (selItems.length > 0 || edge) && (
          <div className="pb-selbar" role="group" aria-label={edge ? "连线操作" : "选中卡片操作"} onMouseDown={(e) => e.stopPropagation()} data-testid="board-selbar">
            {selItems.length > 0 && <b>已选 {selItems.length}</b>}
            {!clue&&!archived&&validSelection&&<button className="btn btn-xs" data-testid="compare-selection" onClick={startComparison}>对比方案</button>}
            {canPairAnalyze && (
              <button
                className="btn btn-xs v5-btn-relation"
                onClick={() => openPairDialog(selNonFrame[0], selNonFrame[1])}
                data-testid="board-pair-analyze"
              >
                <Icon name="ai" size={13} /> 生成关联卡
              </button>
            )}
            {canMultiSynthesis && (
              <button
                className="btn btn-xs v5-btn-synthesis"
                onClick={() => openSynthesisDialog(selNonFrame)}
                data-testid="board-multi-synthesis"
              >
                <Icon name="ai" size={13} /> 生成综合卡
              </button>
            )}
            {selNonFrame.length >= 1 && (
              <button
                className="btn btn-xs"
                onClick={() => setHarvestModal({ scopeKind: 'selection' })}
                data-testid="board-harvest-selection"
              >
                <Icon name="book" size={13} /> 提炼所选知识
              </button>
            )}
            {selItems.some((i) => i.type !== 'frame') && <button className="btn btn-xs" onClick={group} data-testid="board-group"><Icon name="frame" size={13} /> 成组</button>}
            {kb && selItems.some((i) => i.type !== 'frame' && i.type !== 'knowledge' && !linked(i)) && (
              <button className="btn btn-xs" onClick={() => void toKnowledge(selItems.map((i) => i.id))} data-testid="board-to-kb" title="用选中的卡片新建一条知识：文字进问题和回答，文件卡片成为出处"><Icon name="book" size={13} /> 加入知识库</button>
            )}
            {kb && selItems.some((i) => linked(i)) && !selItems.some((i) => i.type !== 'frame' && i.type !== 'knowledge' && !linked(i)) && (
              <button className="btn btn-xs" onClick={() => kb.open(selItems.map(linked).find((c) => c)!.id)} data-testid="board-open-kb"><Icon name="book" size={13} /> 打开已有知识</button>
            )}
            {selItems.length >= 2 && (
              <span role="group" aria-label="对齐与分布" className="pb-align">
                <button className="pb-tool" title="左对齐" onClick={() => align('left')} data-testid="align-left"><Icon name="alignLeft" size={15} /></button>
                <button className="pb-tool" title="顶端对齐" onClick={() => align('top')} data-testid="align-top"><Icon name="alignTop" size={15} /></button>
                <button className="pb-tool" title="水平居中" onClick={() => align('cx')}><Icon name="alignCx" size={15} /></button>
                <button className="pb-tool" title="垂直居中" onClick={() => align('cy')}><Icon name="alignCy" size={15} /></button>
                {selItems.length >= 3 && <button className="pb-tool" title="水平等距" onClick={() => align('dh')}><Icon name="distH" size={15} /></button>}
                {selItems.length >= 3 && <button className="pb-tool" title="垂直等距" onClick={() => align('dv')}><Icon name="distV" size={15} /></button>}
              </span>
            )}
            {selItems.some((i) => (i.type === 'note' && !i.meta?.derivedKind) || i.type === 'frame') && (
              <span className="pb-colors">
                {Object.keys(selItems.some((i) => i.type === 'note' && !i.meta?.derivedKind) ? COLOR_LABEL : FRAME_COLORS).map((c) => (
                  <button key={c} className="pb-color" title={COLOR_LABEL[c] ?? c} style={{ background: NOTE_COLORS[c] ?? FRAME_COLORS[c] }} onClick={() => setColor(c)} />
                ))}
              </span>
            )}
            {edge && (
              <>
                {usage ? <>
                  <b data-testid="source-usage">{usage.source.id} · {staleById.get(edge.to) ? '历史来源需复查' : usage.label}</b>
                  {!staleById.get(edge.to) && !usage.invalid && !!(usage.support + usage.counter) &&
                    <span>支持 {usage.support} · 反向 {usage.counter}</span>}
                  <button className="btn btn-xs" data-testid="link-snapshot"
                    onClick={() => setHistoryGrid({ source:edge.to, report:usage.report, ref:usage.source.id })}>查看历史片段</button>
                  <button className="btn btn-xs" data-testid="link-locate" onClick={() => locateInput(edge.from, edge.to)}>定位来源卡</button>
                </> : <b>{edge.kind === 'relation'
                  ? (clue ? biText('关联线', 'Relation') : '青蓝关联线')
                  : edge.kind === 'synthesis'
                    ? (clue ? biText('综合线', 'Synthesis') : '金橙综合线')
                    : (clue ? biText('连线', 'Thread') : '连线')}</b>}
                {clue && (edge.meta?.quotes?.length || edge.meta?.relationType === '矛盾冲突') && <button className="btn btn-xs" data-testid="clue-edge-sources" onClick={() => setClueThread(edge.id)}>
                  {biText('查看出处', 'View sources')}
                </button>}
                {(() => {
                  const ea = byId.get(edge.from);
                  const eb = byId.get(edge.to);
                  if (!ea || !eb || ea.type === 'frame' || eb.type === 'frame' || edge.kind === 'synthesis') return null;
                  return (
                    <button
                      className="btn btn-xs v5-btn-relation"
                      data-testid="edge-analyze-relation"
                      onClick={() => openPairDialog(ea, eb, edge.id, !!edge.meta?.cardId, edge.meta?.perspective)}
                    >
                      <Icon name="ai" size={13} /> {edge.meta?.cardId ? '重算关联' : 'AI 分析关联'}
                    </button>
                  );
                })()}
                <select aria-label="箭头方向" className="input input-xs" value={edge.arrow} onChange={(e) => commit({ ...board, edges: board.edges.map((x) => (x.id === edge.id ? { ...x, arrow: e.target.value as BoardEdge['arrow'] } : x)) })} data-testid="edge-arrow">
                  <option value="end">单向箭头 →</option>
                  <option value="both">双向 ↔</option>
                  <option value="none">无箭头 —</option>
                </select>
                <button className="btn btn-xs" data-testid="edge-label" onClick={async () => { const l = await promptDialog('连线上的文字', '例如：依据、改版、发给客户', edge.label); if (l !== null) commit({ ...boardRef.current, edges: boardRef.current.edges.map((x) => (x.id === edge.id ? { ...x, label: l } : x)) }); }}>标注文字</button>
                {clue && (edge.meta?.clueBend
                  ? <button className="btn btn-xs" data-testid="clue-reset-bend" onClick={() => commit(bendThread(boardRef.current, edge.id))}>
                    {biText('恢复默认弧度', 'Reset curve')}
                  </button>
                  : <span className="muted small">{biText('拖线身或圆点调弧度', 'Drag the thread or its handle to reshape it')}</span>)}
              </>
            )}
            <button className="btn btn-xs" onClick={deleteSel} data-testid="board-delete"><Icon name="x" size={13} /> {edge && !selItems.length ? '删除连线' : '从画布移除'}</button>
          </div>
        )}

        <div className="pb-world" data-thread-overview={clue && vp.zoom <= 0.5 && board.edges.length >= 100 ? true : undefined} style={{ transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})` }}>
          {clue && <ClueNoteGroups groups={noteGroups} />}
          <svg className="pb-edges" width="1" height="1" overflow="visible"
            onMouseDown={clue ? onClueThreadDown : undefined}
            onDoubleClick={clue ? async (ev) => {
              const id = (ev.target as Element).closest('[data-clue-edge]')?.getAttribute('data-clue-edge');
              const e = boardRef.current.edges.find((x) => x.id === id);
              if (!e) return;
              ev.stopPropagation();
              if (e.meta?.quotes?.length || e.meta?.relationType === '矛盾冲突') { setClueThread(e.id); return; }
              const l = await promptDialog(biText('连线上的文字', 'Thread label'), biText('例如：依据、改版、发给客户', 'For example: evidence or revision'), e.label);
              if (l !== null) commit({ ...boardRef.current, edges: boardRef.current.edges.map((x) => x.id === id ? { ...x, label: l } : x) });
            } : undefined}
            onClick={clue ? (ev) => {
              const target = ev.target as Element;
              if (!target.closest('[data-clue-analyze]')) return;
              const id = target.closest('[data-clue-edge]')?.getAttribute('data-clue-edge');
              const e = boardRef.current.edges.find((x) => x.id === id);
              if (e) {
                ev.stopPropagation();
                openPairDialog(byId.get(e.from)!, byId.get(e.to)!, e.id);
              }
            } : undefined}
          >
            <defs>
              <marker id="pb-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" style={{ fill: 'var(--pb-arrow)' }} /></marker>
              <marker id="pb-arrow-sel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" style={{ fill: 'var(--pb-arrow-on)' }} /></marker>
              <marker id="pb-arrow-relation" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" style={{ fill: 'var(--edge-relation)' }} /></marker>
              <marker id="pb-arrow-synthesis" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" style={{ fill: 'var(--edge-synthesis)' }} /></marker>
              {clue && <ClueDefs />}
            </defs>
            {displayEdges.map((e) => {
              const a = byId.get(e.from);
              const b = byId.get(e.to);
              if (!a || !b) return null;
              const kind: EdgeKind = e.kind ?? 'normal';
              const on = e.id === selEdge;
              const highlighted = visualEdges.includes(e);
              const direction = traced?.links.get(e.id);
              const label = highlighted ? visual!.ref + ' · ' + visual!.kind : direction ? direction.invalid ? '复核' : direction.support && direction.counter ? '正反'
                : direction.support ? '支持' : direction.counter ? '反向' : '未引' : e.label === '依据' && kind === 'synthesis' && b.meta?.latticeSnapshot &&
                e.meta?.cardId === b.id && e.meta.groupId === b.id ? '来源' : e.label;
              const dimmed = !highlighted && !!focusActiveIds && !(focusActiveIds.has(e.from) && focusActiveIds.has(e.to)) && (!!traced || !on);
              const showInlineAnalyze = kind === 'relation' && !e.meta?.cardId && a.type !== 'frame' && b.type !== 'frame' &&
                (!clue || !!clueConfig?.available && !e.meta?.quotes?.length);
              if (clue) return <ClueEdge key={e.id} edge={label === e.label ? e : { ...e, label }} from={a} to={b} selected={on} dimmed={dimmed} analyze={showInlineAnalyze} />;
              const p1 = edgePoint(a, center(b));
              const p2 = edgePoint(b, center(a));
              const mk = on || highlighted
                ? 'url(#pb-arrow-sel)'
                : kind === 'relation'
                  ? 'url(#pb-arrow-relation)'
                  : kind === 'synthesis'
                    ? 'url(#pb-arrow-synthesis)'
                    : 'url(#pb-arrow)';
              const mx = (p1.x + p2.x) / 2;
              const my = (p1.y + p2.y) / 2;
              const dPath = kind === 'synthesis' ? synthPath(p1, p2) : null;
              return (
                <g
                  key={e.id}
                  className={`pb-edge kind-${kind} ${on ? 'on' : ''} ${dimmed ? 'dimmed' : ''}`}
                  data-testid="board-edge"
                  data-edge-kind={kind}
                  data-direction={direction?.label}
                  data-visual-source={highlighted ? visual?.ref : undefined}
                  style={highlighted && !visibleEdges.includes(e) ? {pointerEvents:'none'} : undefined}
                  onMouseDown={(ev) => { ev.stopPropagation(); setSelEdge(e.id); setSel(new Set()); }}
                  onDoubleClick={readOnly ? undefined : async () => { const l = await promptDialog('连线上的文字', '例如：依据、改版、发给客户', e.label); if (l !== null) commit({ ...boardRef.current, edges: boardRef.current.edges.map((x) => (x.id === e.id ? { ...x, label: l } : x)) }); }}
                >
                  {dPath ? (
                    <>
                      <path d={dPath} className="pb-edge-hit" fill="none" />
                      <path d={dPath} className="pb-edge-line" markerEnd={e.arrow !== 'none' ? mk : undefined} markerStart={e.arrow === 'both' ? mk : undefined} />
                    </>
                  ) : (
                    <>
                      <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} className="pb-edge-hit" />
                      <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} className="pb-edge-line" markerEnd={e.arrow !== 'none' ? mk : undefined} markerStart={e.arrow === 'both' ? mk : undefined} />
                    </>
                  )}
                  {(label || showInlineAnalyze) && (
                    <foreignObject x={mx - 90} y={my - 14} width="180" height="28" style={{ overflow: 'visible' }}>
                      <div className={`pb-edge-label ${kind !== 'normal' ? `is-${kind}` : ''}`} data-testid="edge-label-text">
                        {label && <span>{label}</span>}
                        {showInlineAnalyze && (
                          <button
                            className="pb-edge-ai-btn"
                            data-testid="edge-inline-analyze"
                            onMouseDown={(ev) => ev.stopPropagation()}
                            onClick={(ev) => { ev.stopPropagation(); openPairDialog(a, b, e.id); }}
                          >
                            AI 分析关联
                          </button>
                        )}
                      </div>
                    </foreignObject>
                  )}
                </g>
              );
            })}
            {discoverList.map((s) => {
              const srcs = s.sourceItemIds.map((id) => byId.get(id)).filter((x): x is BoardItem => !!x);
              if (srcs.length < 2) return null;
              if (s.kind === 'relation') {
                const curve = clue ? clueCurve(cluePin(srcs[0]), cluePin(srcs[1]), s.id) : null;
                const p1 = edgePoint(srcs[0], center(srcs[1]));
                const p2 = edgePoint(srcs[1], center(srcs[0]));
                const mx = curve?.label.x ?? (p1.x + p2.x) / 2;
                const my = curve?.label.y ?? (p1.y + p2.y) / 2;
                return (
                  <g key={s.id} className="pb-edge-suggested is-relation" data-testid="suggested-edge" data-discover-kind="relation">
                    {curve ? <path d={curve.d} className="clue-string clue-pending" markerEnd="url(#clue-arrow-pending)" />
                      : <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} className="pb-edge-line suggested" markerEnd="url(#pb-arrow-relation)" />}
                    <foreignObject x={mx - 120} y={my - 16} width="240" height="32" style={{ overflow: 'visible' }}>
                      <div className="pb-suggest-pill is-relation" onMouseDown={(ev) => ev.stopPropagation()}>
                        <span>{s.relationType || '发现关联'}</span>
                        <button onClick={() => void acceptSuggestion(s)} disabled={discoverBusyId !== null} data-testid="canvas-discover-accept">采纳</button>
                        <button onClick={() => dismissSuggestion(s.id)} disabled={discoverBusyId === s.id} data-testid="canvas-discover-dismiss">忽略</button>
                      </div>
                    </foreignObject>
                  </g>
                );
              }
              const cx = Math.round(srcs.reduce((sum, x) => sum + x.x + x.w / 2, 0) / srcs.length);
              const cy = Math.round(srcs.reduce((sum, x) => sum + x.y + x.h / 2, 0) / srcs.length);
              return (
                <g key={s.id} className="pb-edge-suggested is-synthesis" data-testid="suggested-edge" data-discover-kind="synthesis">
                  {srcs.map((src) => {
                    if (clue) return <path key={src.id} d={clueCurve(cluePin(src), { x: cx, y: cy }).d} className="clue-string clue-pending" />;
                    const p1 = edgePoint(src, { x: cx, y: cy });
                    return <path key={src.id} d={synthPath(p1, { x: cx, y: cy })} className="pb-edge-line suggested" />;
                  })}
                  <foreignObject x={cx - 130} y={cy - 18} width="260" height="36" style={{ overflow: 'visible' }}>
                    <div className="pb-suggest-pill is-synthesis" onMouseDown={(ev) => ev.stopPropagation()}>
                      <span>{s.title}</span>
                      <button onClick={() => void acceptSuggestion(s)} disabled={discoverBusyId !== null} data-testid="canvas-discover-accept">采纳</button>
                      <button onClick={() => dismissSuggestion(s.id)} disabled={discoverBusyId === s.id} data-testid="canvas-discover-dismiss">忽略</button>
                    </div>
                  </foreignObject>
                </g>
              );
            })}
            {linkDraft && byId.get(linkDraft.from) && (() => {
              const a = byId.get(linkDraft.from)!;
              if (clue) return <path d={clueCurve(cluePin(a), linkDraft).d} className="clue-string clue-draft" />;
              const p = edgePoint(a, linkDraft);
              const mk = edgeMode === 'relation' ? 'url(#pb-arrow-relation)' : edgeMode === 'synthesis' ? 'url(#pb-arrow-synthesis)' : 'url(#pb-arrow-sel)';
              return <line x1={p.x} y1={p.y} x2={linkDraft.x} y2={linkDraft.y} className={`pb-edge-line draft mode-${edgeMode}`} markerEnd={mk} />;
            })()}
          </svg>
          {ordered.map((it) => (
            <BoardItemView
              key={it.id}
              it={it}
              file={it.fileId !== null ? files.get(it.fileId) : undefined}
              textInfo={it.fileId !== null ? textInfo[it.fileId] : undefined}
              fstate={it.fileId !== null ? fileState[it.fileId] : undefined}
              kbCard={linked(it)}
              clue={clue}
              clueNumberValue={numbers.get(it.id)}
              clueOptionNumber={optionNumbers.get(it.id)}
              clueArchived={archived}
              clueClosed={readOnly}
              frozen={readOnly}
              premiseWarning={changedPremises.length > 0 && (it.type === 'frame' || changedPremises.some((alert) => alert.itemId === it.id))}
              onClueInspect={it.meta?.clueExtract ? () => setClueDocument(it.meta!.clueExtract!) : undefined}
              clueEvidence={it.fileId === null ? undefined : evidence[it.fileId]}
              onOpenSource={it.meta?.clueFact && files.has(it.meta.clueFact.fileId)
                ? () => onSelect(it.meta!.clueFact!.fileId)
                : it.fileId === null ? undefined : () => onSelect(it.fileId!)}
              selected={sel.has(it.id)}
              single={!readOnly && single?.id === it.id}
              editing={!readOnly && editing === it.id}
              textLocated={textPeek?.id === it.id || chartPeek?.source === it.id}
              sourceEdges={availableEdges}
              lookupCard={id=>byId.get(id)}
              onLocateChart={(ref,trigger,name)=>locateChart(it,ref,trigger,name)}
              locating={!!chartPeek || !!textPeek}
              dimmed={chartPeek?.source !== it.id && origin !== it.id && !(origin && visual?.id === it.id) && textPeek?.id !== it.id && isItemDimmed(it)}
              visualOrigin={origin === it.id}
              onVisual={(button,ref,kind,quote,fileLabel) => {
                const snapshot = it.meta?.latticeSnapshot;
                if (ref && snapshot && !trace && !chartPeek) setVisual({id:it.id,ref,snapshot,button,kind,quote,fileLabel});
                else setVisual(prev => prev?.button === button ? undefined : prev);
              }}
              traceBadge={origin === it.id && visual ? visual.ref + ' · ' + visual.kind + '来源' : traced?.badges.get(it.id)}
              traceModel={traced?.target === it.id ? traced.model : undefined}
              onTrace={model => {
                const snapshot = it.meta?.latticeSnapshot;
                if (!snapshot) return;
                setTrace(traced?.target === it.id && traced.model === model ? undefined : { id: it.id, model, snapshot });
              }}
              stale={it.meta?.taskSource ? (staleById.get(it.meta.taskSource) ?? true) : (staleById.get(it.id) ?? false)}
              orderIssue={orderIssues[it.id]||fulfillment[it.id]} onOrderDecision={()=>setOrderFocus(it.id)}
              compareState={compareStates.get(it.id)}
              onToggleTask={() => toggleTask(it.id)}
              pendingResynth={pendingResynthId === it.id}
              canPromote={!!kb}
              onDown={(e) => onItemDown(e, it)}
              onResize={(e) => onResizeDown(e, it)}
              onLink={(e) => onLinkHandleDown(e, it)}
              onEdit={() => (it.meta?.comparison?setComparing({id:it.id,ids:[]}):it.meta?.orderDecision?setOrderFocus(it.id):it.type === 'file' ? it.fileId && fileState[it.fileId] === 'ok' && attempt(() => api.openFile(it.fileId!))
                : readOnly || it.type === 'knowledge' ? undefined : setEditing(it.id))}
              onText={(t) => { setText(it.id, t); setEditing(null); }}
              onToggleCollapse={() => void toggleDerivedMeta(it, { collapsed: !it.meta?.collapsed })}
              onToggleLock={() => void toggleDerivedMeta(it, { locked: !it.meta?.locked })}
              onHistory={(metric,date)=>{
                const saved=readSnapshot(it.meta?.latticeSnapshot??'');
                if(saved)setHistoryGrid({source:it.id,report:saved,metric,date});
                else toast('无法读取历史矩阵，原卡摘要仍可查看','error');
              }}
              onRecompute={() => recomputeDerivedCard(it)}
              onPromoteKb={() => void promoteDerivedCard(it)}
              onOpenKb={(id) => kb?.open(id)}
              onMenu={(e) => (readOnly ? undefined : it.type === 'file' ? fileMenu(e, it) : it.type === 'knowledge'
                ? openContextMenu(e, [...(linked(it) ? [{ label: '打开这条知识', testid: 'card-open-kb', onClick: () => kb?.open(it.kbId!) }] : []), { label: '从画布移除（知识库里的条目不动）', onClick: () => { setSel(new Set([it.id])); setTimeout(() => deleteSel(), 0); } }])
                : openContextMenu(e, [
                  { label: '编辑文字', onClick: () => setEditing(it.id) },
                  ...(clue && it.type === 'note' ? [
                    { label: biText('设为选项', 'Set as option'), onClick: () => setClueRole(it.id, 'option') },
                    { label: biText('设为前提', 'Set as premise'), onClick: () => setClueRole(it.id, 'premise') },
                    { label: biText('设为疑问', 'Set as hypothesis'), onClick: () => setClueRole(it.id, 'hypothesis') },
                  ] : []),
                  ...(it.meta?.derivedKind ? [{ label: '升格进知识库', testid: 'card-promote-kb-menu', onClick: () => void promoteDerivedCard(it) }] : it.type === 'frame' ? [] : kbMenu(sel.has(it.id) && sel.size > 1 ? [...sel] : [it.id])),
                  { label: '从画布移除', onClick: () => { setSel(new Set([it.id])); setTimeout(() => deleteSel(), 0); } },
                ]))}
            />
          ))}
          {!readOnly && tool === 'select' && edge && gripFrom && gripTo && visibleEdges.includes(edge) &&
            <ClueBendGrip edge={edge} from={gripFrom} to={gripTo} onDown={onClueThreadDown} />}
        </div>
        {clue && <>
          {!!items.length && <ClueLegend showRejected={showRejected} onShowRejected={setShowRejected} count={board.edges.filter((edge) => edge.meta?.status === 'rejected').length} />}
          {decision && <DecisionReasoningPanel decision={decision} board={decisionBoard} today={ymd()}
            onScore={() => setDecisionOpen(true)} onFocus={(ids, edgeId) => {
              const target = byId.get(ids[0]);
              setSel(new Set(ids));
              setSelEdge(edgeId ?? null);
              if (target) centerOn(target);
            }} />}
          {!simpleStart && <>
          <div className="clue-tools" role="toolbar" aria-label={biText('线索墙工具', 'Clue wall tools')}
            onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            {readOnly ? toolButtons.slice(0, 2) : toolButtons}
          </div>
          <div className="clue-view-tools" role="toolbar" aria-label={biText('视图与历史', 'View and history')}
            onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            {viewButtons}
          </div>
          </>}
        </>}
        {clue && timelineOpen && <div className="clue-wall-timeline" data-testid="clue-wall-timeline" onMouseDown={(e) => e.stopPropagation()}>
          {datedEvidence.length ? datedEvidence.map(({ date, quote }) => <button key={quote.itemId} onClick={() => {
            const item = byId.get(quote.itemId);
            if (item) { setSel(new Set([item.id])); setSelEdge(null); centerOn(item); }
            onSelect(quote.fileId);
          }} title={quote.snippet}><time>{date}</time><span>{files.get(quote.fileId)?.name}</span></button>)
            : <span>{biText('识别出文件日期后会在这里显示。', 'Recognized document dates appear here.')}</span>}
        </div>}
        {clue && changedPremises.length > 0 && <button className="clue-premise-alert" onMouseDown={(e) => e.stopPropagation()}
          onClick={() => { const alert = byId.get(changedPremises[0].itemId); if (alert) { setSel(new Set([alert.id])); centerOn(alert); } }}>
          {biText(`前提变了 · ${changedPremises.length}`, `Assumptions changed · ${changedPremises.length}`)}
        </button>}
        {box && (
          <div className="pb-box" style={{
            left: Math.min(box.x1, box.x2) * vp.zoom + vp.x, top: Math.min(box.y1, box.y2) * vp.zoom + vp.y,
            width: Math.abs(box.x2 - box.x1) * vp.zoom, height: Math.abs(box.y2 - box.y1) * vp.zoom,
          }} />
        )}
        {loaded && !items.length && (
          <div className="pb-empty">
            {clue ? <div className="clue-empty-art" aria-hidden="true"><Icon name="board" size={32} /></div> : <Folio/>}
            {readOnly ? <h3>{biText('暂无卡片', 'No cards')}</h3> : <>
              <h3>{clue ? biText('把项目资料钉上线索墙', 'Pin project files to the clue wall') : '添加第一张卡片'}</h3>
              <p>{biText('可从素材库拖入文件，原文件保留在原处。', 'Drag files from the library. Originals stay in place.')}</p>
              {!drawer && !kbDrawer && !discoverOpen && tool === 'select' &&
                <div className="pb-start" onMouseDown={e => e.stopPropagation()}>
                  {simpleStart && <button className="btn btn-primary" data-testid="board-add-files" onClick={toggleFiles}>{biText('添加文件', 'Add files')}</button>}
                  {simpleStart && kb && <button className="btn" data-testid="board-add-kb" onClick={() => setKbDrawer(true)}>{biText('添加知识', 'Add knowledge')}</button>}
                  <button className="btn" data-testid="empty-note" onClick={() => addItem('note', viewCenter())}>{biText('写便签', 'Write a note')}</button>
                </div>}
            </>}
          </div>
        )}
        {drawer && <LibraryDrawer state={state} onClose={() => setDrawer(false)} onAdd={(ids) => addFiles(ids, viewCenter())} onSelect={onSelect} />}
        {kbDrawer && kb && <KnowledgeDrawer onBoard={new Set(items.filter((i) => i.type === 'knowledge' && i.kbId !== null).map((i) => i.kbId!))} dataVersion={dataVersion} onClose={() => setKbDrawer(false)} onAdd={(ids) => addKnowledge(ids)} onOpen={kb.open} />}
        {discoverOpen && (
          <BoardDiscoverPanel
            suggestions={discoverList}
            busy={discoverBusy}
            busyId={discoverBusyId}
            onRefresh={() => void runDiscover()}
            onAccept={(s) => void acceptSuggestion(s)}
            onDismiss={dismissSuggestion}
            onFocus={focusSuggestion}
            onClose={() => setDiscoverOpen(false)}
          />
        )}
      </div>

      {batch && <section className="pb-batch" data-testid="batch-actions" aria-label="新增文件操作">
        <div role="status">
          <strong>已加入 {batch.ids.length} 个文件{batch.skipped > 0 && ' · 跳过 ' + batch.skipped + ' 个'}</strong>
          <div>
            <button type="button" className="pb-batch-locate" aria-haspopup="dialog" onClick={e => openText(e.currentTarget)}>正文状态 · {indexedCount}/{reviewFiles.length} 有索引</button>
            <button type="button" className="pb-batch-locate" onClick={() => fit(selItems)}>定位本批</button>
          </div>
          <small>{batch.ids.length > 80 ? '每次最多分析 80 张卡片，请分批选择。' : '先预览本批资料，确认后再分析。'}</small>
        </div>
        {batch.ids.length <= 80 && <>
          <button type="button" onClick={e => void openBatch('ordinary',e.currentTarget)}>
            <strong>普通分析</strong><small>提取要点、数据和时间</small>
          </button>
          <button type="button" onClick={e => void openBatch('grid',e.currentTarget)}>
            <strong>思维格栅交叉分析</strong><small>对照多种解释和正反证据</small>
          </button>
        </>}
        <button type="button" className="btn btn-sm" onClick={() => {
          setNewFiles(undefined);
          analysisTrigger.current?.focus({preventScroll:true});
        }}>仅保留文件</button>
      </section>}
      {textTrigger && <Modal title={textScope + '文件的正文状态'} className="pb-text-review" width={540} onClose={closeText}
        footer={<>
          <button type="button" className="btn" autoFocus disabled={checkingText} onClick={() => void refreshText()}>
            {checkingText ? '刷新中…' : '刷新状态'}
          </button>
          <button type="button" className="btn btn-primary" onClick={closeText}>返回看板</button>
        </>}>
        <div role="status">{textNotice && textNotice + ' · '}{indexedCount} / {reviewFiles.length} 个文件有正文索引</div>
        <p>分析范围以预览中的片段为准。刷新只检查本地状态。</p>
        <label className="pb-text-filter">
          <input ref={textFilterRef} type="checkbox" checked={onlyProblems} onChange={e => setOnlyProblems(e.target.checked)} />
          只看需处理的文件（{problems.length}）
        </label>
        {onlyProblems && !problems.length && <p role="status">当前范围没有需要处理的文件。</p>}
        {(onlyProblems ? problems : reviewFiles).map(({item,info,file,state}) => <section key={item.id} onFocusCapture={e => {lastTextControl.current = e.target;}}>
          <div>
            <strong>{(item.fileId !== null && files.get(item.fileId)?.name) || item.fileName}</strong>
            <b data-indexed={!!info?.indexed}>{info?.label ?? '未取得索引状态'}</b>
            <small>{info?.detail ?? '请确认文件仍在文枢中。'}</small>
            {file && info?.canRetry && !archived && !readOnly && <button type="button" className="btn btn-sm pb-text-retry"
              disabled={checkingText} onClick={e => {
                e.currentTarget.parentElement?.querySelector('summary')?.focus({preventScroll:true});
                void refreshText(file.id);
              }}>重新提取正文</button>}
            {file && <details>
              <summary>文件详情</summary>
              <small>{state === 'offline' ? '文件夹离线' : state === 'missing' ? '原件缺失' : '原件位置'} · {file.path}</small>
              <small>{file.size.toLocaleString()} 字节 · 修改于 {new Date(file.mtime).toLocaleString()}</small>
            </details>}
          </div>
          <button type="button" className="btn btn-sm" aria-label={'定位卡片 · ' + ((item.fileId !== null && files.get(item.fileId)?.name) || item.fileName)} onClick={() => {
            setTextPeek({id:item.id,original:textPeek?.original ?? vpRef.current,trigger:textTrigger});
            closeText();
            centerOn(item);
          }}>定位卡片</button>
        </section>)}
      </Modal>}
      {cluePanel === 'comparison' && <ClueComparison projectId={projectId} items={items} edges={board.edges} files={files} decision={decision}
        history={clueConfig?.settings.inquiries ?? []} readOnly={readOnly || archived}
        onRecord={async (records) => setClueConfig(await api.clueSaveSettings(projectId,{inquiries:records}))}
        onClose={() => setCluePanel(null)} onOpen={(id) => {setCluePanel(null);onSelect(id);}}
        onFocus={(id) => {setCluePanel(null);const i = byId.get(id);if(i){setSel(new Set([id]));setSelEdge(null);centerOn(i);}}}
        onThread={(id) => {setCluePanel(null);setClueThread(id);}}/>}
      {cluePanel === 'charts' && <ClueCharts items={items} files={files} onOpen={(id) => { setCluePanel(null); onSelect(id); }} onClose={() => setCluePanel(null)} />}
      {clue && decisionOpen && <DecisionWorkbench projectId={projectId} decision={decision} board={decisionBoard} readOnly={archived || readOnly}
        busy={decisionBusy} sources={decisionSources} onAction={changeScore} onAddEvidence={addDecisionEvidence}
        onOpenProject={(id) => { setDecisionOpen(false); onOpenProject(id); }} onPrepare={flush}
        onClose={() => setDecisionOpen(false)} onOpenFile={(id) => { setDecisionOpen(false); onSelect(id); }} />}
      {clue && decision && lifecycleOpen && <DecisionLifecycle projectId={projectId} decision={decision} items={items} busy={decisionBusy}
        onClose={() => setLifecycleOpen(false)} onAction={changeScore} onExport={exportDecision} onReopen={recreateDecision} />}
      {clue && premiseEditor && byId.has(premiseEditor) && <PremiseEditor item={byId.get(premiseEditor)!} files={decisionBoard.files}
        onClose={() => setPremiseEditor(null)} onSave={(premise) => savePremise(premiseEditor, premise)} />}
      {cluePanel === 'decision' && clueConfig && <ClueDecision items={items} files={files} question={clueConfig.settings.decisionQuestion}
        conflicts={pendingClueEdges.filter((edge) => edge.meta?.relationType === '矛盾冲突').length}
        canAnalyze={clueConfig.available && clueJob.status !== 'running'} onClose={() => setCluePanel(null)}
        onOpen={(id) => { setCluePanel(null); onSelect(id); }}
        onApply={(question, analyze) => void attempt(async () => {
          setClueConfig(await api.clueSaveSettings(projectId, { decisionQuestion: question }));
          if (analyze) { setCluePanel(null); await runClueAi(); }
        })} />}
      {cluePanel === 'options' && clueConfig && <ClueOptions config={clueConfig} job={clueJob} pending={pendingClueEdges}
        onClose={() => setCluePanel(null)} onOpenThread={(id) => { setCluePanel(null); setClueThread(id); }}
        onConfirmAll={() => markClueEdges(pendingClueEdges.filter((edge) => edge.meta?.relationType !== '矛盾冲突').map((edge) => edge.id), 'confirmed')}
        onRetry={() => void runClueAi(clueJob.failures.map((f) => f.itemId))}
        onSave={(patch) => void attempt(async () => setClueConfig(await api.clueSaveSettings(projectId, patch)))} />}
      {clueDocument && <ClueDocumentReview onQuestion={() => {setClueDocument(null);setCluePanel('decision');}} extract={clueDocument} files={files} readOnly={readOnly}
        onOpen={(id) => { setClueDocument(null); onSelect(id); }} onClose={() => setClueDocument(null)} onSplit={splitClueNotes} />}
      {board.edges.filter((e) => e.id === clueThread).map((edge) => <ClueThreadReview key={edge.id} edge={edge} files={files}
        readOnly={readOnly}
        endpoints={items.filter((item) => item.id === edge.from || item.id === edge.to)}
        onOpen={(id) => { setClueThread(null); onSelect(id); }} onClose={() => setClueThread(null)}
        onSetStatus={(status, reason) => markClueEdges([edge.id], status, reason)} />)}

      {comparisonsOpen&&<Modal title="方案对比" width={680} className="od-dialog" onClose={()=>showComparisons(false)}
       footer={!readOnly&&!archived&&<button className="btn btn-primary" onClick={startComparison}>新建对比</button>}>
       <div className="bc-list">{comparisonCards.slice().sort((a,b)=>a.meta!.comparison!.due.localeCompare(b.meta!.comparison!.due)).map(i=>{
        const c=i.meta!.comparison!;
        return <button key={i.id} onClick={()=>{showComparisons(false);setComparing({id:i.id,ids:[]})}}>
         <b>{c.question}</b><span>{compareStates.get(i.id)}</span>
         <small>{[c.owner,c.due,chosen(c)].filter(Boolean).join(' · ')}</small></button>
       })}</div>
      </Modal>}
      {comparing&&<ComparisonDialog key={comparing.id} ctx={compareContext} ids={comparing.ids} initial={currentCompare?.meta?.comparison}
       analysis={{projectId,preserve:layoutMode==='off',prepare:async()=>{
         if(saving==='error')throw Error('请先保存看板再开始分析');
         await flush();
       },apply:applyReport}}
       readOnly={readOnly||archived||!!currentCompare?.meta?.locked} close={()=>setComparing(undefined)} locate={locateCompare} submit={recordComparison}/>}
      {orderFocus!==null&&<OrderDecisionDesk projectId={projectId} issues={orderIssues} alerts={fulfillment} cards={orderCards} initial={orderFocus} readOnly={archived||readOnly}
        close={()=>setOrderFocus(null)}
        locate={id=>{setOrderFocus(null);const card=byId.get(id);if(card){setSelEdge(null);setSel(new Set([id]));centerOn(card)}}}
        apply={async(id,value,revision)=>{
         const card=boardRef.current.items.find(i=>i.id===id);
         if(!card?.meta?.orderDecision||(!revision&&!value.choice)||card.meta.locked||archived||readOnly||saving==='error')throw Error('卡片已变化，请重新打开');
         const signature=reviewDigest(JSON.stringify(card.meta.orderDecision));
         if(saveTimer.current||saving==='saving')await flush();
         const saved=revision?(await api.recheckOrder(projectId,id,signature,revision)).current:await api.recordOrderChoice(projectId,id,signature,value.choice!);
         if(revision)setOrderIssues(old=>{const next={...old};delete next[id];return next});
         const patch=(b:Snap)=>({...b,items:b.items.map(i=>i.id===id?{...i,meta:{...i.meta,orderDecision:saved}}:i)});
         // Undoing a move or a link may not silently undo a human decision.
         for(const entry of [...hist.current.past,...hist.current.future])entry.board=patch(entry.board);
         boardRef.current=patch(boardRef.current);setBoard(boardRef.current);
         onChanged();
        }}/>}
      {showChecks && <CheckOverview result={reviewResult} saving={saving} edges={board.edges} suspended={locatingCheck || (!!reviewKey && !!gridIds && !readOnly && !archived)}
        unavailable={item=>{
          if(saving!=='saved') return saving==='error'?'看板保存失败，请先重试保存。':'正在保存看板，请稍候。';
          if(item.type==='file' && (!item.fileId || !files.has(item.fileId) || fileState[item.fileId]!=='ok'))
            return '文件已移除或离线，请先恢复文件。';
          if(item.type==='knowledge'){
            const entry=item.kbId && kbCards.get(item.kbId);
            if(!entry || entry.stale || entry.missing || entry.draft) return '知识卡片不可用，请先核对知识库。';
          }
          if(staleById.get(item.id)) return '来源卡片本身需要复查，请先更新。';
          return '';
        }}
        recheck={readOnly || archived ? undefined : (card,key)=>{
          setBatchMode(undefined);batchTrigger.current=null;
          setReviewResult(undefined);setReviewKey(key);setGridIds([card]);
        }} notices={notices} items={items} stale={staleById}
        onRecord={readOnly || archived ? undefined : (id, record) => {
          const current = boardRef.current;
          commit({ ...current, items: current.items.map(item => item.id === id && item.meta?.taskSource
            ? { ...item, meta: { ...item.meta, checkRecord: record } } : item) });
        }}
        onToggle={readOnly || archived ? undefined : toggleTask}
        onClose={() => setShowChecks(false)}
        onLocate={(id,returnToSource) => {
          const item = boardRef.current.items.find((it) => it.id === id);
          if (!item) return;
          if(returnToSource) setLocatingCheck(true);
          else setShowChecks(false);
          setSelEdge(null);
          setSel(new Set([id]));
          centerOn(item);
        }} />}
      {quoteTrigger && groupedQuotes && traced && <QuoteList quotes={traced.quotes}
        judgment={traced.report.rows.find(row => row.model === traced.model)!.judgment}
        onPick={openQuote} onClose={() => {
          setQuoteTrigger(undefined);
          quoteTrigger.focus({preventScroll:true});
        }} />}
      {attendance && <Attendance key={projectId} project={projectId} files={items.filter(i=>i.type==='file')} onClose={()=>setAttendance(false)}/>}
      {historyGrid&&<LatticeDialog projectId={projectId} ids={[]} history={{ ...historyGrid, impacts, previous:revisionParent?items.find(i=>i.id===revisionParent)?.meta??undefined:undefined, stale: !!staleById.get(historyGrid.source), warnings: kbWarnings.get(historyGrid.source) }}
        findingReview={{
          entries:items.find(i=>i.id===historyGrid.source)?.meta?.findingReviews?.entries??[],
          save:readOnly || archived || staleById.get(historyGrid.source)?undefined:(index,entry)=>{
            const current=boardRef.current;
            const card=current.items.find(i=>i.id===historyGrid.source);
            const snapshot=card?.meta?.latticeSnapshot;
            if (!card || !snapshot || readSnapshot(snapshot)?.key!==historyGrid.report.key) return;
            const entries=(card.meta?.findingReviews?.entries??[]).filter(e=>e.index!==index);
            if (entry) entries.push(entry);
            const findingReviews=entries.length?{digest:reviewDigest(snapshot),entries}:undefined;
            commit({...current,items:current.items.map(i=>i===card?{...i,meta:{...i.meta,findingReviews}}:i)});
          }
        }}
        tasks={checkTasks(board, historyGrid.source, historyGrid.report)}
        onCreateTasks={readOnly || archived ? undefined : (ids,keepOpen) => {
          const next = addCheckTasks(boardRef.current, historyGrid.source, ids, () => newId('ge'));
          commit(next);
          if(keepOpen) return;
          const created = boardRef.current.items.filter((item) => ids.includes(item.id));
          setHistoryGrid(null);
          setQuoteTrigger(undefined);
          setSel(new Set(created.map((item) => item.id)));
          if (created.length) centerOn(created[0]);
        }}
        onClose={()=>{setHistoryGrid(null); historyGrid.trigger?.focus({preventScroll:true});}} onApply={()=>{}}
        onLocate={id => locateInput(id, historyGrid.source)}/>}
      {gridIds && !readOnly && !archived && <LatticeDialog projectId={projectId} fileForCard={card => byId.get(card)} ids={gridIds} reviewKey={reviewKey} batchMode={batchMode} preserveLayout={layoutMode === 'off'}
        onClose={()=>{
          setGridIds(null);
          if(reviewKey){setReviewKey(undefined);return;}
          (batchTrigger.current?.isConnected ? batchTrigger.current : analysisTrigger.current)?.focus({preventScroll:true});
        }}
        onLocate={id=>{const it=boardRef.current.items.find(i=>i.id===id);if(it){setGridIds(null);if(reviewKey){setReviewKey(undefined);setShowChecks(false);}setSel(new Set([id])); centerOn(it);}}}
        onApply={(report, automatic, risks)=>{
          const reportId=applyReport(report,automatic,risks);
          setGridIds(null);
          if(reviewKey){
            setReviewResult({id:reportId,key:reviewKey,card:gridIds[0]});
            setReviewKey(undefined);
          }
          setSelEdge(null);
          const card=boardRef.current.items.find(i=>i.id===reportId)!;
          setSel(new Set([card.id]));
          centerOn(card);
        }}/>}
      {harvestModal && (
        <BoardHarvestModal
          projectId={projectId}
          state={state}
          items={items}
          selectedIds={[...sel]}
          initialScopeKind={harvestModal.scopeKind}
          onClose={() => setHarvestModal(null)}
          onApplied={async () => {
            await reload(true);
            onChanged();
          }}
        />
      )}

      {perspModal && (
        <BoardPerspectiveDialog
          title={perspModal.title}
          subtitle={perspModal.subtitle}
          kind={perspModal.kind}
          defaultPerspective={perspModal.defaultPerspective}
          busy={perspBusy}
          onClose={() => setPerspModal(null)}
          onSubmit={submitPerspective}
        />
      )}
    </div>
  );
}

function CardSummary({ text, lead }: { text: string; lead: boolean }) {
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

function BoardItemView({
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

function LibraryDrawer({ state, onClose, onAdd, onSelect }: { state: AppState; onClose: () => void; onAdd: (ids: number[]) => void; onSelect: (id: number) => void }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<FileRow[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  useEffect(() => {
    const t = setTimeout(() => void api.query({ q, sort: 'mtime_desc', limit: 80 }).then(setRows), q ? 180 : 0);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="pb-drawer" onMouseDown={(e) => e.stopPropagation()} data-testid="board-drawer">
      <div className="row center gap" style={{ marginBottom: 6 }}>
        <b>素材库</b>
        <span className="muted small">拖到画布上，或选中后点「加到画布」</span>
        <span className="spacer" />
        <button className="icon-btn" onClick={onClose}><Icon name="x" size={14} /></button>
      </div>
      <input className="input input-sm" placeholder="搜索文件…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="drawer-search" style={{ width: '100%' }} />
      <div className="pb-drawer-list">
        {rows.map((f) => (
          <div
            key={f.id}
            className={`pb-drawer-row ${picked.has(f.id) ? 'on' : ''}`}
            draggable
            onDragStart={(e) => setDragIds(e, picked.has(f.id) ? [...picked] : [f.id])}
            onClick={(e) => {
              const n = new Set(e.ctrlKey || e.shiftKey ? picked : []);
              if (n.has(f.id)) n.delete(f.id);
              else n.add(f.id);
              setPicked(n);
            }}
            onDoubleClick={() => onSelect(f.id)}
            title={f.path}
            data-testid="drawer-row"
          >
            <div className="pb-drawer-thumb"><Thumb f={f} hover={false} /></div>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="pb-fname"><FileLabel name={f.name} /></div>
              <div className="muted small">{f.category ?? '未分类'} · {fmtDate(f.mtime)}</div>
            </div>
          </div>
        ))}
        {!rows.length && <div className="muted small pad-s">没有找到文件。</div>}
      </div>
      <button className="btn btn-sm btn-primary" disabled={!picked.size} onClick={() => { onAdd([...picked]); setPicked(new Set()); }} data-testid="drawer-add">加到画布{picked.size ? `（${picked.size}）` : ''}</button>
      <div className="muted small" style={{ marginTop: 4 }}>{state.counts.all} 个文件可选 · 按住 Ctrl 多选</div>
    </div>
  );
}

/** 「添加知识」: knowledge entries to drag onto the canvas (or pick and add). */
function KnowledgeDrawer({ onBoard, dataVersion, onClose, onAdd, onOpen }: { onBoard: Set<number>; dataVersion: number; onClose: () => void; onAdd: (ids: number[]) => void; onOpen: (id: number) => void }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<KbEntry[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  useEffect(() => {
    const t = setTimeout(() => void api.kbList({ q, sort: 'updated_desc' }).then((r) => setRows(r.entries.slice(0, 80))), q ? 180 : 0);
    return () => clearTimeout(t);
  }, [q, dataVersion]);
  return (
    <div className="pb-drawer" onMouseDown={(e) => e.stopPropagation()} data-testid="board-kb-drawer">
      <div className="row center gap" style={{ marginBottom: 6 }}>
        <b style={{ whiteSpace: 'nowrap' }}>知识库</b>
        <span className="muted small">拖到画布，或选中后点下方按钮</span>
        <span className="spacer" />
        <button className="icon-btn" onClick={onClose}><Icon name="x" size={14} /></button>
      </div>
      <input className="input input-sm" placeholder="搜索知识…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="kb-drawer-search" style={{ width: '100%' }} />
      <div className="pb-drawer-list">
        {rows.map((e) => (
          <div
            key={e.id}
            className={`pb-drawer-row pb-kb-row ${picked.has(e.id) ? 'on' : ''}`}
            draggable
            onDragStart={(ev) => setDragKb(ev, picked.has(e.id) ? [...picked] : [e.id])}
            onClick={(ev) => {
              const n = new Set(ev.ctrlKey || ev.shiftKey ? picked : []);
              if (n.has(e.id)) n.delete(e.id);
              else n.add(e.id);
              setPicked(n);
            }}
            onDoubleClick={() => onOpen(e.id)}
            title={e.question}
            data-testid="kb-drawer-row"
          >
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="pb-fname">{e.question}</div>
              <div className="muted small">{e.type || '未分类型'} · {OWNER_LABEL[e.owner]}{e.stale ? ' · 可能过期' : ''}{onBoard.has(e.id) ? ' · 已在画布上' : ''}</div>
            </div>
          </div>
        ))}
        {!rows.length && <div className="muted small pad-s">{q ? '没有找到知识。' : '知识库里还没有条目。'}</div>}
      </div>
      <button className="btn btn-sm btn-primary" disabled={!picked.size} onClick={() => { onAdd([...picked]); setPicked(new Set()); }} data-testid="kb-drawer-add">放到画布{picked.size ? `（${picked.size}）` : ''}</button>
      <div className="muted small" style={{ marginTop: 4 }}>卡片只是指向知识库里的条目，不会复制内容 · 按住 Ctrl 多选</div>
    </div>
  );
}

// ================================================================================================ file list

function ProjectFiles({ projectId, state, onSelect }: { projectId: number; state: AppState; onSelect: (id: number) => void }) {
  const [b, setB] = useState<BoardData | null>(null);
  const [noteFiles, setNoteFiles] = useState<FileRow[]>([]);
  useEffect(() => {
    void api.getBoard(projectId).then(setB);
    void api.noteFiles(projectId).then(setNoteFiles);
  }, [projectId]);
  if (!b) return <div className="page muted">加载中…</div>;
  const files = new Map(b.files.map((f) => [f.id, f]));
  const frames = b.items.filter((i) => i.type === 'frame');
  const cards = b.items.filter((i) => i.type === 'file');
  const groups = new Map<string, BoardItem[]>();
  for (const c of cards) {
    const fr = frameOf(c, frames);
    const f = c.fileId !== null ? files.get(c.fileId) : undefined;
    const key = fr ? `分组「${fr.text || '未命名'}」` : `${f?.category ?? (f ? '未分类' : '已不在文枢')}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(c);
  }
  const extra = noteFiles.filter((f) => !cards.some((c) => c.fileId === f.id));
  return (
    <div className="page" data-testid="project-files">
      {!cards.length && !extra.length && <div className="empty-state"><Folio/><p>画布上还没有文件。</p></div>}
      {[...groups.entries()].map(([g, list]) => (
        <div key={g} className="rem-group">
          <h3>{g}（{list.length}）</h3>
          <table className="plan-table">
            <thead><tr><th style={{ width: '28%' }}>文件</th><th>位置</th><th>类别</th><th>字段</th><th>标签</th></tr></thead>
            <tbody>
              {list.map((c) => {
                const f = c.fileId !== null ? files.get(c.fileId) : undefined;
                return (
                  <tr key={c.id} onClick={() => f && onSelect(f.id)} style={{ cursor: f ? 'pointer' : 'default' }}>
                    <td>{f?.name ?? c.fileName}{!f && <span className="mini-badge off">已不在文枢</span>}{f && b.fileState[f.id] === 'offline' && <span className="mini-badge off">离线</span>}</td>
                    <td className="muted small path">{f?.path ?? c.filePath}</td>
                    <td>{f?.category ?? ''}</td>
                    <td className="small">{f ? state.fields.filter((fd) => f.fields[String(fd.id)]).map((fd) => `${fd.name}：${fieldText(f.fields[String(fd.id)])}`).join('；') : ''}</td>
                    <td className="small">{f?.tags.join('、')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
      {extra.length > 0 && (
        <div className="rem-group">
          <h3>只在笔记里提到（{extra.length}）</h3>
          {extra.map((f) => <div key={f.id} className="dupe-link" onClick={() => onSelect(f.id)}>{f.name} <span className="muted small">{f.path}</span></div>)}
        </div>
      )}
    </div>
  );
}

function fieldText(v: string) {
  if (v.startsWith('[')) {
    try {
      return (JSON.parse(v) as string[]).join('、');
    } catch {
      return v;
    }
  }
  return v;
}

// ================================================================================================ export + snapshot

async function renderSnapshotFor(project: ProjectRec) {
  const b = await api.getBoard(project.id);
  const files = new Map(b.files.map((f) => [f.id, f]));
  return b.boardSkin === 'clue' ? renderClueSnapshot(b, files, b.kb, b.evidence, project.status === 'archived',
    project.clueSettings.groups, project.decisionClosedAt !== undefined) : renderSnapshot(b, files);
}

/** PNG of the whole canvas (drawn with a 2D canvas: frames, lines, notes, labels and file cards with thumbnails). */
export async function renderSnapshot(board: Snap, files: Map<number, FileRow>): Promise<string | null> {
  if (!board.items.length) return null;
  const pad = 30;
  const bb = bbox(board.items);
  const scale = Math.min(2, 1800 / (bb.w + pad * 2), 1800 / (bb.h + pad * 2));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((bb.w + pad * 2) * scale));
  c.height = Math.max(1, Math.round((bb.h + pad * 2) * scale));
  const g = c.getContext('2d')!;
  g.fillStyle = PAPER.page;
  g.fillRect(0, 0, c.width, c.height);
  g.scale(scale, scale);
  g.translate(pad - bb.x, pad - bb.y);
  const font = '"Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
  const wrapText = (text: string, x: number, y: number, w: number, maxY: number, lh: number) => {
    for (const para of text.split('\n')) {
      let line = '';
      for (const ch of para) {
        if (g.measureText(line + ch).width > w && line) {
          if (y > maxY) return;
          g.fillText(line, x, y);
          y += lh;
          line = ch;
        } else line += ch;
      }
      if (y > maxY) return;
      g.fillText(line, x, y);
      y += lh;
    }
  };
  const rr = (x: number, y: number, w: number, h: number, r: number) => {
    g.beginPath();
    g.roundRect(x, y, w, h, r);
  };
  const imgs = new Map<number, HTMLImageElement>();
  await Promise.all(board.items.filter((i) => i.type === 'file' && i.fileId !== null && files.get(i.fileId!)?.thumb === 'ok').map((i) => new Promise<void>((res) => {
    const im = new Image();
    const t = setTimeout(res, 3000);
    im.onload = () => { imgs.set(i.fileId!, im); clearTimeout(t); res(); };
    im.onerror = () => { clearTimeout(t); res(); };
    im.src = thumbUrl(i.fileId!, files.get(i.fileId!)!.mtime);
  })));
  const ordered = [...board.items].sort((a, b) => (a.type === 'frame' ? 0 : 1) - (b.type === 'frame' ? 0 : 1) || a.z - b.z);
  for (const it of ordered.filter((i) => i.type === 'frame')) {
    g.fillStyle = PAPER.frame[it.color] ?? PAPER.frame.gray;
    g.strokeStyle = PAPER.frameLine;
    g.setLineDash([6, 4]);
    rr(it.x, it.y, it.w, it.h, 10);
    g.fill();
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = PAPER.label;
    g.font = `600 14px ${font}`;
    g.fillText(it.text || '分组', it.x + 12, it.y + 22);
  }
  const byId = new Map(board.items.map((i) => [i.id, i]));
  g.strokeStyle = PAPER.line;
  g.fillStyle = PAPER.line;
  g.lineWidth = 1.5;
  for (const e of board.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) continue;
    const edgeColor = e.kind === 'relation' ? PAPER.category['原始视频'] : e.kind === 'synthesis' ? PAPER.category['品牌素材'] : PAPER.line;
    g.strokeStyle = edgeColor;
    g.fillStyle = edgeColor;
    g.lineWidth = e.kind === 'normal' || !e.kind ? 1.5 : 2.2;
    const p1 = edgePoint(a, center(b));
    const p2 = edgePoint(b, center(a));
    g.beginPath();
    g.moveTo(p1.x, p1.y);
    if (e.kind === 'synthesis') {
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      if (Math.abs(dy) > Math.abs(dx) * 1.35) {
        const cy = p1.y + dy * 0.55;
        g.bezierCurveTo(p1.x, cy, p2.x, cy, p2.x, p2.y);
      } else {
        const cx = p1.x + dx * 0.55;
        g.bezierCurveTo(cx, p1.y, cx, p2.y, p2.x, p2.y);
      }
    } else {
      g.lineTo(p2.x, p2.y);
    }
    g.stroke();
    const head = (from: { x: number; y: number }, to: { x: number; y: number }) => {
      const ang = Math.atan2(to.y - from.y, to.x - from.x);
      g.beginPath();
      g.moveTo(to.x, to.y);
      g.lineTo(to.x - 10 * Math.cos(ang - 0.4), to.y - 10 * Math.sin(ang - 0.4));
      g.lineTo(to.x - 10 * Math.cos(ang + 0.4), to.y - 10 * Math.sin(ang + 0.4));
      g.closePath();
      g.fill();
    };
    if (e.arrow !== 'none') head(p1, p2);
    if (e.arrow === 'both') head(p2, p1);
    if (e.label) {
      g.font = `12px ${font}`;
      const w = g.measureText(e.label).width + 10;
      const mx = (p1.x + p2.x) / 2;
      const my = (p1.y + p2.y) / 2;
      g.fillStyle = PAPER.page;
      g.fillRect(mx - w / 2, my - 10, w, 20);
      g.fillStyle = PAPER.label;
      g.fillText(e.label, mx - w / 2 + 5, my + 4);
      g.fillStyle = PAPER.line;
    }
  }
  for (const it of ordered.filter((i) => i.type !== 'frame')) {
    if (it.type === 'note') {
      g.fillStyle = PAPER.note[it.color] ?? PAPER.note.yellow;
      rr(it.x, it.y, it.w, it.h, 6);
      g.fill();
      g.fillStyle = PAPER.ink;
      g.font = `13px ${font}`;
      wrapText(it.text, it.x + 10, it.y + 22, it.w - 20, it.y + it.h - 8, 18);
    } else if (it.type === 'text') {
      g.fillStyle = PAPER.ink;
      g.font = `600 18px ${font}`;
      wrapText(it.text, it.x + 4, it.y + 24, it.w - 8, it.y + it.h, 24);
    } else {
      // File card; a knowledge card is drawn on the same paper with the same inks: a 「知识」 line, then the question.
      const kn = it.type === 'knowledge';
      const f = it.fileId !== null ? files.get(it.fileId) : undefined;
      g.fillStyle = PAPER.page;
      g.strokeStyle = PAPER.cardLine;
      rr(it.x, it.y, it.w, it.h, 8);
      g.fill();
      g.stroke();
      const th = kn ? 0 : it.h - 56;
      const im = f ? imgs.get(f.id) : undefined;
      g.save();
      rr(it.x + 1, it.y + 1, it.w - 2, th, 7);
      g.clip();
      if (im) {
        const s = Math.max((it.w - 2) / im.width, th / im.height);
        g.drawImage(im, it.x + 1 + (it.w - 2 - im.width * s) / 2, it.y + 1 + (th - im.height * s) / 2, im.width * s, im.height * s);
      } else {
        g.fillStyle = PAPER.placeholder;
        g.fillRect(it.x, it.y, it.w, th);
        g.fillStyle = PAPER.placeholderInk;
        g.font = `700 16px ${font}`;
        const ext = kn ? '' : (f?.ext ?? it.fileName.split('.').pop() ?? '').toUpperCase();
        g.fillText(ext, it.x + it.w / 2 - g.measureText(ext).width / 2, it.y + th / 2 + 6);
      }
      g.restore();
      g.fillStyle = PAPER.ink;
      g.font = `500 13px ${font}`;
      if (kn) wrapText(it.text, it.x + 10, it.y + 42, it.w - 20, it.y + it.h - 8, 19);
      else wrapText(f?.name ?? it.fileName, it.x + 10, it.y + th + 20, it.w - 20, it.y + th + 22, 16);
      g.fillStyle = f || kn ? (f?.category && PAPER.category[f.category]) || PAPER.categoryOther : PAPER.missing;
      g.font = `12px ${font}`;
      g.fillText(kn ? (it.kbId === null ? '知识（已删除）' : '知识') : f ? f.category ?? '未分类' : '已不在文枢', it.x + 10, it.y + (kn ? 20 : th + 42));
    }
  }
  return c.toDataURL('image/png');
}

// ================================================================================================ "加到项目" picker

/** Menu entries for "加到项目" (existing projects + 新建项目…). */
export function addToProjectItems(state: AppState, ids: number[], onDone: () => void, go?: (projectId: number) => void) {
  const add = async (pid: number, name: string) => {
    const r = await attempt(() => api.addToProject(pid, ids));
    if (r) {
      toast(r.added ? `已加到项目「${name}」：${r.added} 个文件${r.skipped ? `（${r.skipped} 个原来就在）` : ''}` : `这些文件已经在「${name}」里了`, r.added ? 'ok' : 'info');
      onDone();
    }
  };
  return [
    ...state.projects.slice(0, 10).map((p) => ({ label: `加到项目：${p.name}`, onClick: () => void add(p.id, p.name), testid: 'add-to-project-item' })),
    {
      label: '加到新项目…', testid: 'add-to-new-project', onClick: async () => {
        const name = await promptDialog(`新建项目，放入 ${ids.length} 个文件`, '项目名称（例如：RY26-0835 沙特订单、2027 迪拜展）');
        if (!name) return;
        const p = await attempt(() => api.createProject(name, '', ids), `已新建项目「${name}」`);
        if (p) {
          onDone();
          go?.(p.id);
        }
      },
    },
  ];
}
