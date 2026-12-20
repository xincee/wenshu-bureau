import {officeChecks} from './office-workflows';
import {validPosition,type SourcePosition} from './source-position';
import {extendsRisk,riskFacts} from './risk-facts';
import { reviewedSummary, usableJudgment } from './lattice-coverage';
import { findingQuotes, reviewFinding, citationOverview, verifyCitations, type Citation } from './lattice-evidence';
import { MAX_ITEMS, frameOf, placeCards, sha256Hex, type Board, type BoardEdge, type BoardItem } from './projects';

export interface LensProof {
  focusAt?: number;
  compareAt?: number;
  project: number;
  card?: string;
  entry?: number;
  local: boolean;
  entryRevision?: string;
  digest: string;
  label: string;
  quote: string;
  stance: '定义' | '补充' | '反例';
}
export interface Lens {
  id: string;
  name: string;
  method: string;
  limit: string;
  version: number;
  source?: string;
  quote?: string;
  proofs?: LensProof[];
  rejectedProofs?: number;
  warning?: string;
}
export const lenses: Lens[] = [
  ['dependency', '前置条件', '追踪必要条件、依赖方向和截止时间。', '时间相近不能证明因果。'],
  ['alternatives', '竞争性假设', '给出另一种解释，寻找可以排除其中一种的证据。', '同源转述不能当成独立证据。'],
  [
    'premortem',
    '失败预演',
    '假设目标未实现，找出可能的失败点和可提前核查的信号。',
    '预演是风险假说，不是已发生的事实。',
  ],
  ['feedback', '系统动力学', '检查存量、变化率、反馈和时间延迟。', '缺少数据时不推算增长率。'],
  ['threshold', '阈值模型', '区分触发条件、当前值和达到阈值后的变化。', '只比较对象和单位一致的值。'],
  ['network', '网络模型', '追踪参与者、关键连接和单点依赖。', '连接数量不等于影响力。'],
  ['opportunity', '机会成本', '比较采取方案后放弃的最佳替代收益。', '缺少可比收益时不估算金额。'],
].map(([id, name, method, limit]) => ({ id, name, method, limit, version: 1 }));

export type Layer = '选中' | '关联' | '知识库' | '问题' | '自定义模型';
import {fileCoverage} from './material-scope';
export {fileCoverage,usableMaterial,coverageLabel} from './material-scope';
export interface Material {
  position?:SourcePosition;
  fileVersion?: {id:number; revision:number};
  focusAt?: number;
  compareAt?: number;
  fileScope?: keyof typeof fileCoverage;
  id: string;
  layer: Layer;
  text: string;
  sensitive: boolean;
  card?: string;
  entry?: number;
  entryRevision?: string;
  truncated?: boolean;
}
export interface FileChoice { card: string; position: number; compareAt?: number }
export interface Preview {
  reading?:{count:number;reusable:number};
  chunks?:boolean;
  // Preview-only. Never copy alternative excerpts into a report or model request.
  fileOptions?: (FileChoice & { snippet: string })[];
  hash: string;
  materials: Material[];
  models: Lens[];
  drafts: Lens[];
  previous?: Lens[];
  local: boolean;
  host: string;
  model: string;
  authorized: boolean;
  ready: boolean;
  budget: number;
  omitted: number;
  sourceHash: string;
}
export interface Selection {
  chunks?:boolean;
  fileChoices?: FileChoice[];
  ids: string[];
  question: string;
  modelIds?: string[];
}
export type AnalysisMode = 'ordinary' | 'grid';
export interface Run extends Selection {
  synthesis?: { scope:string; rows:Finding[] };
  retry?: { model: string; scope: string; concern?: SynthesisIssue['kind'] };
  mode?: AnalysisMode;
  hash: string;
  include: string[];
  confirmed: string[];
  grant: boolean;
  extract?: boolean;
  indexed?: boolean;
  renew?: string;
}
export interface Finding {
  model: string;
  judgment: string;
  citations: Citation[];
  counterCitations?: Citation[];
  counter: string;
  check: string;
  evidence: '原文匹配' | '部分匹配' | '证据不足';
}
export type SynthesisIssue = {
  kind:'payment'|'schedule'|'conflict';
  message:string;
  indices:number[];
  match:'judgment'|'evidence'|'related';
};
export type Synthesis = {summary:string; disagreement:string};
export interface Report {
  chunkNotice?:string;
  sourceVersions?: Record<string,string>;
  resynthesized?: true;
  mode?: AnalysisMode;
  indexed?: boolean;
  rows: Finding[];
  sources: Material[];
  models: Lens[];
  key: string;
  question: string;
  sourceHash: string;
  summary: string;
  disagreement: string;
  consistencyWarnings?: string[];
}
export function chooseLenses(text: string) {
  const extras = [
    [/成本|价格|收益|预算|方案|投资|利润/, 6],
    [/增长|反馈|库存|循环|积压/, 3],
    [/阈值|上限|下限|超过|临界|截止/, 4],
    [/供应链|客户|连接|网络|传播/, 5],
  ] as const;
  const selected = [lenses[0], lenses[1], lenses[2]];
  for (const [pattern, i] of extras) if (pattern.test(text)) selected.push(lenses[i]);
  return selected;
}

