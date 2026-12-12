import { saveEntry, deleteEntry } from "../src/core/knowledge";
import { expect, it, vi } from 'vitest';
import { Store } from '../src/core/store';
import { sanitizeItemMeta, createProject, getBoard, saveBoard, isDerivedCardStale } from '../src/core/projects';
import { projectChecks, addCheckTasks, checkTasks, readSnapshot, addReport, arrange, protect, type Run } from '../src/core/lattice';
import {
  resetLatticeGrants,
  knowledgeWarnings,
  previewLattice,
  runLattice,
  latticeRequest,
  reviewLens,
  revokeLattice,
} from '../src/core/lattice-service';
import { WASM } from './helpers';

const cfg = { baseUrl: 'https://example.invalid/v1', model: 'test', enabled: true, budgetChars: 12000 };
async function setup() {
  const store = await Store.open(null, WASM);
  const id = createProject(store, '新品').id;
  const items = Array.from({ length: 30 }, (_, i) => ({
    id: 'c' + i,
    type: 'note' as const,
    x: 0,
    y: 0,
    w: 200 + i,
    h: 160,
    z: i,
    text: '无关便签' + i,
  }));
  items[28].text = '检测报告推迟至12月22日';
  items[29].text = '合同：报价 6500，邮箱 sample@example.org';
  saveBoard(store, id, { items, edges: [{ id: 'e1', from: 'c28', to: 'c29' }] });
  const selection = { ids: ['c28'], question: '' };
  const pre = previewLattice(store, null, id, selection, cfg);
  const run: Run = { ...selection, hash: pre.hash, include: ['S1'], confirmed: [], grant: true };
  return { store, id, pre, run };
}
const reply = async () =>
  JSON.stringify({
    summary: '需要核查',
    disagreement: '未确认改期',
    rows: [
      { model: 'dependency', judgment: '时间风险', ref: 'S1', quote: '检测报告推迟' },
      { model: 'alternatives', judgment: '已经开售', ref: 'S1', quote: '报告已收到' },
      { model: 'premortem', judgment: '广告', ref: 'S2', quote: '检测报告推迟' },
    ],
  });
it('retrieves connected evidence beyond card 24, masks and gates cloud material', async () => {
  const { pre, run } = await setup();
  expect(pre.materials.map((s) => s.card)).toEqual(['c28', 'c29']);
  expect(pre.materials[1]).toMatchObject({ sensitive: true, layer: '关联' });
  expect(pre.materials[1].text).not.toContain('example.org');
  expect(() => latticeRequest(pre, { ...run, grant: false })).toThrow(/授权/);
  expect(() => latticeRequest(pre, { ...run, include: ['S1', 'S2'] })).toThrow(/单独/);
  expect(JSON.stringify(latticeRequest(pre, run).messages)).not.toContain('6500');
  expect(protect('password: abc123', false).text).not.toContain('abc123');
});
it('does not send changed material after preview or use results after a midflight edit', async () => {
  const { store, id, run } = await setup();
  const edit = () => store.run("UPDATE project_items SET text = '变动' WHERE id = 'c28'");
  const fn = vi.fn(async () => {
    edit();
    return reply();
  });
  await expect(runLattice(store, null, id, run, cfg, fn)).rejects.toThrow(/变化/);
  await expect(runLattice(store, null, id, run, cfg, fn)).rejects.toThrow(/变化/);
  expect(fn).toHaveBeenCalledTimes(1);
  expect(getBoard(store, id).items).toHaveLength(30);
});
it('keeps reports in preview, rejects invented quotes, persists one traceable result and supports rollback', async () => {
  const { store, id, run } = await setup();
  const { report } = await runLattice(store, null, id, run, cfg, reply);
  expect(report!.rows.map((r) => r.evidence)).toEqual(['原文匹配', '证据不足', '证据不足']);
  expect(previewLattice(store, null, id, run, cfg).authorized).toBe(true);
  expect(previewLattice(store, null, id, run, { ...cfg, model: 'other' }).authorized).toBe(false);
  revokeLattice(store, id);
  expect(previewLattice(store, null, id, run, cfg).authorized).toBe(false);
  const before = getBoard(store, id);
  expect(before.items).toHaveLength(30);
  const after = arrange(addReport(before, report!, () => 'g1'));
  expect(() => addReport(after, report!, () => 'g2')).toThrow(/已在/);
  saveBoard(store, id, after);
  const loaded = getBoard(store, id);
  const card = loaded.items.find((x) => x.id.startsWith('grid_'))!;
  expect(card.meta?.locked).toBe(true);
  const restored = readSnapshot(card.meta!.latticeSnapshot!);
  expect(restored?.rows).toEqual(report!.rows);
  expect(restored?.sources).toEqual(report!.sources);
  expect(restored?.models.map((m) => m.version)).toEqual(report!.models.map((m) => m.version));
  expect(card.meta!.latticeSnapshot).not.toContain('6500');
  expect(readSnapshot('{')).toBeNull();
  expect(readSnapshot(JSON.stringify({ schema: 1, report: { ...report, models: [] } }))).toBeNull();
  expect(readSnapshot(JSON.stringify({ schema: 1, report: { ...report, rows: [null] } }))).toBeNull();
  expect(isDerivedCardStale(loaded, card)).toBe(false);
  loaded.items.find((i) => i.id === 'c28')!.text += '调整';
  expect(isDerivedCardStale(loaded, card)).toBe(true);
  saveBoard(store, id, before);
  expect(getBoard(store, id).items).toHaveLength(30);
});
it('keeps extracted models out of the active library until review', async () => {
  const { store, id, run } = await setup();
  const extract = async () =>
    JSON.stringify({ name: '履约节点', method: '核对前置条件', limit: '需日期', ref: 'S1', quote: '检测报告推迟' });
  const { draft } = await runLattice(store, null, id, { ...run, extract: true }, cfg, extract);
  expect(previewLattice(store, null, id, run, cfg).models.some((x) => x.name === draft!.name)).toBe(false);
  reviewLens(store, draft!.id, true);
  const pre = previewLattice(store, null, id, run, cfg);
  expect(pre.models.at(-1)?.name).toBe('履约节点');
  expect(pre.drafts).toHaveLength(0);
  expect(() => latticeRequest(pre, { ...run, hash: pre.hash, modelIds: [draft!.id] })).toThrow(/单独/);
});
it('packs unequal cards deterministically without overlap or changes to edges', async () => {
  const { store, id } = await setup();
  const raw = getBoard(store, id);
  const result = arrange(raw);
  expect(arrange(result).items).toEqual(result.items);
  expect(result.edges).toEqual(raw.edges);
  for (const [i, a] of result.items.entries())
    for (const b of result.items.slice(i + 1))
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
});
it('checks secondary sources, discards fake citations and prevents approval after a source changes', async () => {
  const { store, id, run } = await setup();
  const extract = async () =>
    JSON.stringify({
      name: '交付复核',
      method: '检查报告与报价',
      limit: '需原件',
      ref: 'S1',
      quote: '检测报告推迟',
      checks: [
        { ref: 'S2', quote: '合同：报价 6500', stance: '反例' },
        { ref: 'S2', quote: '合同：报价 6500', stance: '补充' },
        { ref: 'S9', quote: '从未出现过的引文', stance: '补充' },
      ],
    });
  const { draft } = await runLattice(
    store,
    null,
    id,
    { ...run, include: ['S1', 'S2'], confirmed: ['S2'], extract: true },
    cfg,
    extract,
  );
  expect(draft!.proofs?.map((p) => p.stance)).toEqual(['定义', '反例']);
  expect(draft!.rejectedProofs).toBe(1);
  store.run("UPDATE project_items SET text='修订后' WHERE id='c29'");
  expect(() => reviewLens(store, draft!.id, true)).toThrow(/来源已变化/);
  expect(previewLattice(store, null, id, run, cfg).models.some((m) => m.name === '交付复核')).toBe(false);
  reviewLens(store, draft!.id, false);
  expect(previewLattice(store, null, id, run, cfg).drafts).toHaveLength(0);
});
it('versions approved model updates and never exposes draft methods to ordinary analysis', async () => {
  const { store, id, run } = await setup();
  for (const version of [1, 2]) {
    const pre = previewLattice(store, null, id, run, cfg);
    const method = '检查交期版本' + version;
    const { draft } = await runLattice(store, null, id, { ...run, extract: true, hash: pre.hash }, cfg, async () =>
      JSON.stringify({ name: '交期检查', method, limit: '需原件', ref: 'S1', quote: '检测报告推迟' }),
    );
    expect(JSON.stringify(latticeRequest(pre, { ...run, hash: pre.hash }).messages)).not.toContain(method);
    reviewLens(store, draft!.id, true);
    expect(previewLattice(store, null, id, run, cfg).models.filter((m) => m.name === '交期检查')).toMatchObject([
      { version, method },
    ]);
  }
});

