import { checkComparisons } from './clue-comparison.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

async function until(read, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await delay(90);
  }
  assert.fail('Timed out waiting for the saved board state');
}

export async function runClueAi({ electron, require, appDir, runDir, shotsDir, check }) {
  const shots = process.env.SUKU_CLUE_AI_SHOTS || shotsDir;
  const library = path.join(runDir, 'clue-ai-library');
  fs.mkdirSync(shots, { recursive: true });
  fs.mkdirSync(library, { recursive: true });
  const fixtures = path.join(appDir, 'test', 'fixtures', 'clue-wall');
  const names = fs.readdirSync(fixtures);
  const texts = Object.fromEntries(names.map((name) => [name, fs.readFileSync(path.join(fixtures, name), 'utf8')]));
  Object.assign(texts, {
    '05-补充报价.txt': '捷盛 HC-18 报价单\n报价日期：2026-11-19\n捷盛 HC-18 含税单价为 500 元。\n合同签署后 12 天交货。',
    '06-送货确认.txt': '日期：2026-11-20\n发货后 12 天交货。\n海川 HC-18 送达甲方仓库。',
    '07-质量复检.txt': '日期：2026-11-21\n海川 HC-18 复检合格率为 100%。',
    '08-项目纪要.txt': '日期：2026-11-22\n海川 HC-18 项目等待双方书面确认。',
    '09-付款条款.txt': '日期：2026-11-23\n签订合同后预付 25%，发货前支付余款。',
    '10-有效期说明.txt': '日期：2026-11-24\n海川 HC-18 报价有效期截至 2026-12-15。',
  });
  for (const [name, value] of Object.entries(texts)) fs.writeFileSync(path.join(library, name), value);
  const type = ['报价单', '合同', '质检报告', '邮件', '报价单', '邮件', '质检报告', '会议纪要', '合同', '邮件'];
  const metric = [
    ['价格', 480, '元', '含税单价'], ['价格', 510, '元', '含税单价'], ['质量', 98, '%', '合格率'],
    ['质量'], ['价格', 500, '元', '含税单价'], ['交期', 12, '天', '承诺交期'], ['质量', 100, '%', '合格率'],
    ['承诺'], ['条款', 25, '%', '预付款比例'], ['条款'],
  ];
  let maxCandidates = 0;
  let analyses = 0;
  let links = 0;
  const singleFormats = [];
  const questions = new Set();
  const errors = [];
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      if (body.model === 'clue-legacy-fixture') {
        singleFormats.push(body.response_format?.type);
        if (body.response_format) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'response_format is not supported' } }));
          return;
        }
      } else {
        assert.equal(body.response_format?.type, 'json_schema');
        const set = body.response_format.json_schema;
        assert.equal(set.strict, true);
        assert.ok(['clue_extract', 'clue_links'].includes(set.name));
      }
      const input = JSON.parse(body.messages.at(-1).content);
      let result;
      if (input.name?.startsWith('专项-')) {
        const facts = input.text.split('\n').filter((s) => /转授权|单价|出厂|到货|运费/.test(s)).map((s) => ({
          text:s.split(' | ')[0], kind:s.includes('单价')?'价格':/出厂|到货/.test(s)?'交期':'条款',
        }));
        result = {clues:facts,docType:input.name.endsWith('eml')?'邮件':'报价单',role:'evidence'};
      } else if (input.anchor?.name?.startsWith('专项-')) result = {relations:[]};
      else if (input.name) {
        analyses++;
        questions.add(input.decisionQuestion);
        const index = Number(input.name.slice(0, 2)) - 1;
        const [kind, value, unit, label] = metric[index];
        const lines = input.text.split('\n');
        const dateLine = lines.find((s) => s.includes('2026-11')) ?? '';
        const quoteLine = typeof value === 'number'
          ? lines.find((s) => s.includes(`${value}${unit}`) || s.includes(`${value} ${unit}`))
          : lines.find((s) => /外观划伤|书面确认|有效期截至/.test(s));
        assert.ok(quoteLine, `fixture text missing in request ${input.name}`);
        const quote = quoteLine.split(' | ', 1)[0];
        result = {
          docType: type[index], role: index === 0 || index === 4 ? 'option' : index === 9 ? 'premise' : 'evidence',
          confidence: .96, date: dateLine.match(/2026-11-\d{2}/)?.[0], dateQuote: dateLine.split(' | ', 1)[0], summary: quote,
          parties: ['海川'], clues: [{ text: quote, kind, entities: ['海川', 'HC-18'] }],
          analysis: [{ kind: 'interpretation', text: '可以据此核对报价与现有条件是否一致。', quotes: [quote] }],
          decision: [
            { dimension: 'tradeoffs', basis: 'stated', text: '资料明确列出这个报价口径。', quotes: [quote] },
            { dimension: 'risks', basis: 'inferred', text: '条款差异可能影响比较结果。', quotes: [quote] },
            ...(index === 2 || index === 3 ? [] : [{ dimension: 'options', basis: 'missing', text: '补充维持现状的成本和其他方案。' }]),
          ],
          measurements: label ? [{ metric: label, value, unit, quote }] : [],
        };
      } else {
        links++;
        maxCandidates = Math.max(maxCandidates, input.candidates.length);
        const here = input.anchor.name.slice(0, 2);
        const candidate = (a, b) => input.candidates.find((c) => (here === a && c.name.startsWith(b)) || (here === b && c.name.startsWith(a)));
        const conflict = candidate('01', '02');
        const misleading = candidate('01', '05');
        const verify = candidate('03', '04');
        const edge = (target, relationType, label) => ({
          toId: target.id, relationType, label, confidence: .99,
          fromQuote: 'L1', toQuote: 'L1', polarity: 'against',
        });
        result = { relations: [
          ...(conflict ? [edge(conflict, '矛盾冲突', '运费说法冲突')] : []),
          ...(misleading ? [edge(misleading, '矛盾冲突', '报价互相矛盾')] : []),
          ...(verify ? [edge(verify, '对比差异', '外观质量记录')] : []),
        ] };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
    } catch (error) {
      errors.push(String(error));
      res.writeHead(500).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let app;
  try {
    app = await electron.launch({
      executablePath: process.env.SUKU_CLUE_AI_EXE || require('electron'),
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-backgrounding-occluded-windows',
        ...(process.env.SUKU_CLUE_AI_EXE ? [] : [appDir])],
      env: { ...process.env, SUKU_E2E: '1', SUKU_DATA_DIR: path.join(runDir, 'clue-ai-data'), SUKU_NO_OCR: '1' },
      timeout: 60000,
    });
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 });
    const shot = (name) => process.env.SUKU_CLUE_AI_NO_SHOTS ? Promise.resolve()
      : page.screenshot({ path: path.join(shots, name) });
    const call = (method, ...args) => page.evaluate(([m, a]) => window.suku.call(m, ...a), [method, args]);
    const root = await call('addRoot', library, 'readonly', 'off');
    const boardProject = await call('createProject', '海川采购核对');
    await call('updateProject', boardProject.id, { boardSkin: 'clue' });
    await until(async () => (await call('query', { rootId: root.id, allVersions: true })).length === 10, 20000);
    const files = await call('query', { rootId: root.id, allVersions: true });
    await call('aiSaveConfig', { enabled: true, model: 'clue-fixture', baseUrl: 'https://example.test/v1' });
    const denied = await call('clueConfig', boardProject.id);
    await call('clueSaveSettings', boardProject.id, { cloudHost: denied.host, autoConfirm: true });
    const allowed = await call('clueConfig', boardProject.id);
    await call('aiSaveConfig', { enabled: true, model: 'clue-fixture', baseUrl: `http://127.0.0.1:${server.address().port}/v1` });
    check('AI 线索墙：项目默认拒绝云端，授权限定指定服务', !denied.available && allowed.available);

    await page.reload();
    await page.getByTestId('nav-project').filter({ hasText: boardProject.name }).click();
    const mark = await page.locator('.brand .logo').evaluate((el) => {
      const style = getComputedStyle(el);
      return { color: style.backgroundColor, image: style.backgroundImage };
    });
    check('文枢：窗口标志为纯墨绿色', mark.color === 'rgb(48, 75, 65)' && mark.image === 'none');
    const wall = page.getByTestId('board-canvas');
    const ready = page.getByTestId('clue-ai-run');
    const waitClueAiReady = async () => {
      await wall.waitFor({ timeout: 15000 });
      await page.waitForFunction(
        () => !!document.querySelector('[data-testid="clue-ai-run"]:enabled, [data-testid="empty-tools"]'),
        null,
        { timeout: 15000 },
      );
      const expand = page.getByTestId('empty-tools');
      if (await expand.isVisible().catch(() => false)) {
        await expand.click();
      }
      await page.waitForFunction(() => document.querySelector('[data-testid="clue-ai-run"]:enabled'), null, { timeout: 15000 });
    };
    await waitClueAiReady();
    const started = Date.now();
    const drop = (ids) => wall.evaluate((el, ids) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData('application/x-suku-ids', JSON.stringify(ids));
      const { left, top } = el.getBoundingClientRect();
      el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientX: left + 200, clientY: top + 180 }));
    }, ids);
    await drop(files.map((f) => f.id));
    await wall.getByTestId('clue-note-group').first().waitFor({ timeout: 90000 });
    await until(async () => {
      const b = await call('getBoard', boardProject.id);
      const job = await call('clueJob', boardProject.id);
      return b.items.filter((i) => i.meta?.clueExtract).length === 10 && job.status === 'done' && !job.batch;
    }, 60000);
    const board = await call('getBoard', boardProject.id);
    assert.deepEqual(errors, []);
    check('AI 线索墙：拖入 10 份资料，完成识别分类及增量关联', analyses === 10 && links > 0 && maxCandidates <= 8, `${Date.now() - started}ms`);
    check('AI 线索墙：证物都有原文，普通线可确认，冲突线待确认',
      board.items.filter((i) => i.type === 'file').every((i) => i.meta?.clueExtract?.clues.length) &&
      board.edges.some((e) => e.meta?.status === 'confirmed') &&
      board.edges.some((e) => e.meta?.relationType === '矛盾冲突' && e.meta.status === 'suggested' && e.meta.quotes.length === 2),
      JSON.stringify(board.edges.map((e) => ({ rel: e.meta?.relationType, status: e.meta?.status, quotes: e.meta?.quotes?.length }))));
    const firstOffer = board.items.find((i) => i.fileName === '01-报价单.txt');
    const secondOffer = board.items.find((i) => i.fileName === '05-补充报价.txt');
    const offers = new Set([firstOffer.id, secondOffer.id]);
    const comparison = board.edges.find((e) => offers.has(e.from) && offers.has(e.to));
    check('AI 线索墙：跨供应商报价只作对比，同一供应商的互斥运费条款保留冲突', comparison?.meta?.relationType === '对比差异' &&
      comparison.meta.summary.includes('供应商不同') &&
      board.edges.filter((e) => e.meta?.relationType === '矛盾冲突').every((e) => e.label === '运费承担冲突'));
    await page.getByTestId('board-fit').click();
    const noteGroup = wall.getByTestId('clue-note-group').filter({ hasText: '价格' });
    const note = wall.getByTestId('board-item-note').filter({ hasText: '480 元' });
    await note.first().waitFor();
    check('AI 线索墙：同主题便签有淡色虚线分组和出处', (await noteGroup.count()) === 1 &&
      await noteGroup.evaluate((el) => getComputedStyle(el).borderTopStyle === 'dashed') &&
      (await note.first().locator('.clue-note-source').count()) === 1);
    await shot('01-自动分组.png');

    const beforeGroup = await noteGroup.evaluate((el) => el.style.width);
    const card = await note.boundingBox();
    assert.ok(card);
    await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2);
    await page.mouse.down();
    await page.mouse.move(card.x + card.width / 2 - 25, card.y + card.height / 2 + 4, { steps: 5 });
    await page.mouse.up();
    check('AI 线索墙：拖动便签时分组框跟随同组边界',
      await noteGroup.evaluate((el, before) => el.style.width !== before, beforeGroup));

    await page.getByTestId('clue-charts').click();
    const modal = page.getByRole('dialog');
    await modal.getByRole('button', { name: '数值对比' }).click();
    check('AI 线索墙：同指标同单位生成数值对比，数值能回原文',
      (await modal.getByText('480 元').count()) === 1 && (await modal.getByText('510 元').count()) === 1 &&
      (await modal.locator('.clue-chart-source').count()) >= 3);
    await shot('02-数值对比.png');
    await modal.getByRole('button', { name: '时间线' }).click();
    check('AI 线索墙：从证物日期生成时间线', (await modal.locator('time').count()) === 10);
    await shot('03-时间线.png');
    await page.keyboard.press('Escape');

    await page.getByTestId('clue-ai-options').click();
    await modal.getByRole('button', { name: /运费承担冲突/ }).click();
    check('AI 线索墙：冲突两端的原文可在同一窗口核对', (await modal.locator('blockquote').count()) === 2);
    await shot('04-冲突出处.png');
    await modal.getByRole('button', { name: '驳回', exact: true }).click();
    await modal.locator('textarea').fill('两份文件的报价口径需另行统一');
    await modal.getByRole('button', { name: '驳回', exact: true }).click();
    const rejected = await until(async () => (await call('getBoard', boardProject.id)).edges.find((e) => e.meta?.status === 'rejected'));
    await ready.click();
    await until(async () => {
      const state = await call('clueJob', boardProject.id);
      return state.status === 'done' && !state.batch;
    });
    const rerun = await call('getBoard', boardProject.id);
    check('AI 线索墙：再次整理不会重建同类已驳回冲突或重复生成便签', rerun.edges.filter((e) => e.meta?.relationType === '矛盾冲突').length === 1 &&
      rerun.items.filter((i) => i.meta?.clueFact).length === board.items.filter((i) => i.meta?.clueFact).length);
    assert.ok(comparison);
    const legacy = { ...comparison, label: '旧版误判', meta: {
      ...comparison.meta, relationType: '矛盾冲突', status: 'suggested', suggested: true, summary: undefined,
    } };
    await call('saveBoard', boardProject.id, { ...rerun, edges: rerun.edges.map((e) => e.id === legacy.id ? legacy : e) });
    await page.reload();
    await page.getByTestId('nav-project').filter({ hasText: boardProject.name }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="clue-ai-run"]:enabled'));
    await ready.click();
    await until(async () => {
      const edges = (await call('getBoard', boardProject.id)).edges;
      return edges.some((e) => e.id === legacy.id && e.meta?.relationType === '对比差异') &&
        edges.some((e) => e.id === rejected.id && e.meta?.status === 'rejected');
    });
    const repaired = (await call('getBoard', boardProject.id)).edges;
    check('AI 线索墙：重新整理复核旧自动误判，已驳回的冲突保持原样',
      repaired.some((e) => e.id === legacy.id && e.meta?.relationType === '对比差异') &&
      repaired.some((e) => e.id === rejected.id && e.meta?.status === 'rejected'));
    await page.getByTestId('board-undo').click();
    await until(async () => (await call('getBoard', boardProject.id)).edges.find((e) => e.id === legacy.id)?.label === '旧版误判');
    await page.getByTestId('board-redo').click();
    await until(async () => (await call('getBoard', boardProject.id)).edges.find((e) => e.id === legacy.id)?.meta?.relationType === '对比差异');
    check('AI 线索墙：复核旧建议可撤销和重做', true);
    await page.getByTestId('clue-ai-options').click();
    await modal.getByRole('button', { name: /单价差异/ }).first().click();
    check('AI 线索墙：普通差异显示两份原文和口径说明', await modal.getByText('对比差异', { exact: true }).isVisible()
      && (await modal.locator('blockquote').count()) === 2 && await modal.getByText(/供应商不同/).isVisible());
    await shot('07-普通条款差异.png');
    await page.keyboard.press('Escape');
    await page.getByTestId('clue-ai-options').click();
    await modal.getByRole('checkbox', { name: '显示 AI 便签的虚线分组' }).click();
    await wall.getByTestId('clue-note-group').first().waitFor({ state: 'detached' });
    check('AI 线索墙：隐藏分组后便签仍可使用', (await wall.locator('.clue-note-source').count()) > 0);
    await page.keyboard.press('Escape');
    await page.getByTestId('clue-decision').click();
    await modal.getByLabel('证据文件').selectOption({ label: '01-报价单.txt' });
    await modal.getByLabel('对照文件').selectOption({ label: '02-合同草稿.txt' });
    check('AI 线索墙：决策依据可按六个维度并排核对两份资料',
      await modal.locator('.clue-decision-grid article').count() === 6 &&
      await modal.locator('.clue-decision-grid article').first().locator('.clue-decision-entry').count() === 2);
    await shot('05-决策依据.png');
    const question = '海川报价是否满足 500 元预算和 15 天交期？';
    await modal.getByRole('textbox').fill(question);
    await modal.getByRole('button', { name: '按此问题分析' }).click();
    await until(async () => {
      const result = await call('getBoard', boardProject.id);
      return result.items.filter((i) => i.meta?.clueExtract?.decisionQuestion === question).length === 10;
    });
    check('AI 线索墙：新决策问题保存并送入资料分析', questions.has(question) &&
      (await call('clueConfig', boardProject.id)).settings.decisionQuestion === question);

    const single = await call('createProject', '一份报价的要点');
    await call('updateProject', single.id, { boardSkin: 'clue' });
    await call('aiSaveConfig', { enabled: true, model: 'clue-legacy-fixture', baseUrl: `http://127.0.0.1:${server.address().port}/v1` });
    await page.reload();
    await page.getByTestId('nav-project').filter({ hasText: single.name }).click();
    await waitClueAiReady();
    await drop([files.find((f) => f.name.startsWith('01')).id]);
    await modal.getByText('原文要点', { exact: true }).waitFor({ timeout: 15000 });
    check('AI 线索墙：拖一份文件自动展示原文要点与有出处的分析',
      (await modal.getByText('AI 分析', { exact: true }).count()) === 1 &&
      (await modal.getByText('查看原文依据', { exact: true }).count()) === 1);
    check('AI 线索墙：服务拒绝 JSON 模式时回退到普通响应',
      singleFormats.length === 3 && singleFormats[0] === 'json_schema' && singleFormats[1] === 'json_object' && singleFormats[2] === undefined);
    await shot('06-单文件要点与分析.png');
    await modal.getByRole('button', { name: '决策依据', exact: true }).click();
    check('AI 线索墙：决策页区分原文明示、推断和待补证据', await modal.getByText('原文明示', { exact: true }).count() === 1 &&
      await modal.getByText('AI 推断', { exact: true }).count() === 1 &&
      await modal.getByText('待补证据', { exact: true }).count() === 4);
    await page.keyboard.press('Escape');
    await checkComparisons({page,call,drop,runDir,check,shot,until});
  } finally {
    await app?.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