// Redact before preview. The same strings, with no file paths or raw IDs added, go to chat.
export function protect(raw: string, local: boolean) {
  const sensitive =
    /员工|姓名|薪酬|月薪|奖金|绩效|计件|提成|应付|已付|未付|付款凭证|银行卡|收款账号|工号|报销|借款|入职|离职|转正|实发|应发|考勤|开户行|收款人|社保|公积金|合同|银行|账户|密码|密钥|身份证|护照|薪资|工资|财务|发票|回款|报价|保密|机密|联系方式|confidential|invoice|salary|contract|password|token|secret|api.key/i.test(
      raw,
    );
  const masked = raw
    .replace(/(?:员工姓名|姓名|收款人|报销人|开户名|员工编号|工号|身份证号?|银行卡号|收款账号)\s*[:：=]\s*[^，,。；;\n]+/gu, '[身份信息]')
    .replace(/(?:基本工资|工资|月薪|薪资|薪酬|应发工资|实发工资|应发|实发|绩效工资|计件工资|提成|奖金)\s*(?:为|是|[:：=])?\s*[¥￥]?[\d,.]+\s*(?:万元|元|万)?/gu,'[薪酬金额]')
    .replace(/(?:密码|密钥|password|token|secret|api.key)\s*[:：=]\s*\S+/gi, '[凭据]')
    .replace(/\bsk-[\w-]{10,}/g, '[密钥]')
    .replace(/(?<![\w.+-])[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}/g, '[邮箱]')
    .replace(/(?:\d[ -]?){10,}\d[xX]?/g, '[号码]');
  return { text: local ? raw : masked, sensitive: sensitive || masked !== raw };
}

type Snap = Pick<Board, 'items' | 'edges'>;
// Connected cards share a row group. Keep frame membership and IDs, including isolated notes.
export function arrange(board: Snap): Snap {
  const frames = board.items.filter((x) => x.type === 'frame');
  const buckets = new Map<string, BoardItem[]>([['', []], ...frames.map((f) => [f.id, []] as [string, BoardItem[]])]);
  const links = new Map<string, string[]>();
  for (const e of board.edges)
    for (const [a, b] of [
      [e.from, e.to],
      [e.to, e.from],
    ]) {
      if (!links.has(a)) links.set(a, []);
      links.get(a)!.push(b);
    }
  const byId = new Map(board.items.map((i) => [i.id, i]));
  for (const it of board.items) if (it.type !== 'frame') buckets.get(frameOf(it, frames)?.id ?? '')!.push(it);
  const positions = new Map<string, Partial<BoardItem>>();
  let top = 48;
  for (const [frame, group] of buckets) {
    const remaining = new Set(group.map((it) => it.id));
    const ordered: BoardItem[] = [];
    for (const it of group) {
      if (!remaining.delete(it.id)) continue;
      const queue = [it.id];
      for (const id of queue) {
        ordered.push(byId.get(id)!);
        for (const dest of links.get(id) ?? []) if (remaining.delete(dest)) queue.push(dest);
      }
    }
    const cols = Math.max(1, Math.ceil(Math.sqrt(group.length * 1.35)));
    let x = 80,
      y = top + (frame ? 64 : 0),
      h = 0,
      right = 0;
    ordered.forEach((it, i) => {
      if (i && i % cols === 0) {
        y += h + 58;
        x = 80;
        h = 0;
      }
      positions.set(it.id, { x, y });
      x += it.w + 60;
      right = Math.max(x, right);
      h = Math.max(h, it.h);
    });
    if (frame) {
      const frameHeight = Math.max(150, y + h + 32 - top);
      positions.set(frame, { x: 48, y: top, w: Math.max(240, right - 64), h: frameHeight });
      top += frameHeight + 64;
    } else if (group.length) top = y + h + 80;
  }
  return { items: board.items.map((it) => ({ ...it, ...positions.get(it.id) })), edges: board.edges };
}