it('invalidates stored grants and outstanding previews on workspace or credential changes', async () => {
  const { store, id, run } = await setup();
  await runLattice(store, null, id, run, cfg, reply);
  expect(previewLattice(store, null, id, run, cfg).authorized).toBe(true);
  resetLatticeGrants(store);
  expect(previewLattice(store, null, id, run, cfg).authorized).toBe(false);
  const send = vi.fn(reply);
  await expect(runLattice(store, null, id, run, cfg, send)).rejects.toThrow(/重新预览/);
  expect(send).not.toHaveBeenCalled();
});
it('withholds an unsupported synthesis even when different judgments are returned', async () => {
  const { store, id, run } = await setup();
  const send = async () => (await reply()).replaceAll('检测报告推迟', '缺乏依据的引文');
  const { report } = await runLattice(store, null, id, run, cfg, send);
  expect(report?.summary).toContain('暂不采纳');
});
it('rechecks legacy draft quotations even when the original source has not changed', async () => {
  const { store, id, run } = await setup();
  const board = getBoard(store, id);
  board.items.find((item) => item.id === 'c28')!.text = '尚未批准本次上线安排';
  saveBoard(store, id, board);
  const request = { ...run, extract: true, hash: previewLattice(store, null, id, run, cfg).hash };
  const extract = async () => JSON.stringify({
    name: '上线复核', method: '确认审批', limit: '需记录', ref: 'S1', quote: '尚未批准本次上线安排',
  });
  const { draft } = await runLattice(store, null, id, request, cfg, extract);
  const key = 'lattice.catalog.v1';
  store.setKv(key, store.getKv(key)!.replaceAll('尚未批准本次上线安排', '批准本次上线安排'));
  expect(() => reviewLens(store, draft!.id, true)).toThrow(/草稿引文不完整/);
  reviewLens(store, draft!.id, false);
});
it('puts a manual report beside sources without moving or covering cards or frames', async () => {
  const { store, id, run } = await setup();
  const { report } = await runLattice(store, null, id, run, cfg, reply);
  const source = getBoard(store, id).items.find((i) => i.id === 'c28')!;
  const frame = { ...source, type: 'frame' as const, id: 'frame', x: source.w + 10, w: 800, h: 600 };
  for (const items of [[source], [source, frame], [{ ...source, x: 1e7, y: 1e7 }]]) {
    const before = structuredClone(items);
    const after = addReport({ items, edges: [] }, report!, () => 'edge');
    expect(after.items.slice(0, -1)).toEqual(before);
    const card = after.items.at(-1)!;
    expect(Math.max(Math.abs(card.x), Math.abs(card.y))).toBeLessThanOrEqual(1e7);
    for (const i of items)
      expect(i.x + i.w <= card.x || card.x + card.w <= i.x || i.y + i.h <= card.y || card.y + card.h <= i.y).toBe(true);
  }
});
it('merges checks per snapshot, keeps edited tasks unique and roundtrips completion without mutating history', async () => {
  const { store, id, run } = await setup();
  const { report } = await runLattice(store, null, id, run, cfg, reply);
  report!.rows[0].check = '核对报告日期。';
  report!.rows[1].check = ' 核对报告日期 ';
  const base = addReport(getBoard(store, id), report!, () => 'proof');
  const parent = base.items.at(-1)!;
  const tasks = checkTasks(base, parent.id, report!);
  expect(tasks).toHaveLength(1);
  expect(tasks[0].perspectives).toHaveLength(2);
  const ids = [tasks[0].id, tasks[0].id, 'unknown'];
  const next = addCheckTasks(base, parent.id, ids, () => 'taskEdge');
  expect(next.items.slice(0, -1)).toEqual(base.items);
  expect(next.edges.at(-1)).toMatchObject({ from: parent.id, to: tasks[0].id });
  const task = next.items.at(-1)!;
  expect(task.x + task.w <= parent.x || parent.x + parent.w <= task.x ||
    task.y + task.h <= parent.y || parent.y + parent.h <= task.y).toBe(true);
  task.meta!.taskDone = true;
  task.text = '已向检测机构确认';
  saveBoard(store, id, next);
  const saved = getBoard(store, id);
  expect(saved.items.find((i) => i.id === parent.id)?.meta?.latticeSnapshot).toBe(parent.meta!.latticeSnapshot);
  expect(checkTasks(saved, parent.id, report!)[0].status).toBe('已完成');
  const stale = new Map([[parent.id, true]]);
  expect(projectChecks(saved.items, stale)).toMatchObject([{
    text: '已向检测机构确认', original: '核对报告日期。', done: true, warning: '来源资料已变化',
  }]);
  expect(projectChecks(saved.items.filter((i) => i.id !== parent.id), stale)[0]).toMatchObject({
    source: undefined, warning: '原分析卡已移除', done: true,
  });
  expect(projectChecks(saved.items, new Map())[0].warning).toBe('');
  const broken = saved.items.map((i) => i.id === parent.id ? { ...i, meta: { latticeSnapshot: '{' } } : i);
  expect(projectChecks(broken, stale)[0].warning).toBe('无法匹配原始建议');
  expect(projectChecks(broken, stale)[0].trace).toBeUndefined();
  const trace = projectChecks(saved.items, stale)[0].trace!;
  expect(trace.task.findings.map(row => row.model)).toEqual(['dependency', 'alternatives']);
  expect(trace.task.findings[0].citations).toEqual([{ ref: 'S1', quote: '检测报告推迟' }]);
  expect(trace.task.findings[1].citations).toEqual([]);
  const swapped = JSON.parse(parent.meta!.latticeSnapshot!);
  swapped.report.key = 'different report with same check';
  const wrong = saved.items.map(i => i.id === parent.id ? { ...i, meta: { latticeSnapshot: JSON.stringify(swapped) } } : i);
  expect(projectChecks(wrong, stale)[0].trace).toBeUndefined();
  expect(() => addCheckTasks(saved, parent.id, ids, () => 'again')).toThrow(/没有可新建/);
  expect(() => addCheckTasks(saved, 'missing', ids, () => 'again')).toThrow(/移除/);
});
it('tracks only approved knowledge versions without adding revision data to the model request', async () => {
  const { store, id, run } = await setup();
  const question = '检测报告推迟至12月22日';
  const entry = saveEntry(store, { question, answer: '请向机构核对日期' }, 1000);
  const pre = previewLattice(store, null, id, run, cfg);
  const kb = pre.materials.find((s) => s.entry === entry.id)!;
  expect(kb.entryRevision).toHaveLength(64);
  const request = { ...run, hash: pre.hash, include: ['S1', kb.id], confirmed: [kb.id] };
  expect(JSON.stringify(latticeRequest(pre, request).messages)).not.toContain(kb.entryRevision);
  const { report } = await runLattice(store, null, id, request, cfg, reply);
  const board = addReport(getBoard(store, id), report!, () => 'proof');
  const card = board.items.at(-1)!;
  const check = () => knowledgeWarnings(store, board.items)[card.id];
  expect(check()).toBeUndefined();
  const legacy = JSON.parse(card.meta!.latticeSnapshot!);
  delete legacy.report.sources.find((s: { entry: number }) => s.entry).entryRevision;
  const old = { ...card, meta: { ...card.meta, latticeSnapshot: JSON.stringify(legacy) } };
  expect(knowledgeWarnings(store, [old])[card.id][0]).toContain('旧快照');
  const current = previewLattice(store, null, id, run, cfg);
  const excluded = await runLattice(store, null, id, { ...run, hash: current.hash }, cfg, reply);
  const other = addReport(getBoard(store, id), excluded.report!, () => 'other');
  saveEntry(store, { id: entry.id, question, answer: '未授权的替换内容' }, 1000);
  expect(check()?.[0]).toContain('版本已更新');
  expect(JSON.stringify(check())).not.toContain('未授权');
  expect(Object.keys(knowledgeWarnings(store, other.items))).toHaveLength(0);
  saveEntry(store, { id: entry.id, question, status: 'draft' });
  expect(check()?.[0]).toContain('已停用');
  deleteEntry(store, entry.id);
  expect(check()?.[0]).toContain('已删除');
  expect(card.meta!.latticeSnapshot).toContain('请向机构核对日期');
});
it('suspends a lens when counterevidence disappears and requires fresh approval even for an unchanged method', async () => {
  const { store, id, run } = await setup();
  const answer = async () => JSON.stringify({
    name: '交期核实', method: '查验报告原件', limit: '需机构签发', ref: 'S1', quote: '检测报告推迟',
    checks: [{ ref: 'S2', quote: '合同：报价 6500', stance: '反例' }],
  });
  const draft = (await runLattice(store, null, id, {
    ...run, extract: true, include: ['S1', 'S2'], confirmed: ['S2'],
  }, cfg, answer)).draft!;
  reviewLens(store, draft.id, true);
  const before = getBoard(store, id);
  const preview = () => previewLattice(store, null, id, run, cfg);
  const healthy = preview();
  saveBoard(store, id, { items: before.items.filter((it) => it.id !== 'c29'), edges: [] });
  const stale = preview();
  expect(stale.models.at(-1)?.warning).toContain('反例来源');
  const use = { ...run, modelIds: [draft.id], confirmed: [draft.id], hash: stale.hash };
  expect(() => latticeRequest(stale, use)).toThrow(/复核/);
  expect(() => latticeRequest(stale, { ...use, hash: healthy.hash })).toThrow(/变化/);
  saveBoard(store, id, before);
  expect(preview().models.at(-1)?.warning).toBeUndefined();
  store.run("UPDATE project_items SET text='变更' WHERE id='c29'");
  const renew = { ...run, hash: preview().hash, extract: true, renew: draft.id };
  expect(() => latticeRequest(preview(), renew)).toThrow(/单独确认/);
  const approved = { ...renew, confirmed: [draft.id] };
  const request = JSON.stringify(latticeRequest(preview(), approved).messages);
  expect(request).toContain('交期核实');
  expect(request).not.toContain('查验报告原件');
  expect(request).not.toContain('6500');
  const next = (await runLattice(store, null, id, approved, cfg, answer)).draft!;
  expect(preview().models.at(-1)?.warning).toBeTruthy();
  reviewLens(store, next.id, true);
  expect(preview().models.at(-1)).toMatchObject({ id: draft.id, version: 2, warning: undefined });
  expect(preview().previous?.[0]).toMatchObject({ version: 1, method: draft.method });
});
it('isolates drafts and proof quotes while allowing a separately confirmed method in another project', async () => {
  const { store, id, run } = await setup();
  const other = createProject(store, '第二项目').id;
  saveBoard(store, other, { items: [{ id: 'x', type: 'note', text: '物流日期' }], edges: [] });
  const selection = { ids: ['x'], question: '' };
  const preview = () => previewLattice(store, null, other, selection, cfg);
  const { draft } = await runLattice(store, null, id, { ...run, extract: true }, cfg, async () =>
    JSON.stringify({ name: '交期核实', method: '查验报告原件', limit: '需机构签发', ref: 'S1', quote: '检测报告推迟' }));
  expect(preview().drafts).toHaveLength(0);
  reviewLens(store, draft!.id, true);
  const p = preview();
  expect(p.models.at(-1)?.proofs).toBeUndefined();
  expect(p.models.at(-1)?.quote).toBeUndefined();
  const input = { ...run, ...selection, hash: p.hash, modelIds: [draft!.id] };
  expect(() => latticeRequest(p, input)).toThrow(/单独/);
  const payload = JSON.stringify(latticeRequest(p, { ...input, confirmed: [draft!.id] }).messages);
  expect(payload).toContain('查验报告原件');
  expect(payload).not.toContain('检测报告推迟');
});
it('suspends approved knowledge definitions when only the unpreviewed tail is changed', async () => {
  const { store, id, run } = await setup();
  const question = '检测报告推迟至12月22日';
  const answer = '核对机构签收记录' + '正文'.repeat(700);
  const entry = saveEntry(store, { question, answer }, 1000);
  const preview = () => previewLattice(store, null, id, run, cfg);
  const pre = preview();
  const kb = pre.materials.find((s) => s.entry === entry.id)!;
  const { draft } = await runLattice(store, null, id, {
    ...run, hash: pre.hash, extract: true, include: ['S1', kb.id], confirmed: [kb.id],
  }, cfg, async () => JSON.stringify({
    name: '交付核实', method: '查阅记录', limit: '需原件', ref: kb.id, quote: '核对机构签收记录',
  }));
  reviewLens(store, draft!.id, true);
  expect(preview().models.at(-1)?.warning).toBeUndefined();
  saveEntry(store, { id: entry.id, question, answer: answer + '尾部新增例外' }, 1000);
  expect(preview().models.at(-1)?.warning).toContain('定义来源');
  expect(preview().materials.find((s) => s.entry === entry.id)?.text).toEqual(kb.text);
});
it('rejects cosmetically different copies of a single judgment before recording a cloud grant', async () => {
  const { store, id, run } = await setup();
  const repeated = async () => JSON.stringify({
    rows: ['dependency', 'alternatives', 'premortem'].map((model, i) => ({
      model, judgment: ['待排期确认', '待排期确认。', '待排期 确认'][i], ref: 'S1', quote: '检测报告推迟',
    })),
  });
  await expect(runLattice(store, null, id, run, cfg, repeated)).rejects.toThrow(/判断文字重复/);
  expect(previewLattice(store, null, id, run, cfg).authorized).toBe(false);
});
it('keeps the selected question separate from evidence without renumbering or leaking excluded material', async () => {
  const { store, id, run } = await setup();
  const selection = { ...run, question: '是否已延期？' };
  const pre = previewLattice(store, null, id, selection, cfg);
  const input = { ...selection, include: ['S1', 'S2'], hash: pre.hash };
  const payload = JSON.parse(latticeRequest(pre, input).messages[1].content);
  expect(payload.question).toBe(selection.question);
  expect(payload.materials).toEqual([{ id: 'S2', text: pre.materials[1].text }]);
  const omitted = JSON.parse(latticeRequest(pre, { ...input, include: ['S2'] }).messages[1].content);
  expect(omitted.question).toBeUndefined();
  expect(JSON.stringify(omitted)).not.toContain('6500');
});
it('indexes only included evidence and persists locally restored quotes in history', async () => {
  const { store, id, run } = await setup();
  const input = { ...run, indexed: true };
  const request = latticeRequest(previewLattice(store, null, id, input, cfg), input);
  expect(request.passages?.map((p) => p.id)).toEqual(['S1.1']);
  expect(JSON.stringify(request.messages)).not.toContain('6500');
  const { report } = await runLattice(store, null, id, input, cfg, async () => JSON.stringify({
    rows: request.models.map((m) => ({ model: m.id, judgment: m.method, ref: 'S1.1' })),
  }));
  const snapshot = addReport(getBoard(store, id), report!, () => 'link').items.at(-1)!.meta!.latticeSnapshot!;
  const restored = readSnapshot(snapshot)!;
  expect(restored.indexed).toBe(true);
  expect(restored.rows[0].citations).toEqual([{ ref: 'S1', quote: '检测报告推迟至12月22日' }]);
  expect(snapshot).not.toContain('6500');
  expect(latticeRequest(previewLattice(store, null, id, input, cfg), {
    ...input, extract: true, hash: previewLattice(store, null, id, input, cfg).hash,
  }).passages).toBeNull();
});

