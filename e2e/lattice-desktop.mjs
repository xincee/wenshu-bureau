// Run after npm run build. Only synthetic records in a temporary Electron profile.
import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, renameSync, utimesSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
const require = createRequire(import.meta.url);
const root = mkdtempSync(path.join(tmpdir(), 'wenshu-desktop-'));
const profile = path.join(root, 'data');
mkdirSync(profile);
const cases = [];
let cancelled = false;
let cancelStarted = false;
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const data = JSON.parse(Buffer.concat(chunks).toString());
  if (data.model === 'cancel-fixture') {
    cancelStarted = true;
    res.on('close', () => {
      cancelled = true;
    });
    return;
  }
  cases.push(data);
  const answer = data.model === 'lens-fixture' && cases.length < 4 ? {
    name: '交付核实法', method: '按签收记录检查交期', limit: '需要签收记录', ref: 'S1', quote: '核对报告签收记录',
  } : {
    summary: '检查计划日期',
    disagreement: '尚无延期决定',
    rows: [
      { model: 'dependency', check: '核对报告交付日期', judgment: '可按期上线', counterRef: 'S2', counterQuote: '报告延期至12月22日', ref: 'S1', quote: '上线前需要报告' },
      { model: 'alternatives', check: '核对报告交付日期。', judgment: '可能采取其他上线安排', ref: 'S2', quote: '报告延期至12月22日' },
      { model: 'premortem', check: '确认客户可接受的排期', judgment: '需提前核实风险', ref: 'S2', quote: '上线前需要报告' },
    ],
  };
  if(cases.length===5) {
    answer.rows=answer.rows.map(row=>({...row,ref:'S1',quote:'NEW_UNINDEXED_TEXT',counterRef:undefined,counterQuote:undefined}));
  }
  if (cases.length === 4) {
    answer.rows[0] = { model: 'dependency', judgment: '签收记录需要核对', ref: 'S1.1' };
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify(answer) } }] }));
});
let app;
const errors = [];
async function open() {
  app = await electron.launch({
    executablePath: require('electron'),
    args: [path.resolve('.')],
    env: { ...process.env, SUKU_E2E: '1', SUKU_NO_OCR: '1', SUKU_DATA_DIR: profile, LANG: 'zh_CN.UTF-8' },
    timeout: 45000,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.waitForFunction(() => !!window.suku);
  const call = (method, ...args) => page.evaluate(([m, a]) => window.suku.call(m, ...a), [method, args]);
  return { page, call };
}
async function checkEvidence(page) {
  await page.getByTestId('lattice-report').getByText(/S1、S2 存在相同引文/).waitFor();
  const grid = page.locator('.lg-grid');
  await grid.locator('summary').click();
  await grid.getByRole('button', { name: 'S2 前置条件 反向' }).click();
  assert.match(await grid.locator('.lg-inspect').innerText(), /报告延期至12月22日/);
  await grid.locator('summary').click();
  await page.locator('.lg-dates summary').click();
  assert.match(await page.locator('.lg-dates').innerText(), /年份未明/);
  assert.equal(await page.locator('.lg-dates small').count(), 0);
  await page.getByRole('button', { name: '时间轴来源 S1' }).click();
  const focusedDate = page.locator('.lattice details[open]').filter({ has: page.locator('.lg-metric-hit:focus') });
  assert.equal(await focusedDate.locator('.lg-metric-hit:focus').innerText(), '12月18日');
  assert.match(await focusedDate.locator('summary').innerText(), /S1/);
  await page.getByRole('button', { name: '查看反向来源 S2' }).click();
  assert.equal(await focusedDate.locator('.lg-metric-hit:focus').innerText(),'报告延期至12月22日');
  assert.match(await focusedDate.locator('summary').innerText(),/S2/);
}
async function enter(page) {
  await page.getByTestId('nav-project').filter({ hasText: '模拟项目格栅' }).click();
  await page.getByTestId('lattice-open').waitFor();
}
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { page, call } = await open();
  await page.getByTestId('nav-workbench').click();
  const ops=page.getByTestId('wb-group-ops');
  await ops.getByTestId('wb-card-attendance').click();
  const hr=page.locator('.att-modal');
  await hr.getByLabel('考勤月份').fill('2025-02');
  await hr.getByRole('button',{name:'导入考勤表'}).click();
  const staffFile=path.join(root,'考勤.csv');
  writeFileSync(staffFile,'工号,日期,上班,下班,状态\nWB-009,2025-02-03,09:00,18:00,\nWB-009,2025-02-04,,,无薪缺勤');
  await app.evaluate(({dialog},file)=>{
    const original=dialog.showOpenDialog;
    dialog.showOpenDialog=async()=>{dialog.showOpenDialog=original;return {canceled:false,filePaths:[file]};};
  },staffFile);
  await hr.getByRole('button',{name:'选择本机表格'}).click();
  await hr.getByRole('button',{name:'将 1 条加入草稿'}).waitFor();
  await hr.getByRole('button',{name:'导入 1 条并保留 1 条缺勤待核实'}).click();
  assert.equal(await hr.getByLabel('2025-02-04 考勤状态').inputValue(),'缺勤待核实');
  assert.equal(await hr.getByLabel('2025-02-03 上班').inputValue(),'09:00');
  await hr.getByRole('button',{name:'财务薪资',exact:true}).click();
  await hr.getByLabel('月工资（元）').fill('4200');
  await hr.getByRole('button',{name:'保存本月'}).click();
  await hr.getByText('本月考勤已保存到本机').waitFor();
  await page.keyboard.press('Escape');
  await ops.getByTestId('wb-card-payroll').click();
  await hr.getByLabel('考勤月份').fill('2025-02');
  await hr.getByTestId('payroll').getByText('预计实发 4200.00 元',{exact:true}).waitFor();
  const payPanel=hr.getByTestId('payroll');
  await payPanel.getByRole('button',{name:'新增阶梯方案'}).click();
  await payPanel.getByLabel('第 1 档累计上限（元）').fill('10000');
  await payPanel.getByLabel('第 1 档比例（%）').fill('2');
  await payPanel.getByLabel('第 2 档比例（%）').fill('5');
  await payPanel.getByRole('button',{name:'添加提成'}).click();
  await payPanel.getByLabel('原单号').fill('WB-ORDER-01');
  await payPanel.getByLabel('计提金额（元）').fill('12000');
  await payPanel.getByLabel('提成方式').selectOption('方案1');
  await payPanel.getByText('预计实发 4500.00 元',{exact:true}).waitFor();
  await payPanel.getByLabel('当月累计退款（元）').fill('3000');
  assert.match(await payPanel.innerText(),/冲回 120.00 元 · 剩余提成 180.00 元/);
  await hr.getByRole('button',{name:'保存本月'}).click();
  await hr.getByText('本月考勤已保存到本机').waitFor();
  await page.keyboard.press('Escape');
  await ops.getByTestId('wb-card-payroll').click();
  await hr.getByLabel('考勤月份').fill('2025-02');
  await payPanel.getByText('预计实发 4380.00 元',{exact:true}).waitFor();
  assert.match(await hr.getByTestId('payroll-summary').innerText(),/提成 180.00 元（已冲回 120.00 元）/);
  const reviewTable=hr.getByTestId('payroll-summary');
  await reviewTable.getByRole('button',{name:/只看待复核/}).click();
  const verifyDays=reviewTable.getByRole('button',{name:'核实 WB-009 的考勤'});
  const beforeDays=Number((await verifyDays.innerText()).match(/(\d+) 天/)[1]);
  await verifyDays.click();
  assert(await hr.getByLabel(/只看待核实/).isChecked());
  const feb4=hr.getByLabel('2025-02-04 考勤状态');
  await feb4.selectOption('请假');
  await hr.getByText('假别未定',{exact:true}).waitFor();
  await feb4.selectOption('带薪假');
  await hr.getByRole('button',{name:'返回工资表'}).click();
  assert.equal(Number((await verifyDays.innerText()).match(/(\d+) 天/)[1]),beforeDays-1);
  assert.match(await reviewTable.innerText(),/预计实发 4380.00 元/);
  await hr.getByRole('button',{name:'保存本月'}).click();
  await hr.getByText('本月考勤已保存到本机').waitFor();
  console.log('PASS: payroll review to pending attendance and back, no paid leave deduction');
  console.log('PASS: progressive commission and same-month refund across threshold');
  await page.keyboard.press('Escape');
  assert.equal((await call('listProjects')).length,0);
  console.log('PASS: workbench attendance and payroll without a project, local file import and saved values');
  const sample = path.join(root, 'library');
  mkdirSync(sample);
  await call('addRoot', sample, 'readonly', 'off');
  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1';
  await call('aiSaveConfig', { enabled: true, baseUrl, model: 'fixture' });
  const other = await call('createProject', '偏好对照组');
  const { id } = await call('createProject', '模拟项目格栅');
  const month=await call('attendanceMonth',id,'2025-02');
  month.data.people.push({code:'PRIVATE_STAFF_21',days:{'2025-02-03':{start:'',end:'',mark:'无薪缺勤',note:'私人备注'}},
    pay:{salary:'8400',basis:'当月自然天数',custom:'',bonus:'',tax:'',other:'',personal:['100','','','','','200'],company:['','','','','','']}});
  await call('attendanceMonth',id,'2025-02',month);
  await assert.rejects(call('attendanceMonth',id,'2025-02',month),/记录已有更新/);
  const items = ['12月18日上线前需要报告', '转引：上线前需要报告。报告延期至12月22日', '合同报价 6500 元'].map((text, i) => ({
    text,
    id: 'c' + i,
    x: 250 * i,
    y: 20,
    w: 200,
    h: 160,
    type: 'note',
    z: i,
  }));
  await call('saveBoard', id, { items, edges: [] });
  const question = '上线前需要报告 转引 报告延期至 合同报价';
  const entry = await call('kbSave', { question, answer: '核对机构交付记录' });
  await call('aiSaveConfig', { baseUrl: 'https://example.invalid/v1' });
  const cloud = await call('latticePreview', id, { ids: ['c2'], question: '' });
  assert(cloud.materials[0].sensitive);
  await assert.rejects(
    call(
      'latticeRun',
      id,
      { ids: ['c2'], question: '', hash: cloud.hash, include: ['S1'], confirmed: [], grant: true },
      'reject-test',
    ),
    /单独确认/,
  );
  await call('aiSaveConfig', { baseUrl });

  await page.reload();
  await enter(page);
  const beforeEdit = await call('previewProjectShare', id);
  await call('saveProjectNote', id, '临时变更');
  await assert.rejects(call('saveProjectShare', id, {
    hash: beforeEdit.hash, include: [0], confirmed: [],
  }), /重新预览/);
  await call('saveProjectNote', id, '');
  const sharePath = path.join(root, 'share.docx');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, sharePath);
  await page.getByTestId('project-export').click();
  const share = page.getByTestId('share-selection');
  await share.waitFor();
  assert(await page.getByTestId('export-share').isChecked());
  await page.locator('.export-modes img').evaluate(img => img.decode());
  const sensitive = share.locator('article').filter({ hasText: '敏感内容' }).getByRole('checkbox');
  assert(!(await sensitive.isChecked()));
  if (process.env.EXPORT_CAPTURE) await page.locator('.project-export').screenshot({ path: process.env.EXPORT_CAPTURE });
  await page.getByTestId('export-go').click();
  assert(!(await page.getByTestId('share-final').innerText()).includes('合同'));
  await page.getByRole('button', { name: '返回调整' }).click();
  await sensitive.check();
  await page.getByTestId('export-go').click();
  assert.match(await page.getByTestId('share-final').innerText(), /合同报价.*金额/);
  await page.getByTestId('export-go').click();
  await page.getByTestId('export-go').waitFor({ state: 'hidden' });
  const shared = require('fflate').unzipSync(readFileSync(sharePath));
  const xml = Buffer.from(shared['word/document.xml']).toString();
  assert(xml.includes('[金额]') && !xml.includes('6500') && !xml.includes('模拟项目格栅'));
  assert(!Object.keys(shared).some(key => key.startsWith('word/media/')));
  console.log('PASS: masked preview, explicit selection and Word export');
  await call('saveBoard', id, { items, edges: [
    { id: 'a1', from: 'c0', to: 'c1', label: '调整交期', arrow: 'end' },
    { id: 'a2', from: 'c1', to: 'c2', label: '不得出现', arrow: 'both' },
  ] });
  const diagramPreview = await call('previewProjectShare', id);
  const diagramChoice = { hash: diagramPreview.hash, include: [0, 1, 3], confirmed: [] };
  const diagramDraft = await call('previewShareDiagram', id, diagramChoice);
  await assert.rejects(call('saveProjectShare', id, { ...diagramChoice, include: [0], diagramToken: diagramDraft.token }), /重新预览/);
  await call('discardShareDiagram', diagramDraft.token);
  await assert.rejects(call('saveProjectShare', id, { ...diagramChoice, diagramToken: diagramDraft.token }), /重新预览/);
  await page.getByTestId('project-export').click();
  await share.waitFor();
  const diagramOption = page.getByTestId('share-diagram');
  assert(!await diagramOption.isChecked());
  await diagramOption.check();
  await page.getByTestId('export-archive').check();
  await page.getByTestId('export-share').check();
  await share.waitFor();
  assert(!await diagramOption.isChecked());
  await diagramOption.check();
  await page.getByTestId('export-go').click();
  const diagramImage = page.locator('img.share-diagram');
  await diagramImage.evaluate(img => img.decode());
  await page.getByRole('button', { name: '返回调整' }).click();
  await share.locator('article').first().getByRole('checkbox').uncheck();
  await page.getByTestId('export-go').click();
  await diagramImage.evaluate(img => img.decode());
  assert(!(await page.getByTestId('share-final').innerText()).includes('调整交期'));
  await page.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(await diagramImage.count(), 0);
  await page.getByTestId('project-export').click();
  await share.waitFor();
  assert(!await diagramOption.isChecked());
  await diagramOption.check();
  await page.getByTestId('export-go').click();
  await diagramImage.evaluate(img => img.decode());
  const expectedImage = Buffer.from((await diagramImage.getAttribute('src')).split(',')[1], 'base64');
  if (process.env.DIAGRAM_CAPTURE) await diagramImage.screenshot({ path: process.env.DIAGRAM_CAPTURE });
  await page.getByTestId('export-go').click();
  await page.getByTestId('export-go').waitFor({ state: 'hidden' });
  const drawn = require('fflate').unzipSync(readFileSync(sharePath));
  const media = Object.keys(drawn).filter(key => key.startsWith('word/media/'));
  assert.equal(media.length, 1);
  assert(Buffer.from(drawn[media[0]]).equals(expectedImage));
  const body = Buffer.from(drawn['word/document.xml']).toString();
  assert(body.includes('调整交期') && !body.includes('不得出现') && !body.includes('6500'));
  const many = Array.from({ length: 13 }, (_, i) => ({ ...items[0], id: 'multi-' + i, text: '内容' + i, z: i }));
  await call('saveBoard', id, { items: many, edges: [] });
  const multi = await call('previewProjectShare', id);
  const multiChoice = { hash: multi.hash, include: multi.parts.map(p => p.id), confirmed: [] };
  const multiDiagram = await call('previewShareDiagram', id, multiChoice);
  assert.equal(multiDiagram.pages.length, 2);
  await call('saveProjectShare', id, { ...multiChoice, diagramToken: multiDiagram.token });
  const zip = require('fflate').unzipSync(readFileSync(sharePath));
  const pngs = Object.entries(zip).filter(([k]) => k.startsWith('word/media/')).map(([, v]) => Buffer.from(v).toString('base64'));
  assert.deepEqual(pngs.sort(), multiDiagram.pages.map(url => url.split(',')[1]).sort());
  await call('discardShareDiagram', multiDiagram.token);
  await call('saveBoard', id, { items, edges: [] });
  console.log('PASS: share diagram matches preview bytes, mode reset and stale selection');
  const toggle = page.getByTestId('lattice-auto');
  const layoutConfirm = page.getByRole('button', { name: '重排并开启' });
  const positions = () => page.locator('.pb-item[data-item]').evaluateAll(cards =>
    cards.map(el => [el.dataset.item, el.style.left, el.style.top]));
  const original = await positions();
  await toggle.click();
  await layoutConfirm.waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await positions(), original);
  await toggle.click();
  await layoutConfirm.click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  const arranged = await positions();
  assert.notDeepEqual(arranged, original);
  await page.getByTestId('board-undo').click();
  assert.deepEqual(await positions(), original);
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  await page.getByTestId('board-redo').click();
  assert.deepEqual(await positions(), arranged);
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  await page.getByTestId('board-undo').click();
  await page.getByTestId('nav-project').filter({ hasText: '偏好对照组' }).click();
  await page.getByTestId('empty-tools').click();
  await toggle.click();
  await layoutConfirm.click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  await enter(page);
  await page.waitForFunction(() => document.querySelector('[data-testid="lattice-auto"]')?.getAttribute('aria-pressed') === 'false');
  await page.getByTestId('lattice-open').click();
  const templatePicker=page.getByTestId('document-template');
  await templatePicker.locator('summary').click();
  await templatePicker.getByRole('button',{name:'薪酬对账',exact:true}).click();
  const roles=templatePicker.getByLabel('自定义事项');
  await roles.fill(await roles.inputValue()+'、补发金额');
  const questionPreview=templatePicker.locator('.ws-question p');
  const planned=await questionPreview.innerText();
  assert.match(planned,/^【薪酬对账】.*补发金额.*使用人员代号/);
  await templatePicker.getByLabel('模板名称').fill('工资补发测试');
  await templatePicker.getByText('保存为项目模板').click();
  await templatePicker.getByText('已保存到本地项目').waitFor();
  await templatePicker.getByRole('button',{name:'合同',exact:true}).click();
  assert.equal(await templatePicker.getByLabel('业务流程').inputValue(),'');
  await templatePicker.getByRole('button',{name:'工资补发测试',exact:true}).click();
  assert.equal(await questionPreview.innerText(),planned);
  await templatePicker.getByText('填入分析问题').click();
  assert.equal(await page.getByLabel('分析问题',{exact:true}).inputValue(),planned);
  await page.getByLabel('分析问题',{exact:true}).fill('');
  await templatePicker.locator('summary').click();
  console.log('PASS: edited payroll workflow, project template and exact question preview');
  await page.locator('.lattice article').filter({ hasText: '6500' }).getByRole('checkbox').uncheck();
  await page.locator('.lg-source').filter({ hasText: '核对机构交付记录' }).waitFor();
  await page.getByTestId('lattice-run').click();
  await page.getByTestId('lattice-report').waitFor();
  await checkEvidence(page);
  if (process.env.LATTICE_DESKTOP_CAPTURE) await page.screenshot({ path: process.env.LATTICE_DESKTOP_CAPTURE });
  assert.equal(cases.length, 1);
  assert(!JSON.stringify(cases).includes('6500'));
  assert.equal((await call('getBoard', id)).items.length, 3);
  await page.getByTestId('lattice-layout-choice').uncheck();
  assert.match(await page.getByTestId('lattice-apply').innerText(), /保留原布局/);
  await page.getByTestId('lattice-apply').click();
  for (let i = 0; i < 50 && (await call('getBoard', id)).items.length === 3; i++) await delay(100);
  const after = await call('getBoard', id);
  assert.equal(after.items.length, 4);
  assert.equal(after.edges.length, 2);
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  for (const item of items) {
    const saved = after.items.find((i) => i.id === item.id);
    assert.deepEqual([saved.x, saved.y], [item.x, item.y]);
  }
  await page.getByTestId('lattice-history').click();
  await page.getByTestId('check-list').getByRole('checkbox').first().check();
  await page.getByTestId('create-checks').click();
  await page.getByTestId('toggle-check').click();
  for (let i = 0; i < 60; i++) {
    if ((await call('getBoard', id)).items.some((it) => it.meta?.taskDone)) break;
    await delay(100);
  }
  await page.getByTestId('open-checks').click();
  await page.getByRole('button', { name: '记录核查' }).click();
  assert(await page.getByRole('radio', { name: '仍无法判断' }).isChecked());
  assert(await page.getByRole('button', { name: '保存记录' }).isDisabled());
  const origins = page.getByRole('group', { name: '说法来源' }).getByRole('radio');
  await origins.nth(1).check();
  assert.equal(await page.getByLabel('核查的说法').inputValue(), '可按期上线');
  await page.locator('.check-editor > details > summary').click();
  assert.equal(await page.locator('.check-editor blockquote[data-direction="反向"]').count(), 1);
  await page.getByLabel('核查的说法').fill('报告可按期交付');
  await page.getByRole('radio', { name: '反驳' }).check();
  const picker=page.getByTestId('basis-picker');
  await picker.locator('summary').click();
  await picker.getByRole('searchbox').fill('报告延期');
  const append=picker.getByRole('button',{name:'追加到核查依据'}).first();
  await page.getByLabel('核查依据').fill('字'.repeat(1999));
  assert(await append.isEnabled());
  await page.getByLabel('核查依据').fill('内部回单 PRIVATE_28');
  await append.click();
  const savedBasis=await page.getByLabel('核查依据').inputValue();
  assert.equal(savedBasis,'内部回单 PRIVATE_28');
  const pin=page.locator('.check-editor').getByTestId('check-pin');
  assert.match(await pin.innerText(),/报告延期至12月22日/);
  await pin.getByText('查看快照原文').click();
  assert.equal(await pin.locator('mark').innerText(),'报告延期');
  await pin.getByRole('button',{name:'移除引用'}).click();
  assert.equal(await pin.count(),0);
  await append.click();
  assert(await picker.getByRole('button',{name:'已追加'}).first().isDisabled());
  assert(await page.getByRole('radio',{name:'反驳'}).isChecked());
  await origins.nth(2).check();
  assert.equal(await page.getByLabel('核查的说法').inputValue(), '可能采取其他上线安排');
  assert.equal(await page.getByLabel('核查依据').inputValue(), '');
  assert.equal(await pin.count(),0);
  assert.equal(await page.locator('.check-editor blockquote[data-direction="反向"]').count(), 0);
  await origins.nth(1).check();
  assert.equal(await page.getByLabel('核查的说法').inputValue(), '报告可按期交付');
  assert.equal(await page.getByLabel('核查依据').inputValue(), savedBasis);
  if (process.env.RECORD_CAPTURE) await page.locator('.check-editor').screenshot({ path: process.env.RECORD_CAPTURE });
  await page.getByRole('button', { name: '保存记录' }).click();
  const record = page.getByTestId('check-record');
  assert.match(await record.innerText(), /反驳.*人工改写.*前置条件/);
  await page.getByRole('button', { name: '编辑记录' }).click();
  await page.getByLabel('核查依据').fill('未保存的修改');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('button', { name: '放弃修改', exact: true }).click();
  assert.match(await record.innerText(), /PRIVATE_28/);
  await page.getByRole('button', { name: '编辑记录' }).click();
  await page.getByRole('button', { name: '清除记录' }).click();
  await page.locator('.modal .btn-danger').filter({ hasText: '清除记录' }).click();
  assert.equal(await record.count(), 0);
  await page.keyboard.press('Escape');
  await page.getByTestId('board-undo').click();
  await page.getByTestId('open-checks').click();
  assert.match(await record.innerText(), /PRIVATE_28/);
  await page.keyboard.press('Escape');
  await page.getByTestId('board-undo').click();
  await page.getByTestId('open-checks').click();
  assert.equal(await record.count(), 0);
  await page.keyboard.press('Escape');
  await page.getByTestId('board-redo').click();
  for (let i = 0; i < 60; i++) {
    if ((await call('getBoard', id)).items.some(it => it.meta?.checkRecord)) break;
    await delay(100);
  }
  const saved = await call('getBoard', id);
  assert(saved.items.some(it => it.meta?.checkRecord?.basis === savedBasis && it.meta.checkRecord.pins?.[0]?.text==='报告延期' && it.meta.taskDone));
  const sharedPreview=JSON.stringify(await call('previewProjectShare', id));
  assert(!sharedPreview.includes('PRIVATE_28'));
  assert(!sharedPreview.includes('contextStart'));
  assert.equal(saved.items.length, 5);
  assert(saved.items.some((it) => it.meta?.taskDone));
  for (const old of after.items) {
    const current = saved.items.find((it) => it.id === old.id);
    assert.deepEqual([current.x, current.y], [old.x, old.y]);
  }
  await call('aiSaveConfig', { model: 'cancel-fixture' });
  const preview = await call('latticePreview', id, { ids: ['c0'], question: '' });
  const work = call(
    'latticeRun',
    id,
    { ids: ['c0'], question: '', hash: preview.hash, include: ['S1'], confirmed: [], grant: false },
    'cancel-test',
  );
  const denied = assert.rejects(work);
  for (let i = 0; i < 100 && !cancelStarted; i++) await delay(50);
  assert(cancelStarted, 'fixture did not receive request before cancellation');
  await call('aiCancel', 'cancel-test');
  await denied;
  for (let i = 0; i < 30 && !cancelled; i++) await delay(50);
  assert(cancelled, 'model request was not cancelled');
  await call('aiSaveConfig', { enabled: false });
  assert.deepEqual(Object.keys(saved.knowledgeWarnings), []);
  await call('kbSave', { id: entry.id, question, answer: '未经本次授权的新正文' });
  const changed = await call('getBoard', id);
  assert.match(JSON.stringify(changed.knowledgeWarnings), /版本已更新/);
  assert(!JSON.stringify(changed).includes('未经本次授权的新正文'));
  await app.close();
  app = undefined;
  const next = await open();
  assert.equal((await next.call('attendanceMonth',null,'2025-02')).data.people[0].code,'WB-009');
  const payrollAfter=await next.call('attendanceMonth',id,'2025-02');
  assert.equal(payrollAfter.data.people[0].pay.salary,'8400');
  assert.equal(payrollAfter.data.people[0].days['2025-02-03'].mark,'无薪缺勤');
  assert(!JSON.stringify(await next.call('previewProjectShare',id)).includes('PRIVATE_STAFF_21'));
  assert(!JSON.stringify(cases).includes('PRIVATE_STAFF_21'));
  console.log('PASS: attendance and payroll persist locally, excluded from project share and model calls');
  await enter(next.page);
  assert.equal(await next.page.getByTestId('lattice-auto').getAttribute('aria-pressed'), 'false');
  assert.equal(await next.page.getByTestId('toggle-check').getAttribute('aria-pressed'), 'true');
  assert.match(await next.page.getByTestId('check-card').innerText(), /来源已变化/);
  await next.page.locator('[data-edge-kind="synthesis"]').first().dispatchEvent('mousedown');
  assert.match(await next.page.getByTestId('source-usage').innerText(), /历史来源需复查/);
  await next.page.getByTestId('link-snapshot').click();
  await next.page.locator('.lg-report > details[open]').getByTestId('snapshot-caution').waitFor();
  const reviewList = next.page.getByTestId('source-impact');
  await reviewList.locator('summary').click({timeout:4000});
  assert.match(await reviewList.innerText(), /知识条目需复核/);
  assert(!(await next.page.getByTestId('lattice-report').innerText()).includes('未经本次授权的新正文'));
  await next.page.keyboard.press('Escape');
  await next.page.getByTestId('open-checks').click();
  const overview = next.page.getByTestId('check-overview');
  await overview.getByRole('button', { name: '需复查 1' }).click();
  await overview.getByText('来源资料已变化，请复查').waitFor();
  assert.match(await overview.locator('.check-state').innerText(), /任务 · 已完成[\s\S]*上次人工判断 · 反驳/);
  assert.match(await overview.getByTestId('check-record').innerText(), /PRIVATE_28/);
  const groups124=overview.getByTestId('review-sources');
  assert.match(await groups124.innerText(),/缺少同源快照 1/);
  assert(!(await groups124.innerText()).includes('PRIVATE_28'));
  assert(!(await groups124.innerText()).includes('延期'));
  await groups124.getByRole('button',{name:/缺少同源快照/}).click();
  assert.equal(await overview.locator('article').count(),1);
  const preview125=groups124.getByTestId('review-preview');
  await preview125.click();
  await next.page.getByTestId('review-scope').waitFor();
  const cards125=next.page.locator('.lattice article');
  assert.equal(await cards125.filter({hasText:'起始卡片'}).count(),1);
  assert.match(await cards125.filter({hasText:'起始卡片'}).innerText(),/报告延期至12月22日/);
  assert.equal(await cards125.filter({hasNotText:'起始卡片'}).locator('input:checked').count(),0);
  assert.equal(cases.length,1);
  await next.page.getByRole('button',{name:'返回核查总览'}).click();
  await preview125.waitFor();
  assert.match(await groups124.innerText(),/当前显示 1 项/);
  assert(await preview125.evaluate(el=>el===document.activeElement));
  await groups124.getByRole('button',{name:'全部来源'}).click();
  const compare121=overview.getByTestId('pin-comparison');
  await compare121.locator('summary').click();
  await compare121.getByText(/没有可对照的同源快照/).waitFor();
  assert(!(await compare121.innerText()).includes('未经本次授权的新正文'));
  await overview.getByRole('button',{name:'编辑记录'}).click();
  assert.equal(await next.page.getByLabel('核查依据').inputValue(),savedBasis);
  assert.equal(await next.page.getByTestId('basis-picker').count(),0);
  assert.match(await next.page.locator('.check-editor').getByTestId('check-pin').innerText(),/报告延期至12月22日/);
  await next.page.getByRole('button',{name:'取消',exact:true}).click();
  await overview.getByRole('button', { name: '追溯依据 · 2 个视角' }).click();
  assert.equal(await overview.locator('.check-finding').count(), 2);
  assert.match(await overview.locator('[data-direction="反向"]').innerText(), /报告延期至12月22日/);
  assert(!(await overview.innerText()).includes('6500'));
  assert.equal(cases.length, 1);
  await next.page.keyboard.press('Escape');
  await next.page.getByTestId('lattice-history').click();
  await next.page.getByTestId('check-list').getByText(/已完成 1 \/ 1 · 待创建 1/).waitFor();
  await next.page.getByTestId('lattice-report').waitFor();
  await checkEvidence(next.page);
  assert.equal(await next.page.locator('.lattice .lg-scroll tbody tr').count(), 3);
  assert.equal(await next.page.getByTestId('lattice-apply').count(), 0);
  assert.equal(cases.length, 1);
  await next.page.getByTestId('lattice-report').getByText('版本已更新', { exact: false }).waitFor();
  await next.page.keyboard.press('Escape');
  // Persist a second synthetic report through the production snapshot encoder and board IPC.
  const bundle=path.join(root,'compare.cjs');
  require('esbuild').buildSync({stdin:{contents:"export {addReport,addCheckTasks,checkTasks,projectChecks} from './src/core/lattice';export {computeSourceHash} from './src/core/projects'",resolveDir:process.cwd()},bundle:true,platform:'node',outfile:bundle});
  const {addReport,computeSourceHash}=require(bundle);
  const board122=await next.call('getBoard',id);
  const revised=board122.items.find(it=>it.id==='c1');
  revised.text='交付更新。报告延期至12月22日。报告延期至12月25日。签收人需确认。报告延期至12月22日。报告未延期至12月26日。报告延期至12月22日。报告延期至12月22日。';
  const original122=JSON.parse(board122.items.find(it=>it.meta?.latticeSnapshot).meta.latticeSnapshot).report;
  const report122={...original122,key:'comparison122',question:'新版交付日期',summary:'交付核查',rows:[],
    sourceHash:computeSourceHash(board122,['c1']),sources:[{id:'S4',card:'c1',layer:'选中',sensitive:false,text:revised.text}]};
  const updated122=addReport(board122,report122,()=> 'edge122');
  await next.call('saveBoard',id,{items:updated122.items,edges:updated122.edges});
  await next.page.reload();
  await enter(next.page);
  await next.page.getByTestId('open-checks').click();
  await overview.getByRole('button',{name:'需复查 1'}).click();
  await groups124.getByRole('button',{name:/可对照 1/}).click();
  assert.match(await groups124.innerText(),/当前显示 1 项/);
  assert.match(await overview.getByTestId('check-pin').innerText(),/当前来源 · S2/);
  assert(await groups124.getByRole('button',{name:'定位来源卡片'}).isVisible());
  await compare121.locator('summary').click();
  await compare121.locator('select').selectOption({index:1});
  const rows123=compare121.locator('blockquote');
  assert.match(await compare121.getByRole('status').innerText(),/共 6 处候选.*显示 5 \/ 6/);
  assert.match(await rows123.first().innerText(),/报告未延期至12月26日/);
  await compare121.getByText('查看更多候选').click();
  assert.equal(await rows123.count(),6);
  await compare121.getByLabel('按原文顺序').check();
  assert.match(await rows123.first().innerText(),/原文候选 1/);
  await compare121.getByRole('button',{name:'重复原句 4'}).click();
  assert.equal(await rows123.count(),4);
  await compare121.getByRole('button',{name:'状态或否定词 1'}).click();
  assert.equal(await rows123.count(),1);
  await compare121.getByRole('button',{name:'数字或单位 2'}).click();
  assert.equal(await rows123.count(),2);
  assert.equal(await rows123.first().locator('del').innerText(),'22');
  assert.equal(await rows123.first().locator('ins').innerText(),'25');
  await rows123.first().getByText('查看候选上下文').click();
  assert.equal(await rows123.first().locator('mark').innerText(),'报告延期至12月25日');
  assert.match(await compare121.innerText(),/签收人需确认/);
  const priorWidth=next.page.viewportSize();
  await next.page.setViewportSize({width:420,height:760});
  assert(await compare121.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert(await rows123.first().locator('.pin-pair').evaluate(el=>el.children[0].offsetTop<el.children[1].offsetTop));
  await next.page.setViewportSize(priorWidth??{width:1280,height:800});
  assert.deepEqual((await next.call('getBoard',id)).items.find(it=>it.meta?.checkRecord).meta.checkRecord,
    saved.items.find(it=>it.meta?.checkRecord).meta.checkRecord);
  await next.page.keyboard.press('Escape');
  await next.page.getByTestId('nav-project').filter({ hasText: '偏好对照组' }).click();
  await next.page.getByTestId('empty-tools').click();
  await next.page.waitForFunction(() => document.querySelector('[data-testid="lattice-auto"]')?.getAttribute('aria-pressed') === 'true');
  assert.equal(await next.page.getByTestId('open-checks').count(), 0);
  // A local fixture supplies the same method with revised evidence.
  await next.call('aiSaveConfig', { enabled: true, model: 'lens-fixture', baseUrl });
  const sampleCard = { ...items[0], text: '核对报告签收记录，初版' };
  await next.call('saveBoard', other.id, { items: [sampleCard], edges: [] });
  const selection = { ids: ['c0'], question: '' };
  const initial = await next.call('latticePreview', other.id, selection);
  const { draft } = await next.call('latticeRun', other.id, {
    ...selection, hash: initial.hash, extract: true, include: ['S1'], grant: false, confirmed: [],
  }, 'first-lens');
  await next.call('latticeReview', draft.id, true);
  await next.call('saveBoard', other.id, { items: [{ ...sampleCard, text: '核对报告签收记录，修订版' }], edges: [] });
  const ui = next.page;
  await ui.reload();
  await ui.getByTestId('nav-project').filter({ hasText: '偏好对照组' }).click();
  await ui.getByTestId('lattice-open').click();
  await ui.getByRole('button', { name: /模型库.*待复核 1/ }).click();
  await ui.getByText('交付核实法 · v1 · 暂停使用').click();
  await ui.getByRole('button', { name: '用所选资料重新提炼' }).click();
  await ui.getByRole('button', { name: '确定', exact: true }).click();
  await ui.getByRole('button', { name: '确认升级已有版本' }).click();
  await ui.getByRole('button', { name: '确定', exact: true }).click();
  await ui.getByText('交付核实法 · v2', { exact: true }).waitFor();
  await ui.getByText('历史版本 · 交付核实法 · v1').waitFor();
  const recommended = ui.getByTestId('lens-matches');
  const option = recommended.getByRole('checkbox');
  assert(await option.isChecked());
  assert.match(await recommended.innerText(), /自动选用/);
  await option.uncheck();
  const material = ui.locator('.lattice article').filter({ hasText: '修订版' }).getByRole('checkbox');
  await material.uncheck();
  assert.equal(await recommended.count(), 0);
  await material.check();
  assert(!(await option.isChecked()));
  assert.equal(cases.length, 3);
  assert(!JSON.stringify(cases[2]).includes('按签收记录检查交期'));
  // Updating sources preserves the opt-out until a new analysis session.
  await ui.getByRole('button', { name: '更新资料' }).click();
  await ui.getByTestId('lattice-run').waitFor();
  assert(!(await option.isChecked()));
  await ui.keyboard.press('Escape');
  await ui.getByTestId('lattice-open').click();
  await ui.waitForFunction(() => document.querySelector('[data-testid="lens-matches"] input')?.checked);
  const indexed = ui.getByTestId('indexed-citations');
  assert(!(await indexed.isChecked()));
  await indexed.check();
  await ui.getByTestId('lattice-run').click();
  await ui.getByTestId('lattice-report').waitFor();
  await ui.locator('.lg-scroll tbody th').filter({ hasText: '交付核实法' }).waitFor();
  const coverage = await ui.getByTestId('analysis-coverage').innerText();
  assert.match(coverage, /未返回有效判断 · 交付核实法/);
  assert.match(coverage, /暂不采纳综合判断/);
  assert.equal(cases.length, 4);
  assert(JSON.stringify(cases[3]).includes('S1.1'));
  assert.match(await ui.locator('.lg-scroll tbody tr').first().innerText(), /核对报告签收记录，修订版/);
  assert(JSON.stringify(cases[3]).includes('按签收记录检查交期'));
  assert.deepEqual(errors, []);
  // Real desktop extraction in a temporary read-only library. Status checks must not expose bodies.
  const testFolder = path.join(root,'file-readiness');
  mkdirSync(testFolder);
  const paths = ['ready.txt','blank.txt'].map(name=>path.join(testFolder,name));
  writeFileSync(paths[0],'READINESS_PRIVATE_EXCERPT');
  writeFileSync(paths[1],'   \n  ');
  await next.call('addRoot',testFolder,'readonly','text');
  const textProject = await next.call('createProject','正文状态');
  let fileIds = [];
  for (let i=0;i<100;i++) {
    fileIds = (await next.call('fileIdsByPaths',paths)).ids;
    if (fileIds.length === 2) break;
    await delay(100);
  }
  assert.equal(fileIds.length,2);
  const inserted = await next.call('addToProject',textProject.id,fileIds);
  assert.equal(inserted.added,2);
  let statusBoard;
  for (let i=0;i<100;i++) {
    statusBoard = await next.call('getBoard',textProject.id);
    if (statusBoard.textInfo[fileIds[0]].indexed && statusBoard.textInfo[fileIds[1]].label === '未提取到文字') break;
    await delay(100);
  }
  assert.equal(statusBoard.textInfo[fileIds[0]].label,'有正文索引');
  assert.equal(statusBoard.textInfo[fileIds[1]].label,'未提取到文字');
  assert(!JSON.stringify(statusBoard).includes('READINESS_PRIVATE_EXCERPT'));
  const retry = fid => next.call('retryBoardText',textProject.id,fid);
  assert.equal(await retry(fileIds[0]),false);
  assert.equal(await next.call('retryBoardText',other.id,fileIds[1]),false);
  await next.call('archiveProject',textProject.id,true);
  assert.equal(await retry(fileIds[1]),false);
  await next.call('archiveProject',textProject.id,false);
  await next.call('pauseContent',true);
  assert.equal(await retry(fileIds[1]),false);
  await next.call('pauseContent',false);
  assert.equal(await retry(fileIds[1]),true);
  for (let i=0;i<100;i++) {
    if ((await next.call('getFileText',fileIds[1])).status === 'empty') break;
    await delay(100);
  }
  assert.equal((await next.call('getFileText',fileIds[1])).status,'empty');
  assert.match((await next.call('getFileText',fileIds[0])).text,/READINESS_PRIVATE_EXCERPT/);
  const check = await next.call('latticePreview',textProject.id,{ids:inserted.itemIds,question:''});
  assert.deepEqual(check.materials.filter(m=>m.layer === '选中').map(m=>m.fileScope),['indexed','unavailable']);
  await next.page.evaluate(() => {
    window.textEvents = [];
    window.stopTextEvents = window.suku.on(event => {
      if (event.type === 'file-text-updated') window.textEvents.push(event);
    });
  });
  writeFileSync(paths[1],'RECOVERED_LOCAL_TEXT。甲预算16.25万元。乙库存35件。甲交付日2027-01-02。乙发货日2027-01-05。');
  assert.equal(await retry(fileIds[1]),true);
  for (let i=0;i<100;i++) {
    if ((await next.call('getBoard',textProject.id)).textInfo[fileIds[1]].indexed) break;
    await delay(100);
  }
  assert.equal((await next.call('getFileText',fileIds[1])).text,'RECOVERED_LOCAL_TEXT。甲预算16.25万元。乙库存35件。甲交付日2027-01-02。乙发货日2027-01-05。');
  await next.page.waitForFunction(id => window.textEvents.some(e=>e.fileId===id),fileIds[1],{timeout:5000});
  const completion = await next.page.evaluate(id => {
    window.stopTextEvents();
    return window.textEvents.find(e=>e.fileId===id);
  },fileIds[1]);
  assert.deepEqual(completion,{type:'file-text-updated',fileId:fileIds[1]});
  const single = await next.call('boardFileTextState',textProject.id,fileIds[1]);
  assert(single.info.indexed);
  assert(!JSON.stringify(single).includes('RECOVERED_LOCAL_TEXT'));
  assert.equal(await next.call('boardFileTextState',other.id,fileIds[1]),null);
  // The retry above re-extracted a formerly empty file before its scan metadata caught up.
  await next.call('rescan',statusBoard.files.find(f=>f.id===fileIds[1]).rootId);
  await ui.waitForFunction(async ([pid,fid])=>{
    const state=await window.suku.call('boardFileTextState',pid,fid);
    return state?.info?.indexed;
  },[textProject.id,fileIds[1]],{timeout:8000});
  const recovered = await next.call('latticePreview',textProject.id,{ids:inserted.itemIds,question:''});
  const latest = await next.call('getBoard',textProject.id);
  const indexedSource = recovered.materials.find(m=>m.fileVersion?.id===fileIds[0]);
  const revision = latest.textInfo[fileIds[0]].revision;
  assert(revision>0 && indexedSource.fileVersion.revision===revision);
  assert.equal((await next.call('projectReviewFocus',textProject.id,'budget')).focus,'budget');
  assert.equal((await next.call('projectReviewFocus',other.id)).focus,'balanced');
  assert.equal((await next.call('projectReviewFocus',textProject.id)).focus,'budget');
  await next.call('projectReviewFocus',textProject.id,'balanced');
  const scope86={issue:'c'.repeat(64),files:recovered.materials.filter(m=>m.fileVersion).map(m=>({...m.fileVersion,card:m.card}))};
  const decide86=(pid,scope,write)=>next.call('projectScheduleDecision',pid,scope,write);
  const before86=await decide86(textProject.id,scope86);
  const saved86=await decide86(textProject.id,scope86,{expected:before86.token,choice:{file:fileIds[0],reason:'客户确认'}});
  assert.equal(saved86.record.reason,'客户确认');
  await assert.rejects(decide86(other.id,scope86));
  await assert.rejects(decide86(textProject.id,{...scope86,files:scope86.files.map(f=>({...f,revision:f.revision+1}))}));
  await decide86(textProject.id,scope86,{expected:saved86.token,choice:null});
  const oldSource = {...indexedSource,text:'[文件卡] ready.txt\n正文摘要：READINESS 历史数据已修改',
    fileVersion:{id:fileIds[0],revision:revision-1}};
  const historical = {key:'review74',question:'核对正文',summary:'复核旧版',disagreement:'',sourceHash:'older',
    models:[{id:'x',name:'复核',version:1}],sources:[oldSource],mode:'ordinary',
    rows:[{model:'x',judgment:'历史资料需要核实',check:'核对',counter:'',evidence:'原文匹配',
      citations:[{ref:oldSource.id,quote:'READINESS'}],counterCitations:[{ref:oldSource.id,quote:'历史数据已修改'}]},
      {model:'y',judgment:'二次核查资料完整性',check:'复查',counter:'',evidence:'原文匹配',
       citations:[{ref:oldSource.id,quote:'READINESS'}],counterCitations:[{ref:oldSource.id,quote:'READINESS'}]}]};
  historical.models.push({id:'y',name:'检查',version:1});
  const reportCard = {...sampleCard,x:36,y:320,w:390,h:340,z:10,id:'review74',text:'历史报告',type:'note',fileId:null,kbId:null,
    meta:{derivedKind:'synthesis',sourceHash:'older',sourceItemIds:[oldSource.card],
      latticeSnapshot:JSON.stringify({schema:1,report:historical})}};
  await next.call('saveBoard',textProject.id,{items:[...latest.items,reportCard],edges:[]});
  const compareFile = (pid,rev,ref=oldSource.id)=>next.call('latticeFileCheck',pid,historical.key,ref,rev);
  assert.equal(await compareFile(other.id,revision),null);
  assert.equal(await compareFile(textProject.id,revision-1),null);
  assert.equal(await compareFile(textProject.id,revision,'S99'),null);
  assert.deepEqual(await compareFile(textProject.id,revision),[['索引中找到一处','索引中未找到，需核对原件'],['索引中找到一处']]);
  await ui.reload();
  await ui.getByTestId('nav-project').filter({hasText:'正文状态'}).click({timeout:6000});
  await ui.getByTestId('lattice-history').click({timeout:6000});
  const fileReview = ui.getByTestId('file-quote-review');
  assert.equal(await fileReview.locator('.lg-quote-status').count(),0);
  const consent = fileReview.getByRole('button',{name:/允许本次在本机比对/});
  await consent.press('Enter',{timeout:5000});
  const reviews = fileReview.locator('.lg-impact-row');
  await reviews.first().getByText('索引中找到一处').waitFor({timeout:5000});
  assert.equal(await reviews.count(),2);
  assert.match(await reviews.first().innerText(),/支持引文.*READINESS[\s\S]*找到一处[\s\S]*反向引文.*历史数据已修改[\s\S]*未找到/);
  assert.match(await reviews.last().innerText(),/正反均引用.*READINESS[\s\S]*找到一处/);
  assert.equal(await reviews.last().locator('.lg-impact-proof').count(),1);
  assert(await fileReview.locator('button:focus').evaluate(el=>el.textContent.includes('已在本机比对')));
  assert(!((await ui.getByTestId('source-impact').innerText()).includes('PRIVATE_EXCERPT')));
  if (process.env.FILE_CAPTURE) await ui.getByTestId('source-impact').screenshot({path:process.env.FILE_CAPTURE});
  await next.call('redoContent',fileIds[0]);
  await consent.waitFor({timeout:8000});
  assert.equal(await fileReview.locator('.lg-quote-status').count(),0);
  const updated = (await next.call('boardFileTextState',textProject.id,fileIds[0])).info.revision;
  assert(updated && updated!==revision);
  const hiddenPath = paths[0]+'.unavailable';
  renameSync(paths[0],hiddenPath);
  try {
    const missing = await next.call('latticeFileRecovery',textProject.id,historical.key,oldSource.id,updated,'update');
    assert.match(missing.message,/原件/);
    assert.equal(missing.action,undefined);
  } finally { renameSync(hiddenPath,paths[0]); }
  const oldFile = latest.files.find(f=>f.id===fileIds[0]);
  const revisedText='NEW_UNINDEXED_TEXT'.padEnd(oldFile.size,'X');
  writeFileSync(paths[0],revisedText);
  const newTime=new Date(oldFile.mtime+350);
  utimesSync(paths[0],newTime,newTime);
  assert.equal(await compareFile(textProject.id,updated),null);
  assert.equal(await compareFile(textProject.id,revision),null);
  const recoverFile=(pid,action)=>next.call('latticeFileRecovery',pid,historical.key,oldSource.id,updated,action);
  assert.equal((await recoverFile(other.id,'update')).action,undefined);
  assert.equal((await recoverFile(textProject.id,'retry')).action,'update');
  assert.equal(await compareFile(textProject.id,updated),null);
  await next.call('pauseContent',true);
  assert.match((await recoverFile(textProject.id,'update')).message,/暂停/);
  await next.call('pauseContent',false);
  await consent.press('Enter',{timeout:5000});
  const recovery = fileReview.getByTestId('file-recovery');
  const updateOne = recovery.getByRole('button',{name:'更新此文件索引'});
  await updateOne.waitFor({timeout:4000});
  assert.doesNotMatch(await recovery.innerText(),/NEW_UNINDEXED_TEXT/);
  if (process.env.RECOVERY_CAPTURE) await ui.getByTestId('source-impact').screenshot({path:process.env.RECOVERY_CAPTURE});
  await updateOne.press('Enter');
  await consent.waitFor({timeout:8000});
  await ui.waitForFunction(async ([pid,fid,prev])=>{
    const state=await window.suku.call('boardFileTextState',pid,fid);
    return state?.info?.revision && state.info.revision!==prev;
  },[textProject.id,fileIds[0],updated],{timeout:8000});
  assert.equal(await fileReview.locator('.lg-quote-status').count(),0);
  assert.equal((await next.call('boardFileTextState',textProject.id,fileIds[1])).info.revision,latest.textInfo[fileIds[1]].revision);
  assert.equal((await next.call('getFileText',fileIds[0])).text,revisedText);
  assert.equal((await next.call('getBoard',textProject.id)).files.find(f=>f.id===fileIds[0]).mtime,newTime.getTime());
  await consent.press('Enter',{timeout:5000});
  await fileReview.locator('.lg-quote-status').first().waitFor({timeout:5000});
  assert.doesNotMatch(await fileReview.innerText(),/NEW_UNINDEXED_TEXT/);
  const valueSource = recovered.materials.find(m=>m.fileVersion?.id===fileIds[1]);
  const valueRevision = valueSource.fileVersion.revision;
  const oldValue = {...valueSource,text:valueSource.text.replace('16.25万元','15万元').replace('35件','40件').replace('2027-01-02','2026-12-30').replace('2027-01-05','2026-12-31'),
    fileVersion:{id:fileIds[1],revision:valueRevision-1}};
  const valueReport = {...historical,key:'review78',sources:[oldValue],rows:[{
    model:'x',judgment:'甲预算15万元',check:'核对预算',counter:'',evidence:'原文匹配',
    citations:[{ref:oldValue.id,quote:'甲预算15万元'}]},
    {model:'y',judgment:'甲交付日2026-12-30',check:'核对排期',counter:'',evidence:'原文匹配',
      citations:[{ref:oldValue.id,quote:'甲交付日2026-12-30'}]}]};
  const valueCard = {...reportCard,meta:{...reportCard.meta,sourceItemIds:[oldValue.card],
    latticeSnapshot:JSON.stringify({schema:1,report:valueReport})}};
  await next.call('saveBoard',textProject.id,{items:[...latest.items,valueCard],edges:[]});
  const readValues=(pid,rev,ref=oldValue.id)=>next.call('latticeFileValues',pid,valueReport.key,ref,rev);
  assert.equal(await readValues(other.id,valueRevision),null);
  assert.equal(await readValues(textProject.id,valueRevision-1),null);
  assert.equal(await readValues(textProject.id,valueRevision,'S99'),null);
  const got = await readValues(textProject.id,valueRevision);
  assert.equal(got[0][0].difference,'+1.25万元');
  assert.doesNotMatch(JSON.stringify(got),/RECOVERED_LOCAL_TEXT|乙库存|35件|2027/);
  const readDates=(pid,rev,ref=oldValue.id)=>next.call('latticeFileDates',pid,valueReport.key,ref,rev);
  assert.equal(await readDates(other.id,valueRevision),null);
  assert.equal(await readDates(textProject.id,valueRevision-1),null);
  assert.equal(await readDates(textProject.id,valueRevision,'S99'),null);
  assert.deepEqual(await readDates(textProject.id,valueRevision),[[null],[{before:'2026-12-30',after:'2027-01-02',days:3}]]);
  await ui.reload();
  await ui.getByTestId('nav-project').filter({hasText:'正文状态'}).click({timeout:6000});
  await ui.getByTestId('lattice-history').click({timeout:6000});
  const allowValues=fileReview.getByRole('button',{name:/允许本次在本机读取.*可比数值/});
  const allowDates=fileReview.getByRole('button',{name:/允许本次在本机读取.*排期日期/});
  assert.equal(await allowDates.count(),0);
  assert.equal(await allowValues.count(),0);
  await consent.press('Enter',{timeout:5000});
  await allowValues.waitFor({timeout:5000});
  assert.doesNotMatch(await fileReview.innerText(),/16.25|35件|2027/);
  const dateChange=fileReview.getByTestId('date-change');
  await allowDates.press('Enter');
  await dateChange.waitFor({timeout:4000});
  assert.match(await dateChange.innerText(),/推迟 3 个自然日/);
  assert.doesNotMatch(await fileReview.innerText(),/16.25|35件|2027-01-05/);
  await allowValues.press('Enter');
  const valueChart=fileReview.getByTestId('metric-change');
  await valueChart.waitFor({timeout:5000});
  assert.match(await valueChart.innerText(),/16.25万元/);
  assert.doesNotMatch(await fileReview.innerText(),/35件|RECOVERED_LOCAL_TEXT/);
  const deadline=dateChange.getByTestId('deadline-limit');
  await deadline.getByText('设置最晚日期').click({timeout:4000});
  await deadline.locator('input').fill('2027-01-01');
  await deadline.getByText('保存日期').click();
  await deadline.getByText('计划本次超期 1 个自然日').waitFor({timeout:4000});
  const budget80 = valueChart.getByTestId('budget-limit');
  await budget80.getByRole('button',{name:'设置预算上限'}).click({timeout:4000});
  await budget80.getByRole('textbox').fill('16');
  await budget80.getByRole('button',{name:'保存上限'}).click();
  await budget80.getByText('本次超出上限 0.25万元').waitFor({timeout:4000});
  if (process.env.FILE_CAPTURE) await ui.getByTestId('source-impact').screenshot({path:process.env.FILE_CAPTURE});
  await fileReview.getByRole('button',{name:/撤销本次数值授权/}).press('Enter');
  assert.doesNotMatch(await fileReview.innerText(),/16.25|超出上限|预算上限/);
  assert.equal(await dateChange.count(),1);
  assert.equal(await fileReview.locator('.lg-quote-status').count(),1);
  await allowValues.press('Enter');
  await valueChart.waitFor({timeout:5000});
  await fileReview.getByRole('button',{name:/撤销本次日期授权/}).press('Enter');
  assert.doesNotMatch(await fileReview.innerText(),/2027/);
  assert.equal(await valueChart.count(),1);
  await allowDates.press('Enter');
  await dateChange.waitFor({timeout:4000});
  await deadline.getByText("修改最晚日期").click({timeout:4000});
  await deadline.getByText("移除日期").click();
  await deadline.getByText("设置最晚日期").waitFor({timeout:4000});
  await next.call('redoContent',fileIds[1]);
  await consent.waitFor({timeout:8000});
  assert.equal(await valueChart.count(),0);
  assert.equal(await dateChange.count(),0);
  assert.equal(await readDates(textProject.id,valueRevision),null);
  assert.equal(await readValues(textProject.id,valueRevision),null);
  assert.deepEqual(recovered.materials.filter(m=>m.layer === '选中').map(m=>m.fileScope),['indexed','indexed']);
  // Remove a file card after recording a citation. Two remaining cards point at that same file.
  await ui.keyboard.press('Escape');
  const core126=require(bundle);
  const seed126={items:latest.items,edges:[]};
  const withReport126=addReport(seed126,historical,()=> 'source126');
  const owner126=withReport126.items.at(-1).id;
  const task126=core126.checkTasks(withReport126,owner126,historical)[0];
  const board126=core126.addCheckTasks(withReport126,owner126,[task126.id],()=> 'task126');
  const origin126=core126.projectChecks(board126.items,new Map())[0].trace.origins[0];
  const offset126=oldSource.text.indexOf('READINESS');
  const record126={origin:origin126,outcome:'仍无法判断',claim:historical.rows[0].judgment,basis:'',recordedAt:1,
    pins:[{ref:oldSource.id,start:offset126,text:'READINESS',contextStart:offset126,context:'READINESS 历史数据已修改'}]};
  board126.items.at(-1).meta.checkRecord=record126;
  const original126=latest.items.find(it=>it.id===oldSource.card);
  const copies126=[1,2].map(n=>({...original126,id:'same126_'+n,x:n*300,y:100,text:'候选批注'+n}));
  const frame127={...sampleCard,id:'frame127',type:'frame',text:'采购复核',x:290,y:90,w:copies126[0].w+20,h:copies126[0].h+20};
  await next.call('saveBoard',textProject.id,{items:[...board126.items.filter(it=>it.id!==oldSource.card),...copies126,frame127],
    edges:[{id:'edge127',from:copies126[0].id,to:owner126,label:'',arrow:'end',color:''}]});
  await ui.reload();
  await ui.getByTestId('nav-project').filter({hasText:'正文状态'}).click();
  await ui.getByTestId('open-checks').click();
  await ui.getByRole('button',{name:'需复查 1'}).click();
  await ui.getByRole('button',{name:/缺少同源快照 1/}).click();
  const picker126=ui.getByLabel('选择同源文件卡');
  assert.equal(await picker126.inputValue(),'');
  assert.equal(await picker126.locator('option').count(),3);
  assert.match(await picker126.locator('option').nth(1).innerText(),/采购复核 · 关联 1 张卡片/);
  assert.equal(await ui.getByTestId('review-preview').count(),0);
  for(const copy of copies126){
    await picker126.selectOption(copy.id);
    await ui.getByTestId('review-preview').click();
    await ui.getByTestId('review-scope').waitFor();
    const primary126=ui.locator('.lattice article').filter({hasText:'起始卡片'});
    assert.equal(await primary126.count(),1);
    const consent126=primary126.getByRole('checkbox').first();
    assert(!(await consent126.isChecked()));
    await consent126.check();
    await ui.getByRole('button',{name:'返回核查总览'}).click();
    assert.equal(await picker126.inputValue(),copy.id);
  }
  const locate127=ui.getByRole('button',{name:'定位来源卡片'});
  await locate127.click();
  const back127=ui.getByRole('button',{name:/返回来源复查/});
  await back127.click();
  assert.equal(await picker126.inputValue(),copies126[1].id);
  assert(await locate127.evaluate(el=>el===document.activeElement));
  await locate127.click();
  await back127.waitFor();
  await ui.keyboard.press('Delete');
  await back127.click();
  await ui.getByText(/所选卡片已移除或改绑/).waitFor();
  assert.equal(await picker126.inputValue(),'');
  assert.equal(await ui.getByTestId('review-preview').count(),0);
  assert(await picker126.evaluate(el=>el===document.activeElement));
  await picker126.selectOption(copies126[0].id);
  await ui.getByTestId('review-preview').waitFor();
  assert.deepEqual((await next.call('getBoard',textProject.id)).items.find(it=>it.id===task126.id).meta.checkRecord,record126);
  assert.equal(cases.length,4);
  await ui.getByTestId('review-preview').click();
  await ui.locator('.lattice article').filter({hasText:'起始卡片'}).getByRole('checkbox').first().check();
  await ui.getByTestId('lattice-run').click();
  await ui.getByTestId('lattice-apply').click();
  const notice128=ui.getByTestId('review-result');
  await notice128.filter({hasText:'本次分析已保存'}).waitFor();
  assert.equal(await picker126.inputValue(),copies126[0].id);
  assert(await notice128.evaluate(el=>el===document.activeElement));
  const compare128=ui.getByTestId('pin-comparison');
  await compare128.locator('summary').click();
  const select128=compare128.locator('select');
  assert.equal(await select128.inputValue(),'');
  assert.match(await select128.locator('option').nth(1).innerText(),/本次分析.*敏感资料/);
  await select128.selectOption({index:1});
  assert.match(JSON.stringify(cases[4]),/NEW_UNINDEXED_TEXT/);
  assert.doesNotMatch(JSON.stringify(cases[4]),/READINESS 历史数据已修改/);
  assert.match(await compare128.innerText(),/快照内未找到对应原句/);
  assert.equal(await compare128.locator('blockquote').count(),0);
  const search129=compare128.getByTestId('snapshot-search');
  const box129=search129.getByRole('searchbox');
  await box129.fill('READINESS');
  assert.match(await search129.getByRole('status').innerText(),/未找到/);
  await box129.fill('NEW TEXT');
  assert.match(await search129.getByRole('status').innerText(),/找到 1 句/);
  await search129.locator('details summary').click();
  assert.deepEqual(await search129.locator('mark').allTextContents(),['NEW','TEXT']);
  assert.match(await search129.locator('.pin-source').innerText(),/NEW_UNINDEXED_TEXT/);
  await select128.selectOption({index:0});
  assert.equal(await search129.count(),0);
  await select128.selectOption({index:1});
  assert.equal(await box129.inputValue(),'');
  assert.deepEqual((await next.call('getBoard',textProject.id)).items.find(it=>it.id===task126.id).meta.checkRecord,record126);
  await ui.keyboard.press('Escape');
  await ui.getByTestId('board-undo').click();
  await ui.getByTestId('open-checks').click();
  await ui.getByRole('button',{name:'需复查 1'}).click();
  await ui.getByRole('button',{name:/缺少同源快照 1/}).click();
  assert.match(await notice128.innerText(),/撤销或移除/);
  assert.equal(cases.length,5);
  assert.deepEqual(errors,[]);
  console.log(process.platform, process.arch, 'PASS: duplicate excerpts, counterevidence, Electron IPC, excluded material, save, restart and offline history');
} finally {
  await app?.close();
  server.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