export function matchesReportText(report:Report,text:string){
  return text===reportText(report) || text===reportText(report,true) ||
    (report.sources.some(s=>s.compareAt) && text===reportText({...report,sources:[]},true));
}

export function reportText(report: Report,legacyCounts=false) {
  const reviewed = reviewedSummary(report.models, report.rows, report.summary, report.disagreement, report.consistencyWarnings, report.mode, report.sources);
  return [
    report.question || '思维格栅',
    reviewed.coverage.line,
    citationOverview(report.rows,legacyCounts?undefined:report.sources),
    (report.mode === 'ordinary' ? '内容摘要 ' : '综合判断（推论） ') + reviewed.summary,
    (report.mode === 'ordinary' ? '待确认 ' : '分歧与盲区 ') + reviewed.disagreement,
    ...report.rows.map((row) => {
      const model = report.models.find((m) => m.id === row.model)!;
      return [
        '【' + model.name + (report.mode === 'ordinary' ? '' : ' v' + model.version) + '】' + row.evidence,
        row.judgment,
        row.citations.map((c) => '[' + c.ref + '] “' + c.quote + '”').join('\n') || '未找到可核实引文',
        ...(report.mode === 'ordinary' ? [] : ['其他解释或反例（推论） ' + row.counter]),
        ...(row.counterCitations ?? []).map((c) => '反向引文 [' + c.ref + '] “' + c.quote + '”'),
        ...reviewFinding(row,legacyCounts?undefined:report.sources),
        '核查 ' + row.check,
      ].join('\n');
    }),
  ].join('\n\n');
}
// Prefer a gap next to the evidence. Frames count as occupied even when empty.
export function reportPosition(items: BoardItem[], ids: string[], w: number, h: number) {
  const sources = new Set(ids);
  const anchors = items.filter((it) => sources.has(it.id));
  const gap = 48;
  for (const a of anchors) {
    for (const point of [
      { x: a.x + a.w + gap, y: a.y },
      { x: a.x, y: a.y + a.h + gap },
      { x: a.x - w - gap, y: a.y },
      { x: a.x, y: a.y - h - gap },
    ]) {
      if (Math.abs(point.x) > 1e7 || Math.abs(point.y) > 1e7) continue;
      if (items.every((it) => point.x + w + gap <= it.x || it.x + it.w + gap <= point.x ||
        point.y + h + gap <= it.y || it.y + it.h + gap <= point.y)) return point;
    }
  }
  const [right] = placeCards(items, 1);
  if (right.x <= 1e7) return right;
  // At the coordinate limit, scan the left boundary for an open interval.
  const x = -1e7;
  let y = -1e7;
  for (const it of items.filter((i) => i.x < x + w + gap).sort((a, b) => a.y - b.y)) {
    if (y + h + gap <= it.y) break;
    y = Math.max(y, it.y + it.h + gap);
  }
  if (y > 1e7) throw Error('画布边界没有可用空位，请先整理卡片');
  return { x, y };
}

export function reportCardId(report: Report) {
  return 'grid_' + sha256Hex(report.key).slice(0, 22);
}

// A board edge records input membership. Only matched quotes establish citation direction.
export function sourceUsage(report: Report, source: Material) {
  let support = 0, counter = 0, invalid = 0;
  const count = (citations: Citation[]) => {
    let used = false;
    for (const c of citations) {
      if (c.ref !== source.id) continue;
      if (verifyCitations(c.ref, c.quote, [source]).citations.length) used = true;
      else invalid++;
    }
    return Number(used);
  };
  for (const row of report.rows) {
    support += count(row.citations);
    counter += count(row.counterCitations ?? []);
  }
  const label = invalid ? '引文需复核' : support && counter ? '正反均有' :
    support ? '支持引文' : counter ? '反向引文' : '参与分析，未引用';
  return { label, support, counter, invalid };
}