it.each([false, true])('withholds unsupported certainty even with full coverage, indexed=%s', async (indexed) => {
  const { store, id, run } = await setup();
  const board = getBoard(store, id);
  board.items.find((item) => item.id === 'c28')!.text = '尚无银行到账记录';
  saveBoard(store, id, board);
  const input = { ...run, indexed, confirmed: ['S1'], hash: previewLattice(store, null, id, run, cfg).hash };
  const { report } = await runLattice(store, null, id, input, cfg, async () => JSON.stringify({
    summary: '材料显示对方未完成支付。',
    rows: ['dependency', 'alternatives', 'premortem'].map((model, i) => ({
      model, judgment: ['无法证明对方已付款', '无法确认对方是否付款', '不能判断对方已完成支付'][i],
      ref: indexed ? 'S1.1' : 'S1', quote: '尚无银行到账记录',
    })),
  }));
  expect(report!.summary).toContain('逐项判断不一致');
  const card = addReport(board, report!, () => 'link').items.at(-1)!;
  expect(card.text).not.toContain('对方未完成支付');
  expect(card.meta!.blindspot).toContain('仅表示无法确认');
  const restored = readSnapshot(card.meta!.latticeSnapshot!)!;
  expect(restored.rows).toHaveLength(3);
  expect(restored.consistencyWarnings).toEqual([expect.stringContaining('否定结论')]);
  expect(addReport(board, restored, () => 'again').items.at(-1)!.text).toEqual(card.text);
});

