import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';

export async function runDecision({ electron, require, appDir, runDir, check, shotsDir }) {
  const dir = path.join(runDir, 'decision-library');
  const dataDir = path.join(runDir, 'decision-data');
  const shots = process.env.SUKU_DECISION_SHOTS || shotsDir;
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(shots, { recursive: true });
  const texts = { '供方报价.txt': '2026-12-10 含税单价为 480 元，运费已包含在报价中。', '合同草稿.txt': '买方另行支付运费，合同签订后预付 30%。' };
  for (const [name, value] of Object.entries(texts)) fs.writeFileSync(path.join(dir, name), value);
  const exe = process.env.SUKU_DECISION_EXE;
  const app = await electron.launch({
    executablePath: exe || require('electron'),
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-backgrounding-occluded-windows', ...(exe ? [] : [appDir])],
    env: { ...process.env, SUKU_E2E: '1', SUKU_DATA_DIR: dataDir, SUKU_NO_OCR: '1' },
    timeout: 60000,
  });
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 });
    const call = (method, ...args) => page.evaluate(([m, a]) => window.suku.call(m, ...a), [method, args]);
    const modal = () => page.getByRole('dialog').last();
    const shot = (name) => process.env.SUKU_DECISION_NO_SHOTS ? Promise.resolve() : page.screenshot({ path: path.join(shots, name) });
    const root = await call('addRoot', dir, 'readonly', 'text');
    await page.waitForFunction(async (id) => (await window.suku.call('query', { rootId: id })).length === 2, root.id, { timeout: 20000 });
    const files = await call('query', { rootId: root.id });
    const quote = files.find((f) => f.name === '供方报价.txt');
    const contract = files.find((f) => f.name === '合同草稿.txt');
    for (const f of files) await call('saveContentResult', f.id, { text: texts[f.name], status: 'ok', method: 'text' });
    const project = await call('createProject', '采购决策评分');
    await call('updateProject', project.id, { boardSkin: 'clue' });
    const quoteRef = { fileId: quote.id, itemId: 'quote', snippet: texts[quote.name], line: 1 };
    await call('saveBoard', project.id, {
      viewport: { x: 205, y: 170, zoom: 1 },
      items: [
        { id: 'option-a', type: 'note', text: '选择候选供方', x: 290, y: 10, w: 240, h: 136, meta: { role: 'option' } },
        { id: 'quote', type: 'file', fileId: quote.id, x: 10, y: 260, w: 220, h: 152, meta: { clueExtract: {
          fileId: quote.id, fingerprint: `${quote.mtime}:${quote.size}:${quote.hashPartial ?? ''}`, docType: '报价单', role: 'evidence',
          confidence: .9, summary: texts[quote.name], date: '2026-12-10', dateQuote: quoteRef,
          clues: [{ ...quoteRef, kind: '价格', entities: [] }], parties: [], measurements: [],
        } } },
        { id: 'contract', type: 'file', fileId: contract.id, x: 390, y: 260, w: 220, h: 152 },
        { id: 'premise', type: 'note', text: '旧报价有效期', x: 665, y: 10, w: 212, h: 125, meta: { role: 'premise', premise: { expiresAt: '2000-01-01' } } },
      ],
      edges: [{ id: 'shipping', from: 'quote', to: 'contract', kind: 'relation', label: '运费口径冲突', meta: { status: 'suggested', suggested: true,
        relationType: '矛盾冲突', impact: '先统一含运费的成本口径，再确认价格优势。',
        quotes: [{ fileId: quote.id, itemId: 'quote', snippet: texts[quote.name], line: 1 }, { fileId: contract.id, itemId: 'contract', snippet: texts[contract.name], line: 1 }] } }],
    });
    await page.reload();
    await page.getByTestId('nav-project').filter({ hasText: '采购决策评分' }).click();
    await page.getByTestId('clue-score-open').click();
    await modal().getByTestId('decision-start').click();
    await modal().getByLabel('决策问题', { exact: true }).fill('是否更换供货方案？');
    await modal().getByLabel('拍板人', { exact: true }).fill('采购负责人');
    await modal().getByRole('button', { name: '保存决策信息' }).click();
    await modal().getByRole('button', { name: '添加标准' }).click();
    await modal().getByLabel('标准名称').fill('成本');
    await modal().getByLabel('相对权重').fill('60');
    await modal().getByRole('button', { name: '保存评分标准' }).click();
    await page.waitForFunction(async (id) => (await window.suku.call('decisionGet', id))?.criteria.length === 1, project.id);
    const initial = await call('decisionGet', project.id);
    assert.ok(initial.baselineItemId);
    check('决策评分：自动添加维持现状并保存问题、权重', initial.question === '是否更换供货方案？' &&
      initial.criteria[0].weight === 60 && (await call('getBoard', project.id)).items.some((i) => i.id === initial.baselineItemId));
    await modal().getByRole('button', { name: '盲投与评分' }).click();
    const cell = (id) => modal().getByTestId(`decision-cell-${id}-${initial.criteria[0].id}`);
    check('决策评分：未盲投时评分不可编辑', await cell('option-a').isDisabled());
    await modal().getByLabel('先记录你的直觉选择').selectOption(initial.baselineItemId);
    await modal().getByRole('button', { name: '锁定盲投' }).click();
    await modal().getByTestId('decision-locked-vote').waitFor();
    await cell(initial.baselineItemId).click();
    await modal().getByTestId('decision-score-input').fill('5');
    await modal().getByRole('button', { name: '保存评分' }).click();
    await cell('option-a').click();
    await modal().getByTestId('decision-score-input').fill('8');
    await modal().getByLabel('选择证物卡').selectOption('quote');
    await modal().getByRole('button', { name: '关联为证物' }).click();
    await modal().getByText(texts[quote.name], { exact: true }).waitFor();
    await shot('02-评分出处.png');
    await modal().getByRole('button', { name: '保存评分' }).click();
    await modal().getByText('有证物', { exact: true }).waitFor();
    const scored = await call('decisionGet', project.id);
    check('决策评分：有证物和凭感觉分开，评分依据保留原文',
      scored.scores['option-a'][initial.criteria[0].id].evidenceEdgeIds.length === 1 &&
      scored.scores[initial.baselineItemId][initial.criteria[0].id].gut === true &&
      (await modal().getByTestId('decision-total-option-a').textContent()) === '8.00');
    await shot('01-决策评分.png');
    await page.keyboard.press('Escape');
    await page.getByTestId('clue-reasoning').getByRole('button', { name: /推理板/ }).click();
    const reasoning = page.getByTestId('clue-reasoning');
    check('推理板：显示盲投分歧、待核对冲突和过期前提',
      await reasoning.getByText('直觉与评分不一致', { exact: true }).isVisible() &&
      await reasoning.getByText('未处理冲突', { exact: true }).isVisible() &&
      await reasoning.getByText('前提已过期', { exact: true }).isVisible());
    await shot('03-推理板.png');
    await reasoning.getByRole('button', { name: /直觉与评分不一致/ }).click();
    check('推理板：点击诊断高亮对应选项', await page.locator('[data-item="option-a"].sel').count() === 1);

    const openConflict = async () => {
      await page.getByTestId('clue-ai-options').click();
      await modal().getByRole('button', { name: /运费口径冲突/ }).click();
    };
    await openConflict();
    check('冲突审查：双栏原文高亮，显示需核实的 AI 分析',
      await modal().locator('mark').count() === 2 && await modal().getByText('AI 建议 · 需核实').isVisible());
    await shot('04-冲突核对.png');
    await modal().getByRole('button', { name: '转成待查任务' }).click();
    await modal().getByLabel('待查事项').fill('统一核算运费');
    await modal().getByRole('button', { name: '保存待查提醒' }).click();
    const reminder = (visible) => page.waitForFunction(async (expected) => (await window.suku.call('reminders'))
      .some((r) => r.title === '统一核算运费') === expected, visible);
    const status = (value) => page.waitForFunction(async ({ id, value }) => (await window.suku.call('getBoard', id))
      .edges.find((edge) => edge.id === 'shipping')?.meta?.status === value, { id: project.id, value });
    await reminder(true);
    await page.getByTestId('board-undo').click();
    await reminder(false);
    await page.getByTestId('board-redo').click();
    await reminder(true);
    await openConflict();
    await modal().getByRole('button', { name: '确认冲突' }).click();
    await status('confirmed');
    await reminder(false);
    await page.getByTestId('board-undo').click();
    await status('todo');
    await openConflict();
    await modal().getByRole('button', { name: '驳回', exact: true }).click();
    const requiresReason = await modal().getByRole('button', { name: '驳回', exact: true }).isDisabled();
    await modal().getByLabel('驳回原因').fill('核对后确认两份资料对应不同批次。');
    await modal().getByRole('button', { name: '驳回', exact: true }).click();
    await status('rejected');
    await page.getByTestId('board-undo').click();
    await status('todo');
    await reminder(true);
    check('冲突审查：确认、待查、驳回可撤销，提醒随状态变化且驳回必须有原因', requiresReason);
    await page.reload();
    await page.getByTestId('nav-project').filter({ hasText: '采购决策评分' }).click();
    const restored = await call('decisionGet', project.id);
    check('决策评分：刷新后盲投和评分保持，冲突操作未改变评分', JSON.stringify(restored) === JSON.stringify(scored));
    const phase = await app.evaluate(({ app }) => app.getVersion());
    if (Number(phase.split('.')[2]) < 3) return;

    await page.getByTestId('clue-timeline-toggle').click();
    const timeline = page.getByTestId('clue-wall-timeline');
    check('决策时间线：按资料日期上墙并可收起', await timeline.getByText('2026-12-10').isVisible());
    await page.getByTestId('clue-timeline-toggle').click();
    await timeline.waitFor({ state: 'detached' });
    const word = path.join(runDir, '决策记录.docx');
    await app.evaluate(({ dialog }, target) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: target }); }, word);
    await page.getByTestId('clue-case-open').click();
    await modal().getByLabel('选定方案').selectOption('option-a');
    await modal().getByLabel('拍板理由').fill('在复核运费后采用候选供方。');
    await modal().getByLabel('反对意见（可选）').fill('现有合同仍有履约优势。');
    await modal().getByLabel('复盘日期（可选）').fill('2026-12-29');
    await modal().getByRole('button', { name: '添加事项' }).click();
    await modal().getByLabel('事项内容').fill('跟进首次交货');
    await modal().getByLabel('负责人', { exact: true }).fill('采购专员');
    await modal().getByLabel('截止日').fill('2026-12-20');
    await modal().getByRole('button', { name: '结案并导出记录' }).click();
    await modal().getByRole('button', { name: '结案并导出记录' }).click();
    await page.getByTestId('clue-read-only').waitFor();
    await page.getByText('决策记录已导出', { exact: true }).waitFor();
    const xml = new TextDecoder().decode(unzipSync(fs.readFileSync(word))['word/document.xml']);
    check('结案：自动导出含拍板人、评分出处、理由、冲突和反对意见的 Word',
      ['采购负责人', '候选供方', '480 元', '运费口径冲突', '现有合同仍有履约优势', '跟进首次交货'].every((text) => xml.includes(text)));
    const reminders = await call('reminders');
    check('结案：执行、复盘及前提变化进入提醒中心',
      reminders.some((r) => r.title === '跟进首次交货' && r.note.includes('采购专员')) &&
      reminders.some((r) => r.title === '复盘 · 采购决策评分') && reminders.some((r) => r.title === '前提变了：旧报价有效期'));
    await modal().getByLabel('结果记录').fill('首次交货按期完成。');
    await modal().getByLabel('决策质量（0–10）').fill('7');
    await modal().getByLabel('结果评分（0–10）').fill('9');
    await modal().getByRole('button', { name: '保存复盘' }).click();
    await page.waitForFunction(async (id) => (await window.suku.call('decisionGet', id))?.retrospective?.outcome === 9, project.id);
    check('复盘：并排查看当时的分数，决策质量和实际结果分开保存', (await call('decisionGet', project.id)).retrospective.decisionQuality === 7 &&
      await modal().getByText('实际结果', { exact: false }).isVisible());
    await shot('06-结案复盘.png');
    await page.keyboard.press('Escape');
    await page.getByTestId('board-fit').click();
    const frozen = await call('getBoard', project.id);
    await page.keyboard.press('n');
    await page.keyboard.press('Delete');
    const denied = await call('saveBoard', project.id, { items: [], edges: [] }).then(() => false, () => true);
    check('结案：画布只读，界面快捷键和 IPC 均保留原案', denied && JSON.stringify((await call('getBoard', project.id)).items) === JSON.stringify(frozen.items));
    await shot('05-结案只读.png');
    await page.getByTestId('clue-case-open').click();
    await modal().getByRole('button', { name: '重新立案', exact: true }).click();
    await page.getByTestId('project-name').filter({ hasText: '采购决策评分 · 重新立案' }).waitFor();
    const projects = await call('allProjects');
    const copy = projects.find((value) => value.name.startsWith('采购决策评分 · 重新立案'));
    assert.ok(copy);
    const next = await call('decisionGet', copy.id);
    check('重新立案：复制画布到新项目、清空新案评分、保留旧案拍板与复盘', !next.verdict && Object.keys(next.scores).length === 0 &&
      (await call('getBoard', copy.id)).items.length === frozen.items.length && (await call('decisionGet', project.id)).retrospective?.outcome === 9);
  } finally { await app.close(); }
}