function linkSource(edge: BoardEdge, target: BoardItem, report: Report) {
  if (edge.kind !== 'synthesis' || edge.to !== target.id ||
      edge.meta?.cardId !== target.id || edge.meta?.groupId !== target.id) return;
  const matches = report.sources.filter(s => s.card === edge.from && s.layer !== '问题');
  if (matches.length !== 1 || report.sources.filter(s => s.id === matches[0].id).length !== 1) return;
  return matches[0];
}

export function analysisLink(edge: BoardEdge, target?: BoardItem) {
  if (!target) return;
  const report = readSnapshot(target.meta?.latticeSnapshot ?? '');
  if (!report || reportCardId(report) !== target.id) return;
  const source = linkSource(edge, target, report);
  if (source) return { report, source, ...sourceUsage(report, source) };
}

// A visual point carries a report reference, never a value-based match.
export function visualSources(target: BoardItem, edges: BoardEdge[]) {
  const links = new Map<string,BoardEdge[]>();
  const report = readSnapshot(target.meta?.latticeSnapshot ?? '');
  if (!report || reportCardId(report) !== target.id) return links;
  for (const edge of edges) {
    if (edge.meta?.status === 'rejected') continue;
    const source = linkSource(edge,target,report);
    if (!source) continue;
    const group = links.get(source.id) ?? [];
    group.push(edge);
    links.set(source.id,group);
  }
  return links;
}

export function visualSourceEdges(target: BoardItem, edges: BoardEdge[], ref: string) {
  return visualSources(target,edges).get(ref) ?? [];
}

// Temporary view of one judgment. Never create edges from citation text.
export function findingLinks(target: BoardItem, edges: BoardEdge[], model: string) {
  const report = readSnapshot(target.meta?.latticeSnapshot ?? '');
  if (!report || reportCardId(report) !== target.id) return;
  const rows = report.rows.filter(row => row.model === model);
  if (rows.length !== 1) return;
  const scoped = { ...report, rows };
  const quotes = new Map<string, ReturnType<typeof findingQuotes>>();
  const links = new Map<string, ReturnType<typeof sourceUsage> & { ref: string }>();
  const cards = new Set([target.id]);
  const badges = new Map<string, string>();
  const support = new Set<string>(), counter = new Set<string>(), unused = new Set<string>(), invalid = new Set<string>();
  for (const edge of edges) {
    if (edge.meta?.status === 'rejected') continue;
    const source = linkSource(edge, target, report);
    if (!source) continue;
    const usage = sourceUsage(scoped, source);
    if (!quotes.has(source.id)) quotes.set(source.id, findingQuotes(rows[0], source));
    links.set(edge.id, { ref: source.id, ...usage });
    badges.set(edge.from, source.id + ' · ' + usage.label);
    if (usage.invalid) { invalid.add(source.id); continue; }
    if (usage.support) support.add(source.id);
    if (usage.counter) counter.add(source.id);
    if (usage.support || usage.counter) cards.add(edge.from);
    else unused.add(source.id);
  }
  const decision=target.meta?.findingReviews?.entries.find(e=>e.index===report.rows.indexOf(rows[0]));
  return { report,decision, quotes: [...quotes.values()].flat(), target: target.id, model, links, cards, badges, invalid: invalid.size, support: support.size, counter: counter.size, unused: unused.size };
}

export function addReport(board: Snap, report: Report, newId: () => string): Snap {
  if (board.items.length >= MAX_ITEMS) throw Error('已达到看板卡片上限，请先移除部分卡片');
  const key = reportCardId(report);
  if (board.items.some((i) => i.id === key)) throw Error('此分析已在看板中');
  const ids = report.sources.flatMap((s) => (s.card ? [s.card] : []));
  const card: BoardItem = {
    id: key,
    type: 'note',
    ...reportPosition(board.items, ids, 390, 340),
    w: 390,
    h: 340,
    z: board.items.length + 1,
    text: reportText(report),
    color: '#FFF1C2',
    fileId: null,
    kbId: null,
    fileName: '',
    filePath: '',
    meta: {
      derivedKind: 'synthesis',
      locked: true,
      sourceItemIds: ids,
      sourceHash: report.sourceHash,
      latticeSnapshot: encodeSnapshot(report),
      perspective: report.mode === 'ordinary' ? '普通分析' : '思维格栅',
      points: [...new Set(report.rows.map((r) => r.judgment).filter(usableJudgment))],
      blindspot: reviewedSummary(report.models, report.rows, report.summary, report.disagreement, report.consistencyWarnings, report.mode, report.sources).disagreement,
      actionHint: report.rows.map((r) => r.check).join('；'),
      updatedAt: Date.now(),
    },
  };
  const edges: BoardEdge[] = ids.map((from) => ({
    id: newId(),
    from,
    to: key,
    arrow: 'end',
    label: '来源',
    kind: 'synthesis',
    color: '#ca8a19',
    meta: { cardId: key, groupId: key, perspective: report.mode === 'ordinary' ? '普通分析' : '思维格栅' },
  }));
  return { items: [...board.items, card], edges: [...board.edges, ...edges] };
}