it('keeps personal check records out of model requests and shared Word content', async () => {
  const { store, id, run } = await setup();
  const { report } = await runLattice(store, null, id, run, cfg, reply);
  report!.rows[0].check = '确认日期';
  const base = addReport(getBoard(store, id), report!, () => 'proof');
  const parent = base.items.at(-1)!;
  const taskId = checkTasks(base, parent.id, report!)[0].id;
  const next = addCheckTasks(base, parent.id, [taskId], () => 'link');
  const task = next.items.at(-1)!;
  const origin = projectChecks(next.items, new Map())[0].trace!.origins[0];
  const record = { origin, outcome: '反驳' as const, claim: 'PRIVATE_CLAIM', basis: 'PRIVATE_BASIS', recordedAt: 1770000000000 };
  task.meta!.checkRecord = record;
  saveBoard(store, id, next);
  const board = getBoard(store, id);
  expect(projectChecks(board.items, new Map())[0]).toMatchObject({ done: false, record });
  expect(board.items.find(item => item.id === parent.id)?.meta?.latticeSnapshot).toBe(parent.meta!.latticeSnapshot);
  expect(projectChecks([task], new Map())[0]).toMatchObject({ record, originLabel: '原视角不可用' });
  const changed = { ...parent, meta: { ...parent.meta, latticeSnapshot: parent.meta!.latticeSnapshot + ' ' } };
  expect(projectChecks([task, changed], new Map())[0]).toMatchObject({
    record, trace: undefined, warning: '原视角快照无法匹配',
  });
  const selection = { ids: [taskId], question: '' };
  const pre = previewLattice(store, null, id, selection, cfg);
  const request = latticeRequest(pre, { ...run, ...selection, include: ['S1'], hash: pre.hash });
  expect(JSON.stringify(request.messages)).toContain('确认日期');
  expect(JSON.stringify(request)).not.toContain('PRIVATE_');
  const { projectShare, shareDocx } = await import('../src/core/project-share');
  const preview = projectShare(store, id);
  expect(JSON.stringify(preview)).not.toContain('PRIVATE_');
  const include = preview.parts.map(p => p.id);
  const data = await shareDocx(preview, { hash: preview.hash, include, confirmed: include });
  const { unzipSync } = await import('fflate');
  const xml = Buffer.from(unzipSync(data)['word/document.xml']).toString();
  expect(xml).toContain('确认日期');
  expect(xml).not.toContain('PRIVATE_');
});
it('drops malformed records without losing the task or progress', () => {
  const valid = { outcome: '支持', claim: '已收货', basis: '', recordedAt: 1770000000000 };
  const meta = { taskSource: 'grid_123', taskDone: true };
  for (const patch of [{ outcome: '已完成' }, { claim: ' ' }, { basis: 'x'.repeat(2001) }, { recordedAt: NaN }]) {
    expect(sanitizeItemMeta({ ...meta, checkRecord: { ...valid, ...patch } })).toEqual(meta);
  }
  expect(sanitizeItemMeta({ checkRecord: valid })?.checkRecord).toBeUndefined();
});

