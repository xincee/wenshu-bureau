import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setThemeAttr, THEMES } from './theme.mjs';

export async function runClueWall({ electron, require, appDir, runDir, check, shotsDir }) {
  const dataDir = path.join(runDir, 'clue-data');
  const lib = path.join(runDir, 'clue-library');
  const shots = process.env.SUKU_CLUE_SHOTS || shotsDir;
  fs.mkdirSync(shots, { recursive: true });
  fs.mkdirSync(lib, { recursive: true });
  const texts = {
    '售后服务条款.txt': '整机保修二十四个月，故障工单在四小时内响应。\n工作日提供上门服务。',
    '设备验收记录.txt': '连续运行七十二小时未停机。\n所有报警已逐项复核。',
    '维护报价说明.txt': '现场工时与备件分开报价。\n常用备件可在两日内送达。',
  };
  for (const [name, text] of Object.entries(texts)) fs.writeFileSync(path.join(lib, name), text);
  const launch = () => electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-backgrounding-occluded-windows', process.env.SUKU_APP_PATH || appDir],
    env: { ...process.env, SUKU_E2E: '1', SUKU_DATA_DIR: dataDir, SUKU_NO_OCR: '1' },
    timeout: 60000,
  });
  let app = await launch();
  try {
    let page = await app.firstWindow();
    const screenshot = (options) => process.env.SUKU_E2E_NO_SHOTS ? Promise.resolve() : page.screenshot(options);
    await page.setViewportSize({ width: 1440, height: 900 });
    const call = (m, ...a) => page.evaluate(([method, args]) => window.suku.call(method, ...args), [m, a]);
    const root = await call('addRoot', lib, 'readonly', 'text');
    let files = [];
    for (let retry = 0; retry < 60 && files.length < 3; retry++) {
      files = await call('query', { rootId: root.id, allVersions: true });
      if (files.length < 3) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.equal(files.length, 3, 'the fixture folder should be indexed');
    files.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    for (const f of files) await call('saveContentResult', f.id, { status: 'ok', method: 'text', text: texts[f.name] });
    const project = await call('createProject', '设备维护交接');
    const knowledge = await call('kbSave', { question: '验收时关注哪些记录？', answer: '保留运行时长和异常告警记录。', type: '流程', sources: [{ fileId: files[0].id, snippet: texts[files[0].name].split('\n')[0] }] });
    const card = (id, type, x, y, w, h, text, extra = {}) => ({ id, type, x, y, w, h, text, ...extra });
    const items = [
      card('case', 'frame', 0, 0, 298, 86, '设备维护交接'),
      card('file1', 'file', 51, 157, 233, 134, '', { fileId: files[0].id }),
      card('file2', 'file', 445, 19, 239, 145, '', { fileId: files[1].id }),
      card('file3', 'file', 820, 133, 236, 145, '', { fileId: files[2].id }),
      card('note1', 'note', 351, 280, 222, 120, '续保之前确认\n备件到货时间。', { color: 'yellow' }),
      card('note2', 'note', 756, 335, 221, 126, '归档验收记录，\n再交给维护组。', { color: 'green' }),
      card('text', 'text', 376, 468, 202, 49, '现场验收'),
      card('kb01', 'knowledge', 83, 388, 225, 135, knowledge.question, { kbId: knowledge.id }),
    ];
    const edges = [
      { id: 's1', from: 'case', to: 'file2', label: '核对合同' },
      { id: 's2', from: 'file1', to: 'file3', kind: 'relation', label: '口径待核实', meta: { relationType: '矛盾冲突', cardId: 'note1' } },
      { id: 's3', from: 'note1', to: 'file3', kind: 'relation', label: '备件报价', meta: { suggested: true, cardId: 'note1' } },
      { id: 's4', from: 'kb01', to: 'note2', kind: 'relation', label: '资料先归档', meta: { relationType: '前置条件', cardId: 'note1' } },
      { id: 's5', from: 'file2', to: 'note2', kind: 'synthesis', label: '交接要点' },
    ];
    const viewport = { x: 73, y: 52, zoom: 1 };
    await call('saveBoard', project.id, { items, edges, viewport });
    await page.reload();
    const open = (name) => page.getByTestId('nav-project').filter({ hasText: name }).click();
    await open(project.name);
    const skin = page.getByTestId('board-skin');
    const wall = page.getByTestId('board-canvas');
    await wall.getByTestId('board-item-file').first().waitFor();
    const before = await call('getBoard', project.id);
    await skin.selectOption('clue');
    await wall.locator('.clue-quote').filter({ hasText: '连续运行' }).waitFor();
    const pins = await wall.locator('.clue-pin').count();
    check('线索墙：每张卡有图钉，五种连线各用对应线型', pins === 8 &&
      (await wall.locator('[data-thread]').evaluateAll((nodes) => nodes.map((n) => n.dataset.thread).sort())).join(',') === 'conflict,contrast,normal,pending,synthesis');
    const asset = await page.evaluate(async () => {
      const image = new Image();
      image.src = 'theme/clue/cork.webp';
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
    check('线索墙：原创新软木纹理已随应用加载', asset[0] === 1024 && asset[1] === 1024);
    const rotation = await wall.locator('[data-item="file1"]').evaluate((el) => el.style.transform);
    const legend = wall.locator('.clue-legend');
    const startsCollapsed = !(await legend.evaluate((node) => node.open));
    await legend.locator('summary').click();
    const canOpen = await legend.evaluate((node) => node.open);
    await legend.locator('summary').click();
    check('线索墙：图例默认收起，也可以展开和收回', startsCollapsed && canOpen && !(await legend.evaluate((node) => node.open)));

    const appearances = [];
    for (const [theme, label] of THEMES) {
      await setThemeAttr(page, theme);
      const layout = await wall.evaluate((el) => [...el.querySelectorAll('.pb-item, .clue-pin, .clue-legend, .clue-tools, .clue-string, .clue-evidence, .clue-case-head, .clue-quote')].map((node) => {
        const style = getComputedStyle(node);
        return [style.color, style.background, style.borderRadius, style.boxShadow, style.fontFamily, style.stroke, style.transform];
      }));
      const shellBg = await page.locator('.sidebar').evaluate((el) => getComputedStyle(el).background);
      appearances.push({ layout: JSON.stringify(layout), shellBg });
      await screenshot({ path: path.join(shots, `线索墙-${label}.png`) });
    }
    const sameWall = appearances.every((a) => a.layout === appearances[0].layout);
    const shellThemes = new Set(appearances.map((a) => a.shellBg)).size;
    const arrays = appearances.map((a) => JSON.parse(a.layout));
    const changedStyles = arrays[0].flatMap((row, i) => row.some((v, j) => arrays.slice(1).some((arr) => arr[i][j] !== v)) ? [i] : []);
    check('线索墙：三主题下墙内样式一致，外围应用切换主题', sameWall && shellThemes >= 2,
      `外围样式 ${shellThemes} 种，墙内 ${changedStyles.length} 处差异`);
    await setThemeAttr(page, 'standard');
    for (const [id, name] of [['file1', '证物卡'], ['case', '案卷卡']]) {
      const box = await wall.locator(`[data-item="${id}"]`).boundingBox();
      await screenshot({
        path: path.join(shots, `${name}.png`),
        clip: { x: Math.floor(box.x - 17), y: Math.floor(box.y - 17), width: Math.ceil(box.width + 34), height: Math.ceil(box.height + 34) },
      });
    }
    const fallback = await page.evaluate(async () => {
      const sheet = document.querySelector('link[href="clue.css"]');
      const style = document.createElement('style');
      style.textContent = (await (await fetch('clue.css')).text()).replaceAll('theme/clue/', 'theme/missing-clue/');
      sheet.disabled = true;
      sheet.after(style);
      const wall = document.querySelector('.skin-clue');
      const color = getComputedStyle(wall).backgroundColor;
      const paper = getComputedStyle(wall.querySelector('.clue-evidence')).backgroundColor;
      const pin = getComputedStyle(wall.querySelector('.clue-pin')).backgroundImage;
      style.remove();
      sheet.disabled = false;
      return color === 'rgb(239, 242, 236)' && paper === 'rgb(253, 254, 252)' && pin.includes('radial-gradient');
    });
    check('线索墙：美术文件加载失败时仍有软木底色、白纸和图钉', fallback);
    await wall.locator('[data-item="file1"] .clue-source button').click();
    const source = page.getByTestId('detail-text');
    await source.waitFor();
    check('线索墙：摘句从索引读取，点击可打开文件原文', (await source.innerText()).includes(texts[files[0].name].split('\n')[0]));
    await page.getByTestId('detail-close').click();

    const pngDoc = path.join(runDir, 'clue-export.docx');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, pngDoc);
    const { unzipSync } = require('fflate');
    const exportSnapshot = async () => {
      await page.getByTestId('project-export').click();
      await page.getByTestId('export-archive').check();
      await page.getByTestId('export-go').click();
      await page.getByTestId('export-go').waitFor({ state: 'hidden' });
      const doc = unzipSync(fs.readFileSync(pngDoc));
      const png = Object.entries(doc).find(([name]) => name.startsWith('word/media/') && name.endsWith('.png'))?.[1];
      assert.ok(png?.length, 'Word should embed the clue wall PNG');
      return Buffer.from(png);
    };
    const snapshot = await exportSnapshot();
    fs.writeFileSync(path.join(shots, '导出画布.png'), snapshot);
    const decoded = await app.evaluate(({ nativeImage }, png) => {
      const image = nativeImage.createFromBuffer(Buffer.from(png, 'base64'));
      const { width, height } = image.getSize();
      return { width, height, first: [...image.toBitmap().slice(0, 3)] };
    }, Buffer.from(snapshot).toString('base64'));
    check('线索墙：Word 内嵌导出的浅色线索墙 PNG', decoded.width > 1000 && decoded.height > 500 && decoded.first.every((n) => n > 140));

    await skin.selectOption('standard');
    await wall.locator('.clue-pin').first().waitFor({ state: 'detached' });
    const again = await call('getBoard', project.id);
    check('线索墙：标准 → 线索墙 → 标准保留卡片、连线和视口', JSON.stringify(before) === JSON.stringify(again));
    await skin.selectOption('clue');
    await wall.locator('.clue-pin').first().waitFor();
    const readSaved = async () => {
      await page.waitForFunction(() => document.querySelector('[data-testid="board-status"]')?.textContent?.includes('已保存'));
      return call('getBoard', project.id);
    };
    const mouseDrag = async ({ x, y }, dx, dy) => {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 9 });
      await page.mouse.up();
    };
    const thread = wall.locator('[data-clue-edge="s2"] .clue-string');
    const defaultCurve = await thread.getAttribute('d');
    const onCurve = await thread.evaluate((line) => {
      const spot = line.getPointAtLength(line.getTotalLength() * .36).matrixTransform(line.getScreenCTM());
      return { x: spot.x, y: spot.y };
    });
    await mouseDrag(onCurve, -12, 30);
    const grip = wall.getByTestId('clue-bend-grip');
    await grip.waitFor();
    const adjusted = await thread.getAttribute('d');
    const changed = await readSaved();
    const offset = changed.edges.find((e) => e.id === 's2')?.meta?.clueBend;
    const anchors = (d) => { const fields = d.split(' '); return JSON.stringify([fields.slice(1, 3), fields.slice(-2)]); };
    check('线索墙：鼠标拖线身可独立调整弧度，两端图钉和卡片位置保留',
      adjusted !== defaultCurve && anchors(adjusted) === anchors(defaultCurve) && offset?.x === -12 && offset?.y === 30 &&
      JSON.stringify(changed.items) === JSON.stringify(before.items));
    await page.getByTestId('board-undo').click();
    check('线索墙：撤销拖线后恢复原来的路径', await thread.getAttribute('d') === defaultCurve);
    await page.getByTestId('board-redo').click();
    check('线索墙：重做拖线后恢复手动弧度', await thread.getAttribute('d') === adjusted);
    await page.getByTestId('clue-reset-bend').click();
    const reset = await readSaved();
    check('线索墙：恢复默认弧度会清除手动偏移', await thread.getAttribute('d') === defaultCurve &&
      !reset.edges.find((e) => e.id === 's2')?.meta?.clueBend);
    const gripRect = await grip.boundingBox();
    await mouseDrag({ x: gripRect.x + gripRect.width / 2, y: gripRect.y + gripRect.height / 2 }, 8, 32);
    const manualCurve = await thread.getAttribute('d');
    const nudged = await readSaved();
    const adjustedAgain = nudged.edges.find((e) => e.id === 's2')?.meta?.clueBend;
    check('线索墙：拖圆点手柄也可调弧度', adjustedAgain?.x === 8 && adjustedAgain?.y === 32 && manualCurve !== defaultCurve);
    await screenshot({ path: path.join(shots, '线索墙-拖线排版.png') });
    const editedSnapshot = await exportSnapshot();
    check('线索墙：Word 导出的 PNG 保留拖线调整', !editedSnapshot.equals(snapshot));
    fs.writeFileSync(path.join(shots, '导出画布-手调弧度.png'), editedSnapshot);
    const pin = await wall.locator('[data-item="note1"] .clue-pin').boundingBox();
    await mouseDrag({ x: pin.x + pin.width / 2, y: pin.y + 5 }, 18, 14);
    const moved = await readSaved();
    check('线索墙：直接抓住图钉可拖动卡片', moved.items.find((i) => i.id === 'note1')?.x === 369 &&
      moved.items.find((i) => i.id === 'note1')?.y === 294);
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(project.name);
    const pinned = page.locator('.skin-clue [data-item="file1"]');
    await pinned.waitFor();
    check('线索墙：重启记住外观和同一张卡的角度', await pinned.evaluate((el) => el.style.transform) === rotation);
    const reopened = await call('getBoard', project.id);
    check('线索墙：重启保留手调弧度和拖动后的卡片位置',
      await page.locator('[data-clue-edge="s2"] .clue-string').getAttribute('d') === manualCurve &&
      reopened.items.find((i) => i.id === 'note1')?.x === 369 && reopened.items.find((i) => i.id === 'note1')?.y === 294);
    await page.setViewportSize({ width: 1100, height: 680 });
    await page.getByTestId('board-fit').click();
    const getBox = (selector) => page.locator(selector).boundingBox();
    const [toolBar, viewBar, wallBox] = await Promise.all([getBox('.clue-tools'), getBox('.clue-view-tools'), getBox('.skin-clue')]);
    check('线索墙：1100×680 窗口下编辑工具和缩放控件不重叠', toolBar.x + toolBar.width < viewBar.x &&
      viewBar.x + viewBar.width <= wallBox.x + wallBox.width);
    await screenshot({ path: path.join(shots, '线索墙-窄窗口.png') });
    await page.setViewportSize({ width: 1440, height: 900 });

    const perf = await call('createProject', '线索墙拖动测试');
    await call('updateProject', perf.id, { boardSkin: 'clue' });
    const stressItems = Array.from({ length: 200 }, (_, i) => card(`n${i}`, 'note', (i % 16) * 210, Math.floor(i / 16) * 125, 160, 79, '记录待核实', { color: 'yellow' }));
    const stressEdges = Array.from({ length: 300 }, (_, i) => ({
      id: `link${i}`, from: `n${i % 200}`, to: `n${(i + (i < 200 ? 17 : 5)) % 200}`, arrow: 'none',
    }));
    await call('saveBoard', perf.id, { items: stressItems, edges: stressEdges, viewport: { x: 32, y: 25, zoom: .32 } });
    await page.reload();
    await open(perf.name);
    const drag = page.locator('[data-item="n0"]');
    await drag.waitFor();
    assert.equal(await page.locator('[data-thread-overview] .clue-string').count(), 300);
    assert.equal(await page.locator('.clue-string').first().evaluate(el => getComputedStyle(el).filter), 'none');
    const bench = await drag.evaluate(async (node) => {
      const wall = node.closest('.skin-clue');
      const positions = () => [...wall.querySelectorAll('[data-clue-edge] .clue-string')].map((line) => line.getAttribute('d'));
      const original = positions();
      const body = node.getBoundingClientRect();
      const x = body.left + body.width * .4;
      const y = body.top + body.height * .5;
      node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x, clientY: y, button: 0 }));
      await new Promise(requestAnimationFrame);
      const times = [];
      for (let i = 1; i <= 22; i++) {
        const start = performance.now();
        window.dispatchEvent(new MouseEvent('mousemove', { clientX: x + i * 3, clientY: y + i * 2, buttons: 1 }));
        await new Promise(requestAnimationFrame);
        times.push(performance.now() - start);
      }
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: x + 66, clientY: y + 44, button: 0 }));
      times.sort((a, b) => a - b);
      return { count: original.length, changed: positions().filter((d, i) => d !== original[i]).length, p95: times[20] };
    });
    const attached = stressEdges.filter((e) => e.from === 'n0' || e.to === 'n0').length;
    check('线索墙：200 张卡、300 根线拖动只更新相邻线', bench.count === 300 && bench.changed === attached && bench.p95 < 100,
      `${bench.changed}/${bench.count} 根线变化，帧间隔 P95 ${bench.p95.toFixed(1)} ms`);
  } finally {
    await app.close().catch(() => {});
  }
}