// Historical reports retain the authorized excerpts. Live status checks never replace them.
function encodeSnapshot(report: Report) {
  const data = JSON.stringify({
    schema: 1,
    report: {
      ...report,
      models: report.models.map(({ id, name, version }) => ({ id, name, version, method: '', limit: '' })),
    },
  });
  if (data.length > 400000) throw Error('分析快照过大，请减少资料后重新分析');
  return data;
}
export function readSnapshot(raw: string): Report | null {
  try {
    if (raw.length > 400000) return null;
    const { schema, report: r } = JSON.parse(raw);
    const text = (s: unknown) => typeof s === 'string';
    // Position hints are optional. A damaged hint must not hide the historical evidence.
    if (Array.isArray(r?.sources)) for (const s of r.sources) {
      if (s?.position!==undefined && typeof s.text==='string' && !validPosition(s.position,s.text.length)) delete s.position;
    }
    if (r?.chunkNotice!==undefined && (typeof r.chunkNotice!=='string' || r.chunkNotice.length>160)) return null;
    const warnings = r?.consistencyWarnings;
    if (Array.isArray(r?.sources) && r.sources.some((s:Material)=>s.fileVersion!==undefined &&
      (!Number.isSafeInteger(s.fileVersion?.id) || s.fileVersion.id<=0 ||
       !Number.isSafeInteger(s.fileVersion.revision) || s.fileVersion.revision<0))) return null;
    if (r?.sourceVersions !== undefined && (!r.sourceVersions || typeof r.sourceVersions !== 'object' || Array.isArray(r.sourceVersions) ||
      Object.keys(r.sourceVersions).length > 100 || !Object.values(r.sourceVersions).every(v=>typeof v==='string' && /^[a-f0-9]{16}$/.test(v)))) return null;
    if (warnings !== undefined && (!Array.isArray(warnings) || warnings.length > 100 ||
      !warnings.every((w: unknown) => typeof w === 'string' && w.length <= 200))) return null;
    if (schema !== 1 || !r || ![r.key, r.sourceHash, r.summary, r.question, r.disagreement].every(text)) return null;
    if (
      !Array.isArray(r.models) ||
      !Array.isArray(r.rows) ||
      !Array.isArray(r.sources) ||
      r.sources.length > 100 ||
      !r.models.every((m: Lens) => text(m.id) && text(m.name) && Number.isInteger(m.version)) ||
      !r.sources.every((s: Material) => [s.id, s.layer, s.text].every(text) && (!s.card || text(s.card))) ||
      !r.rows.every(
        (f: Finding) =>
          [f.model, f.judgment, f.counter, f.check, f.evidence].every(text) &&
          (f.counterCitations === undefined ||
            (Array.isArray(f.counterCitations) && f.counterCitations.every((c) => text(c.ref) && text(c.quote)))) &&
          Array.isArray(f.citations) &&
          f.citations.every((c) => text(c.ref) && text(c.quote)),
      )
    )
      return null;
    if (r.resynthesized !== undefined && r.resynthesized !== true) return null;
    if (r.mode !== undefined && r.mode !== 'ordinary' && r.mode !== 'grid') return null;
    const ids = new Set(r.models.map((model: Lens) => model.id));
    if (ids.size !== r.models.length || r.rows.some((row: Finding) => !ids.has(row.model))) return null;
    return r;
  } catch {
    return null;
  }
}

export function pinSource(sources:Material[],pin:import('./projects').CheckPin) {
  return sources.find(s=>s.layer!=='问题' && s.id===pin.ref &&
    s.text.startsWith(pin.context,pin.contextStart) && s.text.startsWith(pin.text,pin.start) &&
    pin.start>=pin.contextStart && pin.context.startsWith(pin.text,pin.start-pin.contextStart));
}