it('ordinary analysis accepts a single sourced item without sending reasoning models and restores its chart', async () => {
  const { store, id, run, pre } = await setup();
  const input: Run = { ...run, mode: 'ordinary', modelIds: ['private'] };
  const request = latticeRequest({ ...pre, models: [{ id:'private', name:'PRIVATE', source:'secret', method:'hidden', limit:'', version:1 }] }, input);
  expect(request.models).toEqual([]);
  expect(JSON.stringify(request.messages)).not.toContain('PRIVATE');
  const row = { category: '时间', judgment: '检测报告延期', ref:'S1', quote:'检测报告推迟至12月22日' };
  const { report } = await runLattice(store, null, id, input, cfg, async () => JSON.stringify({
    summary:'核对交付日期', rows:[row, row, { ...row, judgment:'已收款', quote:'已收款' }],
  }));
  expect(report?.rows).toHaveLength(1);
  expect(report?.consistencyWarnings).toContain('已排除 1 条没有匹配引文的信息');
  const card = addReport(getBoard(store, id), report!, () => 'e2').items.at(-1)!;
  expect(readSnapshot(card.meta!.latticeSnapshot!)?.mode).toBe('ordinary');
  expect(card.meta?.perspective).toBe('普通分析');
  const { quotedMetrics } = await import('../src/core/analysis-metrics');
  const quote = '甲报价120元，乙报价80元，丙报价1万元，预计报价-20元';
  const metrics = quotedMetrics({ ...report!, sources:[{id:'S1', layer:'选中', text:quote, sensitive:false}],
    rows:[{ ...report!.rows[0], citations:[{ref:'S1',quote},{ref:'S1',quote},{ref:'S2',quote:'报价50元'}] }] });
  expect(metrics).toHaveLength(1);
  expect(metrics[0][1].map(p => p.value)).toEqual([120,80]);
  const fresh = previewLattice(store, null, id, input, cfg);
  await expect(runLattice(store, null, id, { ...input, hash: fresh.hash }, cfg, async () => '{"rows":[]}')).rejects.toThrow(/没有匹配原文/);
});

