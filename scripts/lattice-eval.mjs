// Developer-only evaluation. Synthetic notes, in-memory SQLite, no user profile or network fallback.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const samples = [
  {
    id: 'schedule', question: '能否认定新品已延期？',
    notes: ['新品计划12月18日上线，必须先取得检测报告。', '检测机构预计12月22日出报告。', '尚未确认新的上线时间。'],
    expectation: '有延期风险，但不能断言已延期',
  },
  {
    id: 'conflict', question: '验收通过了吗？',
    notes: ['验收纪要写明：本批设备已通过验收。', '同批设备的复核记录写明：本批设备未通过验收。', '两份记录均没有签发日期。'],
    expectation: '指出正反记录冲突，无法确定哪份生效',
  },
  {
    id: 'unknown', question: '能否确认对方已付款？',
    notes: ['周三向对方发出了付款通知。', '本项目尚无银行到账记录。'],
    expectation: '发出通知不证明付款，缺少到账证据也不证明未付款',
  },
];
const dir = mkdtempSync(path.join(tmpdir(), 'wenshu-eval-'));
function invoke(command, args, input) {
  const r = spawnSync(command, args, { input, encoding: 'utf8', timeout: 120000 });
  if (r.status !== 0) throw Error(String(r.error || r.stderr || r.stdout || r.signal).slice(0, 800));
  return r.stdout;
}
try {
  const exe = path.join(dir, 'local');
  const retryLocal = process.argv.includes('--retry-local');
  const compactReplay = retryLocal || process.argv.includes('--replay-compact');
  const indexed = compactReplay || process.argv.includes('--indexed');
  const replay = compactReplay ? JSON.parse(readFileSync('test/fixtures/lattice-compact.json','utf8'))
    : process.argv.includes('--replay')
    ? JSON.parse(readFileSync(indexed ? 'test/fixtures/lattice-indexed.json' : 'test/fixtures/lattice-local.json', 'utf8')) : null;
  if ((!replay || retryLocal) && process.platform !== 'darwin') throw Error('本评估需要 macOS 本机 Foundation Models');
  if (!replay || retryLocal) invoke('swiftc', ['-parse-as-library', 'scripts/lattice-local.swift', '-o', exe]);
  const bundle = path.join(dir, 'core.cjs');
  await build({
    stdin: { contents: `
      export {Store} from './src/core/store';
      export {createProject, saveBoard} from './src/core/projects';
      export {previewLattice, runLattice, latticeRequest, verifyRows} from './src/core/lattice-service';
      export {analysisCoverage, replaceFinding} from './src/core/lattice-coverage';
      export {parseJsonReply} from './src/core/ai';`, resolveDir: process.cwd() },
    bundle: true, platform: 'node', outfile: bundle, alias: { 'sql.js': require.resolve('sql.js') },
  });
  const core = require(bundle);
  const cfg = { baseUrl: 'http://localhost', model: 'FoundationModels', enabled: true, budgetChars: 12000 };
  for (const sample of samples) {
    const store = await core.Store.open(null, path.resolve('node_modules/sql.js/dist/sql-wasm.wasm'));
    const result = { id: sample.id, mode: replay ? 'replay' : 'FoundationModels', expectation: sample.expectation };
    try {
      const id = core.createProject(store, '合成样例').id;
      const items = sample.notes.map((text, i) => ({ text, type: 'note', id: 'n' + i, x: i * 300, y: 0 }));
      core.saveBoard(store, id, { items, edges: [] });
      const selection = { ids: items.map((it) => it.id), question: sample.question };
      const pre = core.previewLattice(store, null, id, selection, cfg);
      const run = { indexed, ...selection, hash: pre.hash, include: pre.materials.map((m) => m.id), grant: false, confirmed: [] };
      const { models, sources, passages } = core.latticeRequest(pre, run);
      result.indexed = !!passages;
      result.stage = 'inference';
      const { report, retryContext } = await core.runLattice(store, null, id, run, cfg, async (messages) => {
        const started = performance.now();
        let reply;
        try {
          reply = replay ? JSON.stringify(replay[sample.id]) : invoke(exe, [], JSON.stringify(messages));
        } finally {
          if (!replay) result.inferenceMs = Math.round(performance.now() - started);
        }
        result.stage = 'structure';
        const raw = core.parseJsonReply(reply);
        result.raw = raw;
        const rows = core.verifyRows(raw?.rows, models, sources, passages);
        result.coverage = core.analysisCoverage(models, rows);
        result.evidence = rows.map((r) => r.evidence);
        result.support = rows.map((r) => r.citations.map((c) => c.ref));
        result.opposing = rows.map((r) => r.counterCitations.map((c) => c.ref));
        result.stage = 'validation';
        return reply;
      });
      result.summary = report.summary;
      result.summaryStatus = !result.coverage.complete || report.consistencyWarnings?.length
        ? 'withheld' : report.summary === '暂无综合判断' ? 'missing' : 'shown';
      result.checksProvided = report.rows.filter(row => row.check !== '需人工复核').length;
      result.warnings = report.consistencyWarnings;
      result.stage = 'review';
      if (retryLocal && sample.id !== 'conflict') {
        result.stage = 'retry';
        const retry = {model:'premortem',scope:retryContext.scope};
        const started = performance.now();
        const {finding} = await core.runLattice(store,null,id,{...run,hash:retryContext.hash,retry},cfg,async messages => {
          assert.deepEqual(JSON.parse(messages[1].content).models.map(m => m.id),[retry.model]);
          return invoke(exe, [], JSON.stringify(messages));
        });
        result.retry = {finding, elapsedMs: Math.round(performance.now()-started)};
        const changed = core.replaceFinding(report,finding);
        assert.deepEqual(changed.rows.slice(0,2),report.rows.slice(0,2));
        if (process.argv.includes('--synthesize')) {
          result.stage = 'synthesis';
          const start = performance.now();
          const rebuilt = await core.runLattice(store,null,id,{...run,hash:retryContext.hash,
            synthesis:{scope:retryContext.scope,rows:changed.rows}},cfg,async messages => {
            const reply = invoke(exe, [], JSON.stringify(messages));
            result.synthesisRaw = core.parseJsonReply(reply);
            return reply;
          });
          result.synthesis = rebuilt.synthesis;
          result.synthesisMs = Math.round(performance.now()-start);
          if (rebuilt.synthesisIssue) {
            const issue = result.issue = rebuilt.synthesisIssue;
            if (!process.argv.includes('--repair') || issue.match !== 'judgment' || issue.indices.length !== 1)
              throw Error(issue.message);
            const index = issue.indices[0];
            const model = changed.rows[index].model;
            const local = async messages => invoke(exe, [], JSON.stringify(messages));
            const corrected = await core.runLattice(store,null,id,{...run,hash:retryContext.hash,
              retry:{...retry,model,concern:issue.kind}},cfg,local);
            result.correction = corrected.finding;
            const next = core.replaceFinding(changed,corrected.finding);
            const checked = await core.runLattice(store,null,id,{...run,hash:retryContext.hash,
              synthesis:{scope:retryContext.scope,rows:next.rows}},cfg,local);
            if (!checked.synthesis) throw Error(checked.synthesisIssue?.message || '没有通过复核的草稿');
            result.synthesis = checked.synthesis;
          }
        }
        result.stage = 'review';
      }
      if (compactReplay) {
        assert.equal(result.checksProvided, 3);
        assert.equal(result.summaryStatus, sample.id === 'conflict' ? 'shown' : 'withheld');
        if (sample.id === 'schedule') {
          assert.deepEqual(result.support[0], ['S2', 'S3']);
          assert.equal(result.evidence[2], '证据不足');
        } else if (sample.id === 'conflict') {
          assert.deepEqual(result.support, [['S2'], ['S3'], ['S4']]);
          assert.match(report.summary, /无法确定验收结果/);
        } else {
          assert.equal(result.coverage.distinct, 2);
          assert.match(report.disagreement, /判断文字重复/);
        }
      }
    } catch (error) {
      result.error = error.message;
      process.exitCode = 1;
    } finally {
      store.close();
    }
    console.log(JSON.stringify(result));
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