export interface CheckTask {
  automatic?:boolean;
  pinsInvalid?:boolean;
  id: string;
  text: string;
  perspectives: string[];
  findings: Finding[];
  status: '待创建' | '待核查' | '已完成';
  currentText?:string;
  record?:import('./projects').CheckRecord;
  snapshotDigest?:string;
}

export function checkTasks(board: Snap, source: string, report: Report): CheckTask[] {
  const existing = new Map(board.items.map((it) => [it.id, it]));
  const tasks = new Map<string, CheckTask>();
  const owner=existing.get(source)?.meta;
  const reviews=owner?.findingReviews?.entries;
  const snapshotDigest=owner?.latticeSnapshot && sha256Hex(owner.latticeSnapshot);
  for (const [index,row] of report.rows.entries()) {
    const text = row.check.trim();
    const key = text.normalize('NFKC').replace(/\s+/gu, ' ').replace(/[。.!！]+$/u, '').trim();
    if (!key || /^(需人工复核|核查|暂无|无|无需核查|不适用|待定)$/.test(key)) continue;
    const id = 'check_' + sha256Hex(JSON.stringify([source, key])).slice(0, 24);
    const saved = existing.get(id);
    const review=reviews?.find(r=>r.index===index);
    // Existing tasks keep their original trace even if the suggestion is later rejected.
    if (!saved && review?.action==='驳回') continue;
    const task: CheckTask = tasks.get(id) ?? {
      id, text, perspectives: [], findings: [],
      ...(saved?.meta?.taskSource===source && {currentText:saved.text,record:saved.meta.checkRecord,snapshotDigest,
        pinsInvalid:saved.meta.checkRecord?.pins?.some(pin=>!pinSource(report.sources,pin))}),
      status: !saved ? '待创建' : saved.meta?.taskDone ? '已完成' : '待核查',
    };
    const name = report.models.find((m) => m.id === row.model)?.name ?? row.model;
    const label=review?name+'（'+(review.action==='修改'?'人工修改，核查原建议':review.action)+'）':name;
    if (!task.perspectives.includes(label)) task.perspectives.push(label);
    task.findings.push(row);
    tasks.set(id, task);
  }
  for(const {name,text,matches,automatic} of officeChecks(report)){
    const id='check_'+sha256Hex(JSON.stringify([source,text])).slice(0,24);
    if(tasks.has(id)) continue;
    const saved=existing.get(id);
    const findings=matches.map(m=>report.rows[m.index]);
    tasks.set(id,{id,text,automatic,findings,perspectives:[name+' · '+(automatic?'原文算术差额':findings.length?'有相关引文':'待补依据')],
      currentText:saved?.text,record:saved?.meta?.checkRecord,snapshotDigest,
      status:!saved?'待创建':saved.meta?.taskDone?'已完成':'待核查'});
  }
  return [...tasks.values()];
}

function checkOrigin(digest:string,id:string,model:string,index:number) {
  return sha256Hex(JSON.stringify([digest,id,model,index]));
}

// A shared task can have one recorded outcome for just one of its original claims.
export function findingFollowup(task:CheckTask|undefined,row:Finding,claim:string,stale:boolean):{label:string;basis?:string;pins?:import('./projects').CheckPin[]} {
  const record=task?.record;
  if(stale) return {label:'来源变化，需复核'};
  if(!task || !record) return {label:'尚无核查记录'};
  const index=task.findings.indexOf(row);
  if(index<0 || !task.snapshotDigest || !record.origin ||
     record.origin!==checkOrigin(task.snapshotDigest,task.id,row.model,index))
    return {label:'任务有其他说法的记录'};
  if(record.claim.trim()!==claim.trim()) return {label:'说法已变化，需重新核查'};
  if(task.pinsInvalid) return {label:'原文引用无法定位，需复核'};
  return {label:'人工核查 · '+record.outcome,basis:record.basis,...(record.pins?.length && {pins:record.pins})};
}