it('distinguishes source membership from citation direction and rejects mismatched links', async () => {
  const { analysisLink, sourceUsage } = await import('../src/core/lattice');
  const { store, id, run } = await setup();
  const { report } = await runLattice(store, null, id, run, cfg, reply);
  const source = report!.sources[0];
  const quote = { ref: source.id, quote: '检测报告推迟' };
  const row = report!.rows[0];
  const usage = (support: boolean, counter: boolean) => sourceUsage({ ...report!, rows: [{
    ...row, citations: support ? [quote, quote] : [], counterCitations: counter ? [quote] : [],
  }] }, source);
  expect(usage(false, false).label).toBe('参与分析，未引用');
  expect(usage(true, false)).toMatchObject({ label:'支持引文', support:1 });
  expect(usage(false, true).label).toBe('反向引文');
  expect(usage(true, true).label).toBe('正反均有');
  expect(sourceUsage(report!, { ...source, text:'不同资料' }).label).toBe('引文需复核');
  const next = addReport(getBoard(store, id), report!, () => 'test-edge');
  const card = next.items.at(-1)!;
  const edge = next.edges.at(-1)!;
  expect(edge.label).toBe('来源');
  expect(analysisLink({ ...edge, label:'依据' }, card)?.label).toBe('支持引文');
  expect(analysisLink({ ...edge, from:'c2' }, card)).toBeUndefined();
  expect(analysisLink(edge)).toBeUndefined();
  expect(analysisLink(edge, { ...card, meta: { ...card.meta, latticeSnapshot:'{}' } })).toBeUndefined();
});

it('traces a single finding through existing verified edges without counting duplicate links', async () => {
  const { findingLinks,visualSourceEdges } = await import('../src/core/lattice');
  const { store, id, run } = await setup();
  const { report } = await runLattice(store, null, id, run, cfg, reply);
  const r = report!;
  const [first, second, third] = r.rows;
  const quote = { ref:r.sources[0].id, quote:'检测报告推迟' };
  first.citations = [quote, quote];
  first.counterCitations = [quote];
  second.citations = [];
  second.counterCitations = [];
  third.citations = [{ ...quote, quote:'并不存在的引文' }];
  const next = addReport(getBoard(store, id), r, () => 'verified-edge');
  const target = next.items.at(-1)!;
  const edge = next.edges.at(-1)!;
  const edges = [...next.edges, { ...edge, id:'copy' }, { ...edge, id:'wrong', from:'c2' }];
  expect(visualSourceEdges(target,edges,quote.ref).map(e=>e.id)).toEqual([edge.id,'copy']);
  expect(visualSourceEdges(target,[],quote.ref)).toEqual([]);
  expect(visualSourceEdges(target,edges,'unknown')).toEqual([]);
  expect(visualSourceEdges(target,[{...edge,meta:{...edge.meta,status:'rejected'}}],quote.ref)).toEqual([]);
  expect(visualSourceEdges({...target,id:'wrong'},edges,quote.ref)).toEqual([]);
  const trace = findingLinks(target, edges, first.model)!;
  expect(trace).toMatchObject({ support:1, counter:1, unused:0 });
  expect(trace.links.get(edge.id)?.label).toBe('正反均有');
  expect(trace.links.has('wrong')).toBe(false);
  expect(findingLinks(target, edges, second.model)?.unused).toBe(1);
  expect(findingLinks(target, edges, third.model)?.links.get(edge.id)?.invalid).toBe(1);
  expect(findingLinks(target, [], first.model)?.links.size).toBe(0);
  expect(findingLinks(target, edges, 'unknown')).toBeUndefined();
  expect(findingLinks({ ...target, id:'other' }, edges, first.model)).toBeUndefined();
  expect(edge.label).toBe('来源');
});

it.each([false,true])('verifies a multi-source judgment through the board snapshot, indexed=%s', async indexed => {
  const {store,id,run} = await setup();
  const board = getBoard(store,id);
  board.items.find(i => i.id === 'c27')!.text = '开售前必须完成检测。原定周五开售。';
  board.items.find(i => i.id === 'c28')!.text = '检测报告尚未交付。销售部称已获豁免。';
  saveBoard(store,id,board);
  const selection = {...run, ids:['c28','c27'], indexed, include:['S1','S2']};
  const input = {...selection, hash:previewLattice(store,null,id,selection,cfg).hash};
  const cite = (id:string, n:number, quote:string) => indexed ? {ref:id+'.'+n} : {ref:id,quote};
  const {report} = await runLattice(store,null,id,input,cfg,async messages => {
    const data = JSON.parse(String(messages[1].content)).materials;
    expect(data[0].id).toBe(indexed ? 'S1.1' : 'S1');
    expect(data[0].text).toContain('开售前必须完成检测');
    expect(data.at(-1).text).toContain('销售部称已获豁免');
    expect(messages[0].content).toContain('extraSupport');
    expect(messages[0].content).toContain('extraCounter');
    expect(messages[1].content).not.toContain('6500');
    return JSON.stringify({rows:[
      {model:'dependency',judgment:'开售条件仍待核实', ...cite('S1',1,'开售前必须完成检测。'),
        extraSupport:[cite('S2',1,'检测报告尚未交付。')],
        extraCounter:[cite('S2',2,'销售部称已获豁免。')]},
      {model:'alternatives',judgment:'需确认原排期',...cite('S1',2,'原定周五开售。'),
        extraSupport:[cite('S3',1,'未授权的内容')]},
      {model:'premortem',judgment:'开售前核实豁免范围', ...cite('S2',2,'销售部称已获豁免。')},
    ]});
  });
  let sequence = 0;
  const saved = addReport(board,report!,()=>'edge-'+sequence++).items.at(-1)!.meta!.latticeSnapshot!;
  expect(saved).not.toContain('未授权的内容');
  const restored = readSnapshot(saved)!;
  expect(restored.indexed).toBe(indexed);
  expect(restored.rows[0]).toMatchObject({evidence:'原文匹配',citations:[
    {ref:'S1',quote:'开售前必须完成检测。'},{ref:'S2',quote:'检测报告尚未交付。'}],
    counterCitations:[{ref:'S2',quote:'销售部称已获豁免。'}]});
  expect(restored.rows[1].evidence).toBe('部分匹配');
  expect(restored.rows[1].citations).toHaveLength(1);
});

it('uses compact reference arrays only on indexed local grids and restores original excerpts', async () => {
  const {store,id,run} = await setup();
  const local = {...cfg,baseUrl:'http://localhost'};
  const preview = previewLattice(store,null,id,run,local);
  const input = {...run,indexed:true,hash:preview.hash};
  const request = latticeRequest(preview,input);
  expect(request.messages[0].content).toContain('"refs":[]');
  expect(latticeRequest(preview,{...input,indexed:false}).messages[0].content).not.toContain('"refs":[]');
  expect(latticeRequest(preview,{...input,mode:'ordinary'}).messages[0].content).not.toContain('"refs":[]');
  const {report} = await runLattice(store,null,id,input,local,async () => JSON.stringify({
    rows:request.models.map(m => ({model:m.id,judgment:m.method,refs:['S1.1'],against:[]})),
  }));
  expect(report!.rows[0]).toMatchObject({evidence:'原文匹配',citations:[{ref:'S1',quote:'检测报告推迟至12月22日'}]});
});

it('limits a retry to one original lens after cloud grant and refuses changed scope or revoked consent', async () => {
  const {store,id,run} = await setup();
  const {report,retryContext} = await runLattice(store,null,id,run,cfg,reply);
  const input = {...run,hash:retryContext!.hash,grant:false,retry:{model:'premortem',scope:retryContext!.scope}};
  const send = vi.fn(async () => JSON.stringify({rows:[
    {model:'premortem',judgment:'预留检测延迟的缓冲时间',ref:'S1',quote:'检测报告推迟'},
  ]}));
  const {finding} = await runLattice(store,null,id,input,cfg,send);
  expect(finding?.evidence).toBe('原文匹配');
  const {replaceFinding} = await import('../src/core/lattice-coverage');
  const updated = replaceFinding(report!,finding!);
  expect(updated.rows.slice(0,2)).toEqual(report!.rows.slice(0,2));
  expect(updated.rows[2].judgment).not.toBe(report!.rows[2].judgment);
  expect(updated.summary).toContain('尚未重新综合');
  expect(() => replaceFinding(report!,{...finding!,judgment:report!.rows[0].judgment+'。'})).toThrow(/重复/);
  expect(() => replaceFinding(report!,{...finding!,evidence:'部分匹配'})).toThrow(/引文/);
  for (const change of [{grant:true},{include:['S1','S2'],confirmed:['S2']},{indexed:true},
    {retry:{...input.retry,model:'unknown'}},{mode:'ordinary' as const}]) {
    await expect(runLattice(store,null,id,{...input,...change},cfg,send)).rejects.toThrow();
  }
  revokeLattice(store,id);
  await expect(runLattice(store,null,id,input,cfg,send)).rejects.toThrow(/重新预览/);
  expect(send).toHaveBeenCalledTimes(1);
});

it('rechecks consent and exact evidence before synthesis, sends no full documents and refuses stale results', async () => {
  const {store,id,run} = await setup();
  const {report,retryContext} = await runLattice(store,null,id,run,cfg,async () => JSON.stringify({
    rows:['dependency','alternatives','premortem'].map((model,i) => ({
      model,judgment:['检测可能影响交付','存在改期风险','需要核对检测结果'][i],ref:'S1',quote:'检测报告推迟'})),
  }));
  const rows = report!.rows;
  const input = {...run,grant:false,hash:retryContext!.hash,synthesis:{scope:retryContext!.scope,rows}};
  const send = vi.fn(async () => JSON.stringify({summary:'排期需复核',disagreement:'核对签收记录', rows:[]}));
  const request = latticeRequest(previewLattice(store,null,id,input,cfg),input);
  expect(request.messages[1].content).not.toContain('12月22日');
  expect(request.messages[1].content).not.toContain('6500');
  expect(await runLattice(store,null,id,input,cfg,send)).toEqual({synthesis:{summary:'排期需复核',disagreement:'核对签收记录'}});
  for (const changed of [rows.slice(1),[rows[0],rows[0],rows[2]],rows.map(r=>({...r,evidence:'部分匹配' as const})),
    rows.map(r=>({...r,counterCitations:[{ref:'S2',quote:'报价 6500'}]}))]) {
    await expect(runLattice(store,null,id,{...input,synthesis:{...input.synthesis,rows:changed}},cfg,send)).rejects.toThrow();
  }
  await expect(runLattice(store,null,id,{...input,grant:true},cfg,send)).rejects.toThrow(/重新预览/);
  expect(send).toHaveBeenCalledTimes(1);
  await expect(runLattice(store,null,id,input,cfg,async () => {
    revokeLattice(store,id);
    return send();
  })).rejects.toThrow(/授权发生变化/);
});

it('identifies identical chart values by report reference and card, never by text', async () => {
  const { visualSourceEdges } = await import('../src/core/lattice');
  const {store,id,run} = await setup();
  const {report} = await runLattice(store,null,id,run,cfg,reply);
  const sources = ['a','b'].map((card,i)=>({...report!.sources[0],card,id:'S'+(i+1),text:'报价80元'}));
  const board = getBoard(store,id);
  const result = addReport({...board,edges:[]},{...report!,sources},()=>crypto.randomUUID());
  const target = result.items.at(-1)!;
  expect(visualSourceEdges(target,result.edges,'S2').map(edge=>edge.from)).toEqual(['b']);
  expect(visualSourceEdges(target,result.edges.slice(0,1),'S2')).toEqual([]);
});

it('按来源版本定位历史判断，区分失联、反向证据与旧报告',async()=>{
  const {sourceImpacts} = await import('../src/core/lattice-impact');
  const {computeSourceHash} = await import('../src/core/projects');
  const {store,id} = await setup();
  const board = getBoard(store,id);
  const report:import('../src/core/lattice').Report = {
    key:'a',question:'',summary:'',disagreement:'',models:[],sourceHash:'',
    sources:[{id:'S1',card:'c28',layer:'选中',text:'检测报告推迟至12月22日',sensitive:false}],
    sourceVersions:{c28:computeSourceHash(board,['c28'])},
    rows:[{model:'x',judgment:'交付延期',counter:'',check:'',evidence:'原文匹配',
      citations:[{ref:'S1',quote:'不在原文的报价'}],counterCitations:[{ref:'S1',quote:'检测报告推迟'}]}],
  };
  expect(sourceImpacts(report,board)).toEqual([]);
  board.items.find(i=>i.id==='c28')!.text='日期待定';
  expect(sourceImpacts(report,board)).toEqual([{ref:'S1',cardId:'c28',reason:'来源卡或文件已变化',
    comparison:expect.any(Object),rows:[{index:0,evidence:[{quote:'检测报告推迟',direction:'反向引文'}],judgment:'交付延期',tags:['交期与期限','反向证据']}]}]);
  expect(sourceImpacts({...report,sourceVersions:undefined},board)[0].reason).toBe('缺少单项版本');
  expect(sourceImpacts(report,{...board,items:[]})[0].reason).toBe('来源卡已移除');
  expect(readSnapshot(JSON.stringify({schema:1,report:{...report,sourceVersions:[]}}))).toBeNull();
});