export function addCheckTasks(board: Snap, source: string, selected: string[], newId: () => string): Snap {
  const parent = board.items.find((it) => it.id === source);
  const report = readSnapshot(parent?.meta?.latticeSnapshot ?? '');
  if (!report) throw Error('分析卡已移除或无法读取');
  const tasks = checkTasks(board, source, report).filter((t) => selected.includes(t.id) && t.status === '待创建');
  if (!tasks.length) throw Error('没有可新建的核查任务');
  if (board.items.length + tasks.length > MAX_ITEMS) throw Error('卡片数量超出上限，请减少选择');
  const items = board.items.slice();
  const edges = board.edges.slice();
  for (const task of tasks) {
    items.push({
      id: task.id, type: 'note', text: task.text, color: 'green', z: items.length + 1,
      ...reportPosition(items, [source], 290, 190), w: 290, h: 190,
      fileId: null, fileName: '', filePath: '', kbId: null,
      meta: { taskSource: source, taskDone: false, perspective: task.perspectives.join('、') },
    });
    edges.push({ id: newId(), from: source, to: task.id, label: '核查', kind: 'normal', arrow: 'end', color: '' });
  }
  return { items, edges };
}

type CheckTrace = { task: CheckTask; report: Report; origins: string[] };

// Read each referenced snapshot once, and only while the project overview is open.
export function projectChecks(items: BoardItem[], stale: ReadonlyMap<string, boolean>) {
  const byId = new Map(items.map((it) => [it.id, it]));
  const originals = new Map<string, Map<string, CheckTrace>>();
  const risks=new Map<string,ReturnType<typeof riskFacts>>();
  return items.flatMap((item) => {
    const source = item.meta?.taskSource;
    if (!source || item.type !== 'note') return [];
    const parent = byId.get(source);
    if (!originals.has(source)) {
      const snapshot = parent?.meta?.latticeSnapshot ?? '';
      const report = readSnapshot(snapshot);
      const matches = new Map<string, CheckTrace>();
      if (report && reportCardId(report) === source) {
        if (items.some(i=>i.meta?.taskSource===source && i.meta.risk)) risks.set(source,riskFacts(report));
        const digest = sha256Hex(snapshot);
        for (const task of checkTasks({ items: [], edges: [] }, source, report)) {
          const origins = task.findings.map((row, i) => checkOrigin(digest,task.id,row.model,i));
          matches.set(task.id, { task, report, origins });
        }
      }
      originals.set(source, matches);
    }
    const candidate = originals.get(source)?.get(item.id);
    const record = item.meta?.checkRecord;
    const trace = record?.origin && !candidate?.origins.includes(record.origin) ? undefined : candidate;
    const finding = record?.origin && trace ? trace.task.findings[trace.origins.indexOf(record.origin)] : undefined;
    const originLabel = !record?.origin ? '手动填写' : !finding ? '原视角不可用' :
      (record.claim.trim() === finding.judgment.trim() ? '视角原句' : '人工改写') + ' · ' +
      (trace?.report.models.find(m => m.id === finding.model)?.name ?? finding.model);
    const original = trace?.task.text;
    const risk=item.meta?.risk;
    const evidence=risk && risks.get(source)?.find(f=>f.issue===risk.issue && f.facts===risk.facts);
    const recordSource=risk && record?.riskSource;
    if (recordSource && !risks.has(recordSource)) {
      const snapshot=readSnapshot(byId.get(recordSource)?.meta?.latticeSnapshot??'');
      risks.set(recordSource,snapshot && reportCardId(snapshot)===recordSource ? riskFacts(snapshot) : []);
    }
    const previous=recordSource ? risks.get(recordSource)?.find(f=>f.issue===risk?.issue || (evidence && extendsRisk(f,evidence))) : undefined;
    const recordWarning=risk && record && (!previous || previous.facts!==risk.facts)
      ? previous && previous.issue!==risk.issue?'人工记录后增加了来源，请核对新增依据':previous?'人工记录后，原文中的金额或日期已变化':'人工记录的原始依据无法核对' : '';
    const warning = !parent ? '原分析卡已移除' : candidate && !trace ? '原视角快照无法匹配' : !original && !evidence ? '无法匹配原始建议' :
      stale.get(source) ? '来源资料已变化' :
      record?.pins?.some(pin=>!trace || !pinSource(trace.report.sources,pin))?'原文引用无法定位':recordWarning;
    return [{
      previous, recordWarning,
      id: item.id, text: item.text, done: !!item.meta?.taskDone, perspective: trace?.task.perspectives.join('、') ?? item.meta?.perspective,
      source: parent?.id, original, warning, trace, record, originLabel, evidence, risk,
    }];
  });
}