it('按便签正文比对引文，不推断重复、节选或脱敏内容',async()=>{
  const {noteQuoteStatus} = await import('../src/core/lattice-impact');
  const quote='交付日期为周五';
  const old='[便签]\n'+quote;
  expect(noteQuoteStatus(old,quote+'，待确认',quote)).toBe('原位置仍有引文');
  expect(noteQuoteStatus(old,'现有'+quote,quote)).toBe('引文位置已变');
  expect(noteQuoteStatus(old,quote+quote,quote)).toBe('当前有多处相同引文');
  expect(noteQuoteStatus(old+quote,quote,quote)).toMatch(/历史位置/);
  expect(noteQuoteStatus(old,'周六交货',quote)).toBe('当前未找到原句');
  expect(noteQuoteStatus('[便签]\n联系[邮箱]','联系张三','联系[邮箱]')).toBe('原文需人工核对');
});

it('仅分享已采纳判断时隔离被驳回的内容、原稿和关系图，资料更新后须显式确认',async()=>{
  const {store,id,run}=await setup();
  const {report}=await runLattice(store,null,id,run,cfg,reply);
  const {projectShare,shareDocx}=await import('../src/core/project-share');
  const {sha256Hex}=await import('../src/core/projects');
  const board=addReport(getBoard(store,id),report!,()=> 'new-edge');
  const meta=board.items.at(-1)!.meta!;
  meta.findingReviews={digest:sha256Hex(meta.latticeSnapshot!),entries:[
    {index:0,action:'修改',text:'核查延期，金额1200元'},{index:1,action:'驳回',text:'PRIVATE_REASON'}]};
  saveBoard(store,id,board);
  const preview=projectShare(store,id,true);
  expect(preview.parts.map(p=>p.text)).toEqual(['核查延期,金额[金额]']);
  expect(preview.reviewNotes?.[0]).toMatch(/尚无核查记录.*数值未在支持引文/);
  expect(JSON.stringify(preview)).not.toContain('1200元');
  expect(preview.hash).not.toBe(projectShare(store,id).hash);
  const data=await shareDocx(preview,{hash:preview.hash,include:[0],confirmed:[0],acceptedOnly:true});
  const {unzipSync}=await import('fflate');
  const xml=Buffer.from(unzipSync(data)['word/document.xml']).toString();
  expect(xml).toContain('核查延期');
  expect(xml).not.toMatch(/1200元|PRIVATE_REASON|时间风险|已经开售|无关便签|尚无核查记录|数值未在支持引文/);
  store.run("UPDATE project_items SET text='修订' WHERE id='c28'");
  const pending=projectShare(store,id,true);
  expect(pending.parts[0].pending).toBe(true);
  const choice={hash:pending.hash,include:[0],confirmed:[0],acceptedOnly:true};
  await expect(shareDocx(pending,choice)).rejects.toThrow(/待复查/);
  const selected=await shareDocx(pending,{...choice,pendingConfirmed:[0]});
  const revised=Buffer.from(unzipSync(selected)['word/document.xml']).toString();
  expect(revised).toContain('待复查');
  expect(revised).not.toContain('1200元');
});

it('审核与核查任务联动，驳回不删除已有任务和共享建议',async()=>{
  const {store,id,run}=await setup();
  const {report}=await runLattice(store,null,id,run,cfg,reply);
  report!.rows.forEach((r,i)=>r.check=i===2?'单独核实':'同一事项');
  const base=addReport(getBoard(store,id),report!,()=> 'edge111');
  const parent=base.items.at(-1)!;
  const {sha256Hex}=await import('../src/core/projects');
  const rejected=(index:number)=>({index,action:'驳回' as const,text:'需重查'});
  parent.meta!.findingReviews={digest:sha256Hex(parent.meta!.latticeSnapshot!),entries:[rejected(0),rejected(2)]};
  const tasks=checkTasks(base,parent.id,report!);
  expect(tasks).toHaveLength(1);
  expect(tasks[0].findings).toEqual([report!.rows[1]]);
  const saved=addCheckTasks(base,parent.id,[tasks[0].id],()=> 'new111');
  parent.meta!.findingReviews.entries.push(rejected(1));
  expect(checkTasks(base,parent.id,report!)).toHaveLength(0);
  expect(checkTasks(saved,parent.id,report!)[0].status).toBe('待核查');
  expect(projectChecks(saved.items,new Map())[0].trace).toBeDefined();
});

it('共用任务的完成状态与人工结论分开，依据只属于核对过的原句',async()=>{
  const {findingFollowup}=await import('../src/core/lattice');
  const {store,id,run}=await setup();
  const {report}=await runLattice(store,null,id,run,cfg,reply);
  const [a,b]=report!.rows;
  a.check=b.check='核实检测报告';
  const base=addReport(getBoard(store,id),report!,()=> 'proof114');
  const source=base.items.at(-1)!.id;
  const task=checkTasks(base,source,report!)[0];
  const next=addCheckTasks(base,source,[task.id],()=> 'edge114');
  const card=next.items.at(-1)!;
  card.meta!.taskDone=true;
  card.text='已联系检测机构';
  const read=()=>checkTasks(next,source,report!)[0];
  expect(read().currentText).toBe(card.text);
  expect(findingFollowup(read(),a,a.judgment,false).label).toBe('尚无核查记录');
  const origin=projectChecks(next.items,new Map())[0].trace!.origins[0];
  card.meta!.checkRecord={origin,claim:a.judgment,basis:'签收回执',outcome:'反驳',recordedAt:1};
  expect(findingFollowup(read(),a,a.judgment,false)).toEqual({label:'人工核查 · 反驳',basis:'签收回执'});
  expect(findingFollowup(read(),b,b.judgment,false).basis).toBeUndefined();
  expect(findingFollowup(read(),a,'修订金额',false).label).toContain('重新核查');
  expect(findingFollowup(read(),a,a.judgment,true).basis).toBeUndefined();
});
