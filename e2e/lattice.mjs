// Browser-level integration of the real board, store and analysis service with a deterministic model.
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const dir = mkdtempSync(path.join(tmpdir(), 'wenshu-grid-'));
const require = createRequire(import.meta.url);
let browser;
try {
  const bundle = async (contents, platform, file) =>
    build({
      stdin: { contents, resolveDir: process.cwd(), loader: 'tsx' },
      outfile: path.join(dir, file),
      bundle: true,
      platform,
      define: { 'process.env.SUKU_DEFAULT_THEME': '"standard"' },
      ...(platform === 'node' ? { alias: { 'sql.js': require.resolve('sql.js') } } : {}),
    });
  await bundle(
    `export {attendanceMonth} from './src/core/attendance-store';export {projectTemplates} from './src/core/document-templates';export {lineRules} from './src/core/line-rules';export {ledgerSettings} from './src/core/ledger-settings';export {projectReviewFocus} from './src/core/review-focus';export {scheduleDecision} from './src/core/schedule-decision';export {budgetLimit,deadlineLimit} from './src/core/budget-limit';export {Store} from './src/core/store';export {fileTextInfo} from './src/core/content';export {addReport} from './src/core/lattice';export * from './src/core/projects';export * from './src/core/lattice-service'`,
    'node',
    'service.cjs',
  );
  const core = require(path.join(dir, 'service.cjs'));
  const db = await core.Store.open(null, path.resolve('node_modules/sql.js/dist/sql-wasm.wasm'));
  const id = core.createProject(db, '新品上线评审').id;
  const items = ['计划2026年12月18日上线前需检测报告。复查：上线前需检测报告。', '2026-12-22已交付，报告延期四天', '合同报价 6500 元'].map((text, i) => ({
    text,
    id: 'n' + i,
    x: i * 280,
    y: 60,
    z: i,
    type: 'note',
    w: 220,
    h: 180,
  }));
  core.saveBoard(db, id, { items, edges: [] });
  const config = { baseUrl: 'https://example.invalid', model: '测试模型', budgetChars: 12000, enabled: true };
  const selection = { ids: ['n0'], question: '' };
  const seed = core.previewLattice(db, null, id, selection, config);
  const { draft } = await core.runLattice(db, null, id, {
    ...selection, hash: seed.hash, extract: true, include: ['S1'], grant: true, confirmed: [],
  }, config, async () => JSON.stringify({
    name: '报告核验法', method: '按检测报告核实上线资格', limit: '须有签发记录',
    ref: 'S1', quote: '上线前需检测报告',
  }));
  core.reviewLens(db, draft.id, true);
  let calls = 0;
  let holdRetry = false, releaseRetry;
  let cancellations = 0, summaries = 0;
  const chat = async (messages) => {
    calls++;
    assert(!JSON.stringify(messages).includes('6500'));
    assert(!JSON.stringify(messages).includes('报告核验法'));
    assert(!JSON.stringify(messages).includes('按检测报告核实上线资格'));
    return JSON.stringify({
      summary: '报告可能影响排期，产品已上线。',
      disagreement: '未确定上线日期',
      rows: [
        { model: 'dependency', check: '核对报告交付日期', judgment: '上线可以如期进行，无法确认产品已上线。', counterRef: 'S2', counterQuote: '报告延期四天', ref: 'S1', quote: '上线前需检测报告' },
        { model: 'alternatives', check: '核对报告交付日期。', judgment: '存在调整排期的可能', ref: 'S2', quote: '报告延期四天' },
        { model: 'premortem', check: '确认客户可接受的排期', judgment: '需核实客户要求', ref: 'S3', quote: '编造内容' },
      ],
    });
  };
  await bundle(
    `import React from 'react';import {createRoot} from 'react-dom/client';import {ProjectView} from './src/renderer/Projects';import {Toasts} from './src/renderer/ui';
    createRoot(document.getElementById('root')).render(<><Toasts/><ProjectView projectId={${id}} dataVersion={0} state={{ai:{enabled:true}}} onChanged={()=>{}}/></>);`,
    'browser',
    'app.js',
  );
  for (const name of ['styles', 'v5', 'knowledge', 'clue'])
    copyFileSync('src/renderer/' + name + '.css', path.join(dir, name + '.css'));
  writeFileSync(
    path.join(dir, 'index.html'),
    '<meta charset=utf-8>' +
      ['styles', 'knowledge', 'v5', 'clue'].map((n) => '<link rel=stylesheet href="' + n + '.css">').join('') +
      '<div id=root style="height:100vh;display:flex;flex-direction:column"></div><script src="app.js"></script>',
  );
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 860 } });
  page.setDefaultTimeout(5000);
  let archived = false, closed = false;
  let fixture = [];
  let skin = 'standard';
  let previewIds;
  let fileScope, mockPair, scheduleFixture;
  const drops = [];
  let batchContent, finishedIndex = false, previewChoices;
  let offlineId, boardReads = 0;
  const statusReads = [];
  const savedViews = [];
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  await page.exposeFunction('invoke', async (method, ...args) => {
    switch (method) {
      case 'fileIdsByPaths':
        return {ids:[],missing:args[0]};
      case 'addToProject':
        drops.push(args[1]);
        if (batchContent) return core.addFilesToProject(db,id,args[1],args[2]);
        return { added: 0, skipped: 1, itemIds: [] };
      case 'getProject':
        return archived ? { ...core.getProject(db, id), status: 'archived' } : { ...core.getProject(db, id), boardSkin: skin, decisionClosedAt:closed ? 123 : undefined };
      case 'retryBoardText':
        assert.deepEqual(args,[id,83]);
        db.run("UPDATE files SET text_status=NULL WHERE id=83");
        return true;
      case 'boardFileTextState': {
        assert.equal(args[0],id);
        statusReads.push(args[1]);
        const f = db.getFile(args[1]);
        return {state:'ok',info:core.fileTextInfo(f.ext,f.textStatus,'text',!!batchContent?.get(f.id),'ok',false)};
      }
      case 'officeSheets':
        assert.deepEqual(args,[id,501]);
        return [{name:'二月提成',rows:[
          {line:1,values:['工号','工资月份','订单号','销售额','提成比例','币种']},
          {line:2,values:['A01','2025-02','SALE-1','1000','3%','CNY']},
          {line:3,values:['A02','2025-02','SALE-2','500','5%','CNY']}
        ]}];
      case 'attendanceMonth': return core.attendanceMonth(db,...args);
      case 'projectTemplates': return core.projectTemplates(db,...args);
      case 'lineRules': return core.lineRules(db,...args);
      case 'ledgerSettings': return core.ledgerSettings(db,...args);
      case 'projectReviewFocus': return core.projectReviewFocus(db,...args);
      case 'projectScheduleDecision': return core.scheduleDecision(db,args[0],args[1],()=>true,args[2]);
      case 'projectDeadlineLimit': return core.deadlineLimit(db,...args);
      case 'projectBudgetLimit': return core.budgetLimit(db,...args);
      case 'getBoard':
        boardReads++;
        const board = core.getBoard(db,id);
        const textInfo = Object.fromEntries(board.files.map(f => [f.id,
          core.fileTextInfo(f.ext,f.textStatus,'text',!!batchContent?.get(f.id),f.id===offlineId?'offline':'ok',false)]));
        if (scheduleFixture) for (const row of scheduleFixture) textInfo[row.fileVersion.id]={revision:row.fileVersion.revision};
        return { ...board,textInfo, ...(fixture ? { items: fixture } : {}), fileState: offlineId ? {[offlineId]:'offline'} : {}, evidence: {} };
      case 'boardUpdateItemMeta':
        return core.updateBoardItemMeta(db, id, args[1], args[2]);
      case 'saveBoard':
        if (fixture) return;
        return core.saveBoard(db, id, args[1]);
      case 'latticePreview':
        previewIds = args[1].ids;
        previewChoices = args[1].fileChoices;
        const preview = core.previewLattice(db, batchContent ?? null, id, fileScope ? { ...args[1], fileChoices: [] } : args[1], config);
        if (batchContent && finishedIndex && preview.materials.length===2) {
          const changedCard = core.getBoard(db,id).items.find(it=>it.fileId===83).id;
          for (const m of preview.materials) {
            m.focusAt = 1000;
            if (m.card===changedCard) m.compareAt = 1900;
          }
        }
        if (scheduleFixture) {
          preview.authorized=true;
          preview.materials=scheduleFixture;
          return preview;
        }
        if (fileScope) Object.assign(preview.materials[0], { fileScope, sensitive: true, text: '[文件卡] 示例.txt' });
        if (fileScope === 'focused') {
          preview.authorized = true;
          const m = preview.materials[0];
          preview.fileOptions = ['正式修订报价90元', '撤回通知取消该报价'].map((snippet, i) =>
            ({ card: m.card, position: 1000 + i * 900, snippet }));
          m.focusAt = args[1].fileChoices?.find(c => c.card === m.card)?.position ?? 1000;
          m.compareAt = args[1].fileChoices?.find(c => c.card === m.card)?.compareAt;
          m.text += preview.fileOptions.filter(o => [m.focusAt, m.compareAt].includes(o.position))
            .map(o => '\n【中间省略】\n' + o.snippet).join('');
          mockPair = m;
        }
        return preview;
      case 'aiCancel':
        cancellations++;
        releaseRetry?.();
        return;
      case 'latticeRun':
        if (scheduleFixture) {
          assert.deepEqual(args[1].include,['S1','S2']);
          assert(!JSON.stringify(args).includes('客户书面确认'));
          const rows=scheduleFixture.map((m,i)=>({model:'item-'+i,judgment:m.text.split('，')[1],
            evidence:'原文匹配',counter:'',check:'',citations:[{ref:m.id,quote:m.text.split('，')[1].split('。')[0]}]}));
          return {report:{mode:args[1].mode,rows,sources:scheduleFixture.map((m,i)=>i?m:{...m,position:{spans:[],incomplete:true}}),key:'dates',sourceHash:core.computeSourceHash(core.getBoard(db,id),['n0','n1']),
            summary:'交付计划待核对',disagreement:'',question:'',
            models:rows.map(r=>({id:r.model,name:'事实',version:1,method:'',limit:''}))}};
        }
        if (batchContent) {
          const input = args[1];
          assert(!JSON.stringify(input).includes('本地核对'));
          const current = core.previewLattice(db,batchContent,id,{ids:input.ids,question:''},config);
          assert.equal(input.hash,current.hash);
          assert.equal(input.mode,'ordinary');
          const source = current.materials.find(m=>m.card === core.getBoard(db,id).items.find(it=>it.fileId===83).id);
          assert.deepEqual(input.include,[source.id]);
          assert.deepEqual(input.confirmed,[source.id]);
          return {report:{mode:'ordinary',key:'batch',sourceHash:current.sourceHash,sources:[source],question:'',
            summary:'已核对本批数量',disagreement:'',models:[{id:'item-0',name:'事实',version:1,method:'',limit:''}],
            rows:[{model:'item-0',judgment:'本批资料共计 30 件。',counter:'',check:'',evidence:'原文匹配',
              citations:[{ref:source.id,quote:'本批资料共计 30 件。'}]}]}};
        }
        if (args[1].synthesis) return core.runLattice(db,null,id,args[1],config,async messages => {
          const data = JSON.parse(messages[1].content);
          assert.equal(data.findings.length,3);
          assert.match(data.findings[2].judgment,/如检测缺失/);
          if (!summaries) assert.equal(data.findings[0].against[0].quote,'报告延期四天');
          else assert.match(data.findings[0].judgment,/实际日期待核对/);
          assert(!JSON.stringify(data).includes('6500'));
          assert(!JSON.stringify(data).includes('2026年12月18日'));
          return JSON.stringify({summary:++summaries === 1 ? '产品已上线。' : '报告延期可能影响排期。',
            disagreement:'请核对实际交付时间。'});
        });
        if (args[1].retry) return core.runLattice(db,null,id,args[1],config,async messages => {
          if (holdRetry) await new Promise(resolve => { releaseRetry = resolve; });
          const data = JSON.parse(messages[1].content);
          if (args[1].retry.concern === 'conflict') {
            assert.deepEqual(data.models.map(m => m.id),['dependency']);
            assert.match(messages[0].content,/冲突双方/);
            return JSON.stringify({rows:[{model:'dependency',judgment:'检测报告是上线的前置条件，实际日期待核对',
              ref:'S1',quote:'上线前需检测报告',check:'核实检测日期'}]});
          }
          assert.deepEqual(data.models.map(m => m.id),['premortem']);
          assert(!JSON.stringify(messages).includes('6500'));
          assert(!JSON.stringify(messages).includes('存在调整排期的可能'));
          return JSON.stringify({rows:[{model:'premortem',judgment:'如检测缺失，需先核对上线条件',
            ref:'S1',quote:'上线前需检测报告',check:'请核对报告是否收到'}]});
        });
        if (fileScope === 'focused') {
          assert.equal(args[1].fileChoices[0].compareAt, 1000);
          const rows = ['正式修订报价90元', '撤回通知取消该报价'].map((quote, i) => ({
            model: 'item-' + i, judgment: quote, evidence: '原文匹配', counter: '', check: '',
            citations: [{ ref: mockPair.id, quote }],
          }));
          return { report: { mode: 'ordinary', rows, sources: [{...mockPair,fileVersion:{id:19,revision:2}},
            {id:'S9',layer:'关联',fileScope:'indexed',fileVersion:{id:19,revision:1},sensitive:true,text:'此前发布的旧版文件。应付100元，已付60元，未付30元。'}], key:'pair', sourceHash:'pair',
            question:'【财务付款】版本', summary:'核对撤回对象', disagreement:'生效日待核对',
            models: rows.map(r => ({ id:r.model, name:'事实', version:1, method:'', limit:'' })) } };
        }
        if (args[1].mode === 'ordinary') return core.runLattice(db, null, id, args[1], config, async messages => {
          assert.deepEqual(JSON.parse(messages[1].content).models, []);
          return JSON.stringify({ summary:'两份报价待核对。甲乙两处库存和预算统计口径相同，采购前需复核交付日期。' +
            '甲方报价按整批计算，乙方报价有效期尚待确认。预算和库存分别来自两份资料，具体采购量以项目负责人确认的数量为准。'.repeat(3) + '请在签字前复核。', rows:[
            { category:'数据', judgment:'甲报价120元', ref:'S1', quote:'甲报价120元', check:'核对报价有效期' },
            { category:'数据', judgment:'乙报价80元', ref:'S1', quote:'乙报价80元' },
            { category:'数据', judgment:'丙报价90元', ref:'S2', quote:'丙报价90元' },
            ...['甲库存80件','乙库存40件','甲预算15万元','乙预算20万元'].map((quote,i) =>
              ({ category:'数据', judgment:quote, ref:i % 2 ? 'S2' : 'S1', quote })),
            { category:'数据', judgment:'丁按件报价', ref:'S2', quote:'丁报价50元' },
          ] });
        });
        return core.runLattice(db, null, id, args[1], config, chat);
      case 'saveViewport':
        savedViews.push(args[1]);
        return;
      default:
        throw Error(method);
    }
  });
  await page.addInitScript(() => {
    const listeners = new Set();
    window.emitText = fileId => Promise.all([...listeners].map(listener=>listener({type:'file-text-updated',fileId})));
    window.suku = { pathForFile:f => f.name, on: cb => {listeners.add(cb); return () => listeners.delete(cb);}, call: (...args) => window.invoke(...args) };
  });
  await page.goto('file://' + path.join(dir, 'index.html'));
  const openAnalysis = page.getByTestId('lattice-open');
  await page.setViewportSize({ width: 420, height: 760 });
  await page.getByTestId('empty-note').waitFor();
  const more = page.getByTestId('empty-tools');
  for (skin of ['clue', 'standard']) {
    await page.reload();
    await more.waitFor();
    assert.equal(await page.getByTestId('board-add-files').count(), 1);
    assert.equal(await openAnalysis.count(), 0);
    assert.equal(await page.locator('.clue-legend').count(), 0);
    await more.press('Enter');
    assert(await openAnalysis.isDisabled());
    assert.equal(await page.getByTestId('board-add-files').count(), 1);
    assert(await page.getByTestId('tool-note').isVisible());
    assert(await more.evaluate(el => document.activeElement === el));
    if(skin==='standard'){
      const entry=page.getByTestId('attendance-open');
      await entry.click();
      const attendance=page.locator('.att-modal');
      await attendance.getByLabel('考勤月份').fill('2025-02');
      await attendance.getByLabel('新员工代号').fill('A01');
      await attendance.getByRole('button',{name:'添加员工'}).click();
      await attendance.getByLabel('2025-02-03 考勤状态').selectOption('无薪缺勤');
      const pay=attendance.getByTestId('payroll');
      await pay.locator('summary').click();
      await pay.getByLabel('月工资（元）').fill('8400');
      await pay.getByLabel('养老保险个人').fill('100');
      await pay.getByLabel('住房公积金个人').fill('200');
      assert.match(await pay.innerText(),/预计实发 7800.00 元/);
      for(const [kind,base,rate,n,k] of [['计件','合格数量','计件单价（元）','100','1.25'],['绩效','绩效基数（元）','兑现比例（%）','500','90'],['提成','计提金额（元）','提成比例（%）','10000','2.5']]){
        await pay.getByRole('button',{name:'添加'+kind}).click();
        await pay.getByLabel(base).fill(n);
        await pay.getByLabel(rate).fill(k);
      }
      assert.match(await pay.innerText(),/预计实发 8625.00 元/);
      assert(await attendance.locator('.modal-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await attendance.getByRole('button',{name:'全员工资表'}).click();
      assert.match(await attendance.getByTestId('payroll-summary').innerText(), /¥\s*8625\.00[\s\S]*已计入\s*1\s*\/\s*1\s*人/);
      await attendance.getByRole('button',{name:'保存本月'}).click();
      await attendance.getByText('本月考勤已保存到本机').waitFor({timeout:5000});
      await attendance.getByRole('button',{name:'关闭',exact:true}).last().click();
      await entry.click();
      await attendance.getByLabel('考勤月份').fill('2025-02');
      await pay.locator('summary').click();
      assert.match(await pay.innerText(),/预计实发 8625.00 元/);
      assert.equal(await pay.getByLabel('提成比例（%）').inputValue(),'2.5');
      await page.keyboard.press('Escape');
    }
    await more.press('Space');
    assert.equal(await openAnalysis.count(), 0);
    const received = drops.length;
    await page.getByTestId('board-canvas').evaluate(el => {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData('application/x-suku-ids', '[42]');
      el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    });
    for (let i = 0; i < 50 && drops.length === received; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(drops.length, received + 1);
    assert.deepEqual(drops.at(-1), [42]);
  }
  const toolbar = page.getByTestId('board-toolbar');
  assert(await page.locator(".project-head").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  assert(await toolbar.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  if (process.env.EMPTY_CAPTURE) await page.screenshot({ path: process.env.EMPTY_CAPTURE });
  await page.getByTestId('empty-note').press('Enter');
  await page.locator('.pb-item textarea').waitFor();
  assert.match(await openAnalysis.innerText(), /已选 1 张/);
  fixture=[{...items[0],type:'file',fileId:501,fileName:'销售清单.xlsx',filePath:'/tmp/销售清单.xlsx',text:''}];
  await page.reload();
  const payImport=page.locator('.att-modal');
  await page.getByTestId('attendance-open').click();
  await payImport.getByLabel('考勤月份').fill('2025-02');
  const loadCommission=async()=>{
    await payImport.getByRole('button',{name:'导入计件、绩效、提成'}).click();
    await payImport.getByLabel('计薪类型').selectOption('提成');
    await payImport.getByLabel('看板表格').selectOption('501');
  };
  await loadCommission();
  await payImport.getByText(/可导入 1 条 · 跳过 1 条 · 新增提成 30.00 元/).waitFor();
  await payImport.getByRole('button',{name:'确认将 1 条提成加入草稿'}).click();
  await payImport.getByTestId('payroll').locator('summary').click();
  assert.match(await payImport.innerText(),/预计实发 8655.00 元/);
  assert.match(await payImport.innerText(),/单号 SALE-1 · 二月提成 第 2 行/);
  await payImport.getByRole('button',{name:'保存本月'}).click();
  await payImport.getByText('本月考勤已保存到本机').waitFor();
  await loadCommission();
  await payImport.getByText(/此单已导入/).waitFor();
  assert(await payImport.getByRole('button',{name:'确认将 0 条提成加入草稿'}).isDisabled());
  await page.keyboard.press('Escape');
  console.log('PASS: variable pay import preview, totals and duplicate protection');
  fixture = [...items, { ...items[0], type: 'frame', id: 'frame1', text: '分组', y: 300 }];
  await page.setViewportSize({ width: 1320, height: 860 });
  await page.reload();
  await page.locator('[data-item="frame1"]').click({ position: { x: 30, y: 12 } });
  assert(await openAnalysis.isDisabled());
  assert.match(await openAnalysis.innerText(), /请选框内卡片/);
  fixture = null;
  const root = db.addRoot(dir,'readonly','拖放测试','text');
  for (const fid of [81,82,83]) {
    const name = '案例'+fid+'.txt';
    db.run('INSERT INTO files (id,root_id,path,rel_path,name,ext,kind,size,mtime,text_status) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [fid,root.id,path.join(dir,name),name,name,'txt','doc',30,1000,fid === 83 ? null : 'ok']);
  }
  batchContent = {get: fid => fid === 83 && !finishedIndex ? undefined : {text:'本批资料共计 30 件。'}};
  const dropFiles = ids => page.getByTestId('board-canvas').evaluate((el,ids) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('application/x-suku-ids',JSON.stringify(ids));
    el.dispatchEvent(new DragEvent('drop',{clientX:140,clientY:390,dataTransfer,bubbles:true,cancelable:true}));
  },ids);
  await page.reload();
  await page.locator('[data-item="n0"]').waitFor();
  const canvasTop = () => page.getByTestId('board-canvas').evaluate(el => el.getBoundingClientRect().top);
  const beforeDrop = await canvasTop();
  await dropFiles([81]);
  const batch = page.getByTestId('batch-actions');
  assert.match(await batch.innerText(),/已加入 1 个文件/);
  assert.equal(await canvasTop(),beforeDrop);
  await batch.getByRole('button',{name:'仅保留文件'}).press('Enter');
  assert.equal(await batch.count(),0);
  assert.equal(core.getBoard(db,id).items.length,4);
  for (const fid of [82,83]) {
    db.run('UPDATE files SET name=?,path=? WHERE id=?',['签收记录.txt',path.join(dir,'本地核对'+fid,'签收记录.txt'),fid]);
  }
  await dropFiles([81,82,83]);
  assert.match(await batch.innerText(),/已加入 2 个文件 · 跳过 1 个/);
  const added = core.getBoard(db,id).items.filter(it => [82,83].includes(it.fileId));
  for (const card of added) for (const item of core.getBoard(db,id).items) {
    if (card.id !== item.id) assert(card.x+card.w <= item.x || item.x+item.w <= card.x ||
      card.y+card.h <= item.y || item.y+item.h <= card.y);
  }
  const initialPositions = added.map(it => [it.id,it.x,it.y]);
  for (const [name,mode,width] of [[/普通分析/,'开始普通分析',420],[/思维格栅交叉分析/,'开始交叉分析',1320]]) {
    await page.setViewportSize({width,height:760});
    const trigger = batch.getByRole('button',{name});
    await batch.getByRole('button',{name:'定位本批'}).click();
    assert(await batch.evaluate(el => el.scrollWidth <= el.clientWidth+1 && el.scrollHeight <= el.clientHeight+1));
    if (process.env.BATCH_CAPTURE) await page.screenshot({path:process.env.BATCH_CAPTURE+width+'.png'});
    const statusButton = batch.getByRole('button',{name:/正文状态/});
    assert.match(await statusButton.innerText(),/1\/2/);
    await statusButton.press('Enter');
    const reviewText = page.locator('.pb-text-review');
    assert.match(await reviewText.innerText(),/等待提取/);
    assert(await reviewText.locator('.modal-body').evaluate(el=>el.scrollWidth <= el.clientWidth+1));
    if (process.env.BATCH_CAPTURE) await page.screenshot({path:process.env.BATCH_CAPTURE+width+'-status.png'});
    await page.keyboard.press('Escape');
    assert(await statusButton.evaluate(el => document.activeElement === el));
    await trigger.press('Enter');
    assert.match(await page.getByTestId('batch-scope').innerText(),/1 个正文不可用/);
    assert.deepEqual(previewIds,added.map(it=>it.id));
    assert.equal(await page.getByTestId('lattice-run').innerText(),mode);
    assert(await page.getByTestId('lattice-run').isDisabled());
    assert.equal(await page.locator('.lattice article input:checked').count(),0);
    assert.equal(await page.locator('.lattice article input:disabled').count(),1);
    const changedText = page.getByTestId('text-changes');
    const inputs = page.locator('.lattice article input');
    const ready = page.locator('.lattice article input:enabled').first();
    await ready.check();
    await ready.uncheck();
    await page.evaluate(()=>window.emitText(9999));
    assert.equal(await changedText.count(),0);
    finishedIndex = true;
    db.run("UPDATE files SET text_status='ok' WHERE id=83");
    await page.evaluate(()=>window.emitText(83));
    await changedText.waitFor();
    assert.match(await changedText.innerText(),/签收记录.txt · 本地核对83 · S2/);
    assert(!((await changedText.innerText()).includes(dir)));
    if (width===1320) await page.getByLabel('分析问题',{exact:true}).fill('核对签收数量');
    assert.equal(await page.locator('.lattice article input:disabled').count(),1);
    assert(await page.getByTestId('lattice-run').isDisabled());
    assert.equal(calls,0);
    await page.getByRole('button',{name:/正文状态有变化，更新资料/}).press('Enter');
    const updated = page.getByTestId('text-updated');
    await updated.waitFor();
    assert.match(await updated.innerText(),/签收记录.txt · 本地核对83/);
    assert.match(await updated.innerText(),width===420 ? /无可用正文 → 双段对照/ : /无可用正文 → 有可用正文/);
    await updated.getByRole('button',{name:width===420 ? /查看 S2/ : /查看 S3/}).waitFor();
    if (process.env.CHANGE_CAPTURE && width===420) await page.screenshot({path:process.env.CHANGE_CAPTURE});
    assert.equal(await changedText.count(),0);
    assert.equal(await page.locator('.lattice article input:disabled').count(),0);
    assert.equal(await page.locator('.lattice article').filter({hasText:'签收记录.txt'}).locator('input:checked').count(),0);
    assert.equal(await page.getByTestId('lattice-run').innerText(),mode);
    assert(await updated.evaluate(el=>el.closest('.modal-body').scrollWidth<=el.closest('.modal-body').clientWidth+1));
    await updated.getByRole('button').press('Enter');
    assert(await inputs.evaluateAll(els=>els.some(el=>el===document.activeElement)));
    const targetRow = page.locator('.lattice article:has(input:focus)');
    assert.match(await targetRow.locator('.lg-local-name').innerText(),/本地核对83/);
    assert(!(await targetRow.locator('.lg-source').innerText()).includes('本地核对'));
    assert.equal(await page.locator('.lattice article .lg-local-name').count(),2);
    assert.equal(calls,0);
    if (width===420) {
      await page.locator('.lattice article input:focus').press('Space');
      await page.getByRole('checkbox',{name:/允许向/}).check();
      await page.getByTestId('lattice-run').click();
      await page.getByTestId('lattice-report').waitFor();
      assert(!(await page.getByTestId('lattice-report').innerText()).includes('本地核对'));
    }
    finishedIndex = false;
    db.run("UPDATE files SET text_status=NULL WHERE id=83");
    await page.evaluate(()=>window.emitText(83));
    await changedText.waitFor();
    if (width===420) {
      assert.match(await changedText.innerText(),/当前报告仍使用分析时的资料/);
      await page.getByTestId('lattice-apply').click();
      await page.getByText('对照片段已变化，请更新资料').waitFor();
      assert.match(await page.getByTestId('lattice-report').innerText(),/本批资料共计 30 件/);
      await page.getByRole('button',{name:'返回选择资料'}).click();
      await updated.waitFor();
      assert.deepEqual(previewChoices,[{card:added.find(it=>it.fileId===82).id,position:1000,compareAt:undefined}]);
      assert.equal(await page.locator('.lattice article input:checked').count(),0);
    }
    statusReads.length = 0;
    await page.keyboard.press('Escape');
    assert(await trigger.evaluate(el => document.activeElement === el));
  }
  await batch.getByRole('button',{name:/正文状态/}).click();
  db.run("UPDATE files SET text_status='ok' WHERE id=83");
  finishedIndex = true;
  const statusDialog = page.locator('.pb-text-review');
  await statusDialog.getByRole('button',{name:'刷新状态'}).click();
  await statusDialog.getByText(/已刷新正文状态/).waitFor();
  assert.match(await statusDialog.innerText(),/2 \/ 2 个文件有正文索引/);
  assert.equal(await page.locator('.pb-text-status[data-indexed="false"]').count(),0);
  await statusDialog.getByRole('button',{name:'定位卡片'}).last().click();
  await batch.getByRole('button',{name:/普通分析/}).click();
  await page.getByTestId('batch-scope').waitFor();
  assert.equal(await page.locator('.lattice article input:checked').count(),0);
  assert.equal(await page.locator('.lattice article input:disabled').count(),0);
  assert(await page.getByTestId('lattice-run').isDisabled());
  await page.keyboard.press('Escape');
  await dropFiles([82]);
  await batch.waitFor({state:'detached'});
  assert.deepEqual(core.getBoard(db,id).items.filter(it => [82,83].includes(it.fileId)).map(it=>[it.id,it.x,it.y]),initialPositions);
  assert.equal(calls,0);
  await page.getByTestId('board-canvas').evaluate(el => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['demo'],'未关联.txt'));
    el.dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}));
  });
  await page.getByText(/先把所在文件夹关联进来/).waitFor();
  assert.equal(await batch.count(),0);
  // Reopen a board without an active drop. Mixed selections scope the status list to files only.
  const textState = page.getByTestId('board-text-state');
  const textFilter = statusDialog.getByRole('checkbox',{name:/只看需处理/});
  const cameraBefore = () => page.locator('.pb-world').evaluate(el => el.style.transform);
  const selectedIds = () => page.locator('.pb-item.sel').evaluateAll(nodes => nodes.map(n=>n.dataset.item).sort());
  for (const fid of [82,83]) {
    const name = '案例'+fid+'.txt';
    db.run('UPDATE files SET name=?,path=? WHERE id=?',[name,path.join(dir,name),fid]);
  }
  offlineId = 81;
  db.run("UPDATE files SET text_status='error' WHERE id=83");
  await page.setViewportSize({width:420,height:760});
  await page.reload();
  assert.match(await textState.innerText(),/整板 3 · 2 需处理/);
  await textState.press('Enter');
  await textFilter.check();
  assert.equal(await statusDialog.locator('section').count(),2);
  assert.match(await statusDialog.innerText(),/仅有缓存正文/);
  assert.match(await statusDialog.innerText(),/提取失败/);
  assert(await statusDialog.locator('.modal-body').evaluate(el => el.scrollWidth<=el.clientWidth+1));
  const failedRow = statusDialog.locator('section').filter({hasText:'案例83'});
  const retryText = statusDialog.getByRole('button',{name:'重新提取正文'});
  await statusDialog.locator('summary').first().click();
  await failedRow.locator('summary').press('Enter');
  assert.equal(await retryText.count(),1);
  assert(await statusDialog.locator('.modal-body').evaluate(el => el.scrollWidth<=el.clientWidth+1));
  if (process.env.DETAIL_CAPTURE) await page.screenshot({path:process.env.DETAIL_CAPTURE});
  if (process.env.TEXT_SCOPE_CAPTURE) await page.screenshot({path:process.env.TEXT_SCOPE_CAPTURE});
  await page.keyboard.press('Escape');
  assert(await textState.evaluate(el=>el===document.activeElement));
  await page.setViewportSize({width:1320,height:860});
  await page.getByTestId('board-fit').click();
  await page.locator('[data-item="n0"]').click();
  assert.match(await textState.innerText(),/整板 3/);
  await page.getByTestId('board-item-file').filter({hasText:'案例83'}).click({modifiers:['Shift']});
  assert.match(await textState.innerText(),/选中 1 · 1 需处理/);
  await page.getByTestId('board-item-file').filter({hasText:'案例82'}).click({modifiers:['Shift']});
  assert.match(await textState.innerText(),/选中 2 · 1 需处理/);
  const viewAtStart = await cameraBefore();
  const selectedAtStart = await selectedIds();
  assert.equal(selectedAtStart.length,3);
  await textState.press('Enter');
  assert.equal(await statusDialog.locator('section').count(),2);
  await textFilter.check();
  assert.equal(await statusDialog.locator('section').count(),1);
  await retryText.waitFor();
  await failedRow.locator('summary').press('Enter');
  await retryText.press('Enter');
  await statusDialog.getByText(/已提交本地提取/).waitFor();
  assert.match(await failedRow.innerText(),/等待提取/);
  assert(await failedRow.locator('details').evaluate(el=>el.open));
  assert(await failedRow.locator('summary').evaluate(el=>el===document.activeElement));
  assert(await textFilter.isChecked());
  assert.equal(await retryText.count(),0);
  assert.deepEqual(await selectedIds(),selectedAtStart);
  // Per-file completion while other jobs are still pending, without a full board refresh.
  const beforeUpdates = boardReads;
  await page.evaluate(()=>window.emitText(99999));
  assert.deepEqual(statusReads,[]);
  db.run("UPDATE files SET text_status='ok' WHERE id=83");
  await page.evaluate(()=>window.emitText(83));
  await statusDialog.getByText(/没有需要处理/).waitFor();
  assert.match(await statusDialog.innerText(),/案例83.txt · 有正文索引/);
  assert(await textFilter.evaluate(el=>el===document.activeElement && el.checked));
  assert.match(await textState.innerText(),/选中 2$/);
  assert.deepEqual(await selectedIds(),selectedAtStart);
  db.run("UPDATE files SET text_status='error' WHERE id=83");
  await page.evaluate(()=>window.emitText(83));
  await retryText.waitFor();
  assert.deepEqual(statusReads,[83,83]);
  assert.equal(boardReads,beforeUpdates);
  const oldSaveCount = savedViews.length;
  await statusDialog.getByRole('button',{name:'定位卡片'}).press('Enter');
  assert.match(await page.locator('[data-text-located]').innerText(),/案例83/);
  assert.notEqual(await cameraBefore(),viewAtStart);
  assert.deepEqual(await selectedIds(),selectedAtStart);
  for (let i=0;i<100 && savedViews.length===oldSaveCount;i++) await new Promise(resolve=>setTimeout(resolve,25));
  assert(savedViews.length>oldSaveCount);
  const savedCamera = savedViews.at(-1);
  // Compare both cameras using the browser's CSS precision.
  assert.equal(viewAtStart,await page.evaluate(v=>{
    const el=document.createElement('div');
    el.style.transform='translate('+v.x+'px, '+v.y+'px) scale('+v.zoom+')';
    return el.style.transform;
  },savedCamera));
  await page.getByRole('button',{name:'返回原视图'}).press('Enter');
  assert.equal(await cameraBefore(),viewAtStart);
  assert.deepEqual(await selectedIds(),selectedAtStart);
  assert(await textState.evaluate(el=>el===document.activeElement));
  await textState.click();
  await statusDialog.getByRole('button',{name:/定位卡片 · 案例82/}).press('Enter');
  await page.keyboard.press('Escape');
  assert.equal(await cameraBefore(),viewAtStart);
  assert.deepEqual(await selectedIds(),selectedAtStart);
  db.run("UPDATE files SET text_status='error' WHERE id=83");
  archived = true;
  await page.reload();
  await textState.click();
  await failedRow.locator('summary').click();
  assert.equal(await retryText.count(),0);
  await textFilter.check();
  db.run("UPDATE files SET text_status='ok' WHERE id=83");
  offlineId = undefined;
  await statusDialog.getByRole('button',{name:'刷新状态'}).click();
  await statusDialog.getByText(/没有需要处理/).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(calls,0);
  assert.deepEqual(core.getBoard(db,id).items.filter(it=>[82,83].includes(it.fileId)).map(it=>[it.id,it.x,it.y]),initialPositions);
  archived = false;
  batchContent = undefined;
  core.saveBoard(db,id,{items,edges:[]});
  for (skin of ['clue', 'standard']) {
    await page.setViewportSize({ width: 420, height: 760 });
    await page.reload();
    const bar = page.getByTestId('board-selbar');
    await page.locator('[data-item="n0"]').click();
    assert(await bar.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await page.locator('[data-item="n1"]').click({ modifiers:['Shift'] });
    await bar.getByRole('button', {name:'生成关联卡'}).waitFor();
    assert(await bar.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1));
    await bar.getByTestId('align-left').focus();
    await page.keyboard.press('Tab');
    assert(await bar.getByTestId('align-top').evaluate(el => el === document.activeElement));
  }
  await page.setViewportSize({ width:1320, height:860 });
  await page.reload();
  await page.locator('[data-item="n0"]').click();
  assert.match(await openAnalysis.innerText(), /已选 1 张/);
  await openAnalysis.press('Enter');
  await page.locator('.lg-source').first().waitFor();
  assert.deepEqual(previewIds, ['n0']);
  const scope = page.getByTestId('analysis-scope');
  assert.match(await scope.innerText(), /起始卡片 1 \/ 1 张/);
  await page.keyboard.press('Escape');
  assert(await openAnalysis.evaluate(el => el === document.activeElement));
  fileScope = 'unavailable';
  await openAnalysis.click();
  await page.getByText('未取得正文', { exact: false }).first().waitFor();
  const firstFile = page.locator('article').filter({ hasText: '示例.txt' }).getByRole('checkbox');
  assert(await firstFile.isDisabled());
  assert(!(await firstFile.isChecked()));
  assert(await page.getByTestId('lattice-run').isDisabled());
  assert.match(await scope.innerText(), /已跳过/);
  fileScope = 'excerpt';
  await page.getByRole('button', { name: '更新资料', exact: true }).click();
  await page.getByText('仅正文开头', { exact: false }).first().waitFor();
  assert(!(await firstFile.isChecked()));
  await firstFile.check();
  assert.match(await scope.innerText(), /仅分析开头/);
  assert.match(await page.locator('.lg-prompt').innerText(), /更新资料.*长文件后文/);
  fileScope = 'focused';
  await page.getByRole('button', { name: '更新资料', exact: true }).click();
  await page.getByText('正文开头和问题相关片段', { exact: false }).first().waitFor();
  assert(!(await firstFile.isChecked()));
  await firstFile.check();
  assert.match(await scope.innerText(), /已按问题选取片段，未覆盖全文/);
  const switcher = page.getByRole('combobox', { name: /选择后文片段/ });
  await switcher.selectOption('1900');
  await page.locator('.lg-source').filter({ hasText: '撤回通知取消该报价' }).waitFor();
  assert(!(await firstFile.isChecked()));
  assert.equal(await switcher.inputValue(), '1900');
  assert.equal(await page.locator('.lg-source').filter({ hasText: '正式修订报价90元' }).count(), 0);
  await page.setViewportSize({ width:420, height:760 });
  assert(await switcher.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
  const compare = page.getByRole('combobox', { name: /对照片段/ });
  assert(await compare.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
  await firstFile.check();
  await compare.selectOption('1000');
  await page.getByText(/双段对照 · 处理后正文/).first().waitFor();
  assert(!(await firstFile.isChecked()));
  const comparison = page.locator('.lg-source').filter({ hasText: '正式修订报价90元' });
  assert.match(await comparison.innerText(), /正式修订报价90元[\s\S]*撤回通知/);
  await firstFile.check();
  await compare.selectOption('');
  await comparison.waitFor({ state: 'hidden' });
  assert(!(await firstFile.isChecked()));
  assert.equal(await switcher.inputValue(), '1900');
  await compare.selectOption('1000');
  await comparison.waitFor();
  await firstFile.check();
  await page.getByRole('button', { name: /普通分析/ }).click();
  await page.getByRole('button', { name: '开始普通分析' }).click();
  const verdict = page.getByTestId('analysis-coverage');
  await verdict.getByText('待复核', { exact: true }).waitFor();
  assert.match(await verdict.innerText(), /撤回对象待核对/);
  assert.match(await verdict.innerText(),/同一文件 · 版本不同/);
  const payReview=verdict.getByTestId('office-balances');
  await payReview.getByRole('button',{name:/差额 10.00 元/}).click();
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(),'应付100元，已付60元，未付30元');
  await page.getByRole('button',{name:'返回引用处'}).click();
  assert.match(await verdict.getByTestId('office-checks').innerText(),/核对应付、已付和未结余额/);
  const roles132=verdict.getByTestId('source-roles');
  await roles132.getByRole('button',{name:'未引用 1'}).click();
  const unused132=roles132.getByRole('button',{name:'打开未引用资料 S9'});
  await unused132.click();
  assert.match(await page.locator('.lg-report > details[open] summary:focus').innerText(),/此前发布的旧版文件/);
  await page.getByRole('button',{name:'返回引用处'}).click();
  assert(await unused132.evaluate(el=>el===document.activeElement));
  const search133=roles132.getByRole('searchbox');
  await search133.fill('未收录');
  assert.match(await roles132.innerText(),/未匹配：S9/);
  await search133.fill('文件 旧版');
  const hit133=roles132.getByRole('button',{name:/S9 · 第 1 句/});
  await hit133.click();
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(),'旧版文件');
  await page.getByRole('button',{name:'返回引用处'}).click();
  assert(await hit133.evaluate(el=>el===document.activeElement));
  assert(await roles132.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await roles132.getByRole('button',{name:'仅支持 1'}).click();
  assert.equal(await unused132.count(),0);
  const other131=verdict.getByRole('button',{name:'查看片段 S9'});
  await other131.click();
  assert.match(await page.locator('.lg-report > details[open] summary:focus').innerText(),/此前发布的旧版文件/);
  await page.getByRole('button',{name:'返回引用处'}).click();
  assert(await other131.evaluate(el=>el===document.activeElement));
  const scope130=verdict.getByTestId('report-scope');
  assert.match(await scope130.innerText(),/仅覆盖部分资料 · 1 个编号/);
  const source130=scope130.getByRole('button',{name:/核对资料范围 S1/});
  await source130.click();
  assert.match(await page.locator('.lg-report > details[open] summary:focus').innerText(),/双段对照/);
  await page.getByRole('button',{name:'返回引用处'}).click();
  assert(await source130.evaluate(el=>el===document.activeElement));
  for (const [i, quote] of ['正式修订报价90元', '撤回通知取消该报价'].entries()) {
    const trace = verdict.getByRole('button', { name: i ? '查看撤回记录' : '查看报价记录' });
    await trace.click();
    assert.equal(await page.locator('.lg-metric-hit:focus').innerText(), quote);
    await page.getByRole('button', { name:'返回引用处' }).click();
    assert(await trace.evaluate(el => document.activeElement === el));
    await page.locator('.am-list button').nth(i).click();
    await page.getByRole('button', { name:'定位引文', exact:true }).click();
    assert.equal(await page.locator('.lg-metric-hit:focus').innerText(), quote);
    await page.getByRole('button', { name:'返回引用处' }).click();
  }
  await page.setViewportSize({ width:1320, height:860 });
  fileScope = undefined;
  await page.keyboard.press('Escape');
  await page.reload();
  await page.locator('[data-item="n0"]').waitFor();
  assert.match(await openAnalysis.innerText(), /整板 3 张/);
  const filterAll = page.getByTestId('edge-filter-all');
  const filterRelations = page.getByTestId('edge-filter-relation');
  const sourceLines = page.locator('[data-edge-kind="synthesis"]');
  assert.equal(await filterAll.count(), 0);
  assert.equal(await page.getByTestId('board-focus-chain').count(), 0);
  assert(await page.getByTestId('edge-mode-relation').isVisible());
  scheduleFixture=['2026-12-31','2027年1月3日'].map((date,i)=>({
    id:'S'+(i+1),layer:'选中',card:'n'+i,fileVersion:{id:i+1,revision:1},fileScope:'indexed',
    sensitive:true,text:'[文件卡] 计划'+i+'.txt\n正文摘要：项目编号：P-42，乙发货日2026-12-'+(10+i)+'。甲交付日'+date+'。甲采购预算'+(i?'162500.25元':'15万元')+'。'+(i?'':'运输预算约800元。打样预算10元。打样预算12元。')
  }));
  await page.setViewportSize({width:420,height:760});
  await page.clock.setFixedTime(new Date('2026-12-30T12:00:00'));
  await page.reload();
  await page.locator('[data-item="n0"]').waitFor();
  for (const ordinaryMode of [true,false]) {
    if (!ordinaryMode) {
      for (const m of scheduleFixture) m.fileVersion.revision++;
      scheduleFixture[0].text=scheduleFixture[0].text.replace('2026-12-31','2027-01-01');
      scheduleFixture[1].text=scheduleFixture[1].text.replace('2027年1月3日','2027-01-03');
    }
    await openAnalysis.click();
    const panel=page.getByTestId('schedule-conflicts');
    const budgets90=page.getByTestId('budget-conflicts');
    const issues=panel.locator('.lg-conflict-group').filter({hasText:'甲交付日'});
    const order=page.getByRole('navigation',{name:'建议复核顺序'});
    const focus93=order.getByLabel('本项目复核偏好');
    const boxes=page.locator('.lattice article input[type=checkbox]');
    await boxes.first().check();
    assert.equal(await issues.count(),0);
    await boxes.last().check();
    await issues.waitFor({timeout:4000});
    assert.match(await budgets90.innerText(),/相差 12500.25元/);
    const limits91=budgets90.getByTestId('budget-limit');
    if (ordinaryMode) {
      await limits91.last().getByText('设置预算上限').click({timeout:4000});
      await limits91.last().getByLabel('甲采购预算上限（元）').fill('160000');
      await limits91.last().getByText('保存上限').click();
    }
    await limits91.last().getByText('预算超出上限 2500.25元').waitFor({timeout:4000});
    assert(!await limits91.first().getByRole('status').count());
    assert.equal(await order.getByRole('button').count(),3);
    const budgetShortcut=order.getByRole('button',{name:/甲采购预算\s*预算超过上限/});
    await budgetShortcut.waitFor({timeout:4000});
    if(ordinaryMode) assert.match(await order.getByRole('button').first().innerText(),/甲采购预算/);
    await budgets90.locator('summary').click();
    assert(!await limits91.last().isVisible());
    await budgetShortcut.click();
    assert(await budgets90.locator('.lg-conflict-group').evaluate(el=>document.activeElement===el));
    assert(await limits91.last().isVisible());
    assert(await budgets90.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await budgets90.getByRole('button',{name:/预算来源 S1/}).click();
    assert(await boxes.first().evaluate(el=>document.activeElement===el));
    assert.match(await issues.innerText(),ordinaryMode?/相差 3 天/:/相差 2 天/);
    const decision=issues.getByTestId('schedule-choice');
    const rules=issues.getByTestId('deadline-limit');
    const priority=issues.locator('.lg-priority');
    await rules.first().getByText('设置最晚日期').waitFor({timeout:4000});
    if (ordinaryMode) {
      await decision.getByText('选择暂用版本').click({timeout:4000});
      assert(await decision.getByText('保存决定').isDisabled());
      await decision.locator('select').selectOption('2');
      await decision.locator('textarea').fill('客户书面确认');
      await decision.getByText('保存决定').click();
      await decision.getByText('客户书面确认').waitFor({timeout:4000});
      assert(!await priority.isVisible());
      await rules.last().getByText('设置最晚日期').click();
      await rules.last().locator('input').fill('2027-01-01');
      await rules.last().getByText('保存日期').click();
    }
    await priority.waitFor({timeout:4000});
    if (!ordinaryMode) {
      assert.equal(await focus93.inputValue(),'budget');
      await order.getByRole('button').first().filter({hasText:'甲采购预算'}).waitFor({timeout:4000});
      await focus93.selectOption('schedule');
    }
    await order.getByRole('button').first().filter({hasText:/甲交付日.*计划超过最晚日期/s}).waitFor({timeout:4000});
    await order.getByRole('button').first().click();
    assert(await issues.evaluate(el=>el===document.activeElement));
    assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.match(await rules.last().innerText(),/计划晚于期限 2 个自然日/);
    assert.doesNotMatch(await rules.first().innerText(),/2027-01-01/);
    assert(await issues.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await issues.getByRole('button',{name:/排期来源 S2/}).click();
    assert(await boxes.last().evaluate(el=>document.activeElement===el));
    if (ordinaryMode) {
      await focus93.selectOption('budget');
      await order.getByRole('button').first().filter({hasText:'甲采购预算'}).waitFor({timeout:4000});
    }
    await boxes.last().uncheck();
    assert.equal(await budgets90.count(),0);
    assert.equal(await order.count(),0);
    assert.equal(await issues.count(),0);
    await boxes.last().check();
    await page.getByRole('button',{name:ordinaryMode?/普通分析/:/思维格栅交叉分析/}).click();
    await page.getByRole('button',{name:ordinaryMode?'开始普通分析':'开始交叉分析'}).click({timeout:4000});
    await page.getByTestId('lattice-report').waitFor({timeout:4000});
    assert.match(await page.getByTestId('citation-counts').innerText(),/文件 2 个 · 文件片段 2 个/);
    assert.match(await page.getByTestId('source-roles').innerText(),/仅支持 2/);
    const scopeBoth=page.getByTestId('report-scope');
    assert.match(await scopeBoth.innerText(),/仅覆盖部分资料 · 1 个编号/);
    assert.equal(await scopeBoth.getByRole('button',{name:/S1.*索引可能缺页或截断/}).count(),1);
    assert(await scopeBoth.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await priority.waitFor({timeout:4000});
    await decision.getByText('客户书面确认').waitFor({timeout:4000});
    assert.match(await decision.innerText(),ordinaryMode?/暂用 S2/:/文件已更新，请重新复核。上次选择 S2/);
    assert.equal(await page.getByTestId('conflict-gaps').count(),ordinaryMode?0:1);
    if (!ordinaryMode) {
      await order.getByRole('button').first().filter({hasText:'对照文件已改期'}).waitFor({timeout:4000});
      assert.match(await order.getByRole('button').nth(1).innerText(),/甲采购预算\s*预算超过上限/);
      assert(await order.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      assert.equal(await focus93.inputValue(),'schedule');
      if(process.env.ORDER_CAPTURE) await order.screenshot({path:process.env.ORDER_CAPTURE});
    }
    await limits91.last().getByText('预算超出上限 2500.25元').waitFor({timeout:4000});
    if(process.env.BUDGET_CAPTURE) await budgets90.screenshot({path:process.env.BUDGET_CAPTURE});
    if (!ordinaryMode) {
      await limits91.last().getByText('修改预算上限').click();
      await limits91.last().getByText('移除上限').click();
      await limits91.last().getByText('设置预算上限').waitFor({timeout:4000});
      await order.getByRole('button').last().filter({hasText:/甲采购预算.*预算金额不一致/s}).waitFor({timeout:4000});
      assert.equal(await budgetShortcut.count(),0);
    }
    const ledger98=page.getByTestId('budget-ledger');
    await ledger98.locator(':scope > summary').click();
    await ledger98.getByLabel('甲采购计入方式').waitFor({timeout:3000});
    if (!ordinaryMode) {
      assert.equal(await ledger98.getByLabel('分类模板').inputValue(),'跨境电商');
      assert.equal(await ledger98.getByLabel('甲采购费用分类').inputValue(),'核心物料');
    }
    assert.match(await ledger98.innerText(),/待确认 2 项/);
    assert.match(await ledger98.innerText(),/估算金额未计入/);
    if (!ordinaryMode) await page.getByTestId('verification-boundary').getByText(/有效版本仍需核实/).waitFor({timeout:4000});
    await ledger98.getByRole('button',{name:/明细来源 S1 打样预算12元/}).click({timeout:4000});
    assert.equal(await page.locator('.lg-metric-hit:focus').innerText({timeout:3000}),'打样预算12元');
    await page.getByRole('button',{name:'返回引用处'}).click();
    await ledger98.getByLabel('打样计入方式').selectOption({label:'仅计 S1 · 12 元'});
    assert.match(await ledger98.innerText(),/已计入 12 元/);
    const scenario=ledger98.getByTestId('cost-scenario').first();
    await scenario.locator('summary').click();
    await scenario.getByLabel('每年新增维护费（元）').fill('2.25');
    await scenario.getByLabel('使用年限').fill('3');
    assert.match(await scenario.innerText(),/推演小计 18.75 元/);
    await scenario.getByRole('button',{name:'清除假设'}).click();
    assert.match(await ledger98.innerText(),/已计入 12 元/);
    await ledger98.getByLabel('打样计入方式').selectOption('');
    await ledger98.getByLabel('甲采购计入方式').selectOption('S2');
    assert.match(await ledger98.innerText(),/已计入 162500.25 元/);
    const rule103=ledger98.getByTestId('line-rules');
    await rule103.locator('summary').click({timeout:4000});
    if (ordinaryMode) {
      await rule103.getByLabel('项目规则').fill('160000');
      await rule103.getByText('预览规则影响').click();
      assert.match(await rule103.innerText(),/调整后.*超出 2500.25元/);
      await rule103.getByLabel(/甲采购 单项例外/).fill('170000');
      assert.equal(await rule103.getByText('确认保存明细上限').count(),0);
      await rule103.getByText('预览规则影响').click();
      await rule103.getByText('确认保存明细上限').click();
      await rule103.getByText('已保存明细上限').waitFor({timeout:4000});
    }
    assert.match(await rule103.innerText(),/单项例外 170000 元 · 上限内/);
    await rule103.locator('summary').click();
    await ledger98.getByLabel('分类模板').selectOption('跨境电商');
    if (ordinaryMode) {
      await ledger98.getByLabel('自定义费用分类').fill('核心物料');
      await ledger98.getByText('添加分类').click();
      await ledger98.getByLabel('甲采购费用分类').selectOption('核心物料');
      await ledger98.getByText('保存试算设置').click();
      await ledger98.getByText('已保存到本地项目').waitFor({timeout:3000});
      const total=ledger98.getByTestId('budget-limit').first();
      await total.getByText('设置预算上限').click({timeout:4000});
      await total.getByLabel(/项目总额预算上限/).fill('160000');
      assert.match(await total.innerText(),/试算预览.*2500.25元/);
      await total.getByRole('button',{name:'保存上限'}).click();
    }
    await ledger98.getByText('2500.25元',{exact:true}).waitFor({timeout:4000});
    assert.match(await ledger98.innerText(),/核心物料 · 162500.25 元/);
    assert(await ledger98.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if (process.env.LEDGER_CAPTURE) await ledger98.screenshot({path:process.env.LEDGER_CAPTURE});
    await ledger98.getByRole('button',{name:/明细来源 S1 甲采购预算/}).click();
    assert.equal(await page.locator('.lg-metric-hit:focus').innerText({timeout:3000}),'甲采购预算15万元');
    await page.getByRole('button',{name:'返回引用处'}).click();
    await ledger98.locator(':scope > summary').click();
    const budgetOrigin=budgets90.getByRole('button',{name:/预算来源 S2/});
    await budgetOrigin.click();
    assert.equal(await page.locator('.lg-metric-hit:focus').innerText({timeout:3000}),'甲采购预算162500.25元');
    await page.getByRole('button',{name:'返回引用处'}).click();
    assert(await budgetOrigin.evaluate(el=>document.activeElement===el));
    if(process.env.SCHEDULE_CAPTURE) await issues.screenshot({path:process.env.SCHEDULE_CAPTURE});
    await issues.getByRole('button',{name:/排期来源 S2/}).click();
    assert.equal(await page.locator('.lg-metric-hit:focus').innerText({timeout:3000}),ordinaryMode?'甲交付日2027年1月3日':'甲交付日2027-01-03');
    await page.getByRole('button',{name:'返回引用处'}).click();
    assert(await issues.getByRole('button',{name:/排期来源 S2/}).evaluate(el=>document.activeElement===el));
    if (!ordinaryMode) {
      const updates=decision.locator('.lg-plan-update');
      assert.match(await updates.first().innerText(),/S1.*排期日期已改/s);
      assert.match(await updates.last().innerText(),/S2.*排期日期未变/s);
      const changedFile=decision.getByRole('button',{name:'查看对照文件 S1 的新版本'});
      await changedFile.click({timeout:4000});
      assert.equal(await page.locator('.lg-metric-hit:focus').innerText({timeout:3000}),'甲交付日2027-01-01');
      await page.getByRole('button',{name:'返回引用处'}).click();
      assert(await changedFile.evaluate(el=>document.activeElement===el));
      await decision.getByRole('button',{name:'重新复核'}).click();
      assert.equal(await decision.locator('select').inputValue(),'0');
      assert.equal(await decision.locator('textarea').inputValue(),'');
      await decision.getByText('撤回决定').click();
      await decision.getByText('选择暂用版本').waitFor({timeout:4000});
      await rules.last().getByText('修改最晚日期').click();
      await rules.last().locator('input').fill('2027-01-03');
      await rules.last().getByText('保存日期').click();
      await rules.last().getByText('计划与期限同日').waitFor({timeout:4000});
      assert(!await priority.isVisible());
      await order.getByRole('button').first().filter({hasText:'乙发货日'}).waitFor({timeout:4000});
      await rules.last().getByText('修改最晚日期').click();
      await rules.last().getByText('移除日期').click();
      await rules.last().getByText('设置最晚日期').waitFor({timeout:4000});
    }
    if (ordinaryMode) {
      await page.getByTestId('lattice-apply').click();
      await page.getByTestId('open-checks').click({timeout:5000});
      const dueFilter=page.getByTestId('check-overview').getByRole('button',{name:'期限提醒 1',exact:true});
      await dueFilter.click({timeout:4000});
      assert.match(await page.getByTestId('risk-due').innerText(),/距最晚日期 2 天/);
      await page.getByTestId('check-overview').getByRole('button',{name:'全部 2'}).click();
      const autoChecks=page.getByTestId('risk-evidence');
      assert.equal(await autoChecks.count(),2);
      for(const detail of await autoChecks.all()) {
        await detail.locator('summary').click();
        assert.equal(await detail.locator('blockquote').count(),2);
      }
      if(process.env.RISK_CAPTURE) await page.locator('.toast').last().waitFor({state:'hidden'});
      if(process.env.RISK_CAPTURE) await page.getByTestId('check-overview').screenshot({path:process.env.RISK_CAPTURE});
      await page.getByTestId('check-overview').getByRole('button',{name:'记录核查'}).first().click();
      assert.match(await page.locator('.check-editor .risk-evidence').innerText(),/甲采购预算162500.25元/);
      await page.getByLabel('核查的说法').fill('采购金额待确认');
      await page.getByRole('button',{name:'保存记录'}).click();
      await page.getByTestId('check-record').waitFor();
      await dueFilter.click();
      await page.getByTestId("check-overview").getByRole("button",{name:"标记完成"}).click();
      await page.getByTestId("risk-due").waitFor({state:"detached"});
      assert.doesNotMatch(await page.getByTestId("open-checks").innerText(),/期限提醒/);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Control+z');
      await page.keyboard.press('Control+z');
      await page.keyboard.press('Control+z');
      assert.equal(await page.getByTestId('open-checks').count(),0);
      await page.keyboard.press('Escape');
    } else await page.keyboard.press('Escape');
  }
  await page.clock.setFixedTime(new Date());
  scheduleFixture=undefined;
  await page.setViewportSize({width:1320,height:860});
  await page.reload();
  await page.locator('[data-item="n0"]').waitFor();
  await openAnalysis.click();
  const run = page.getByTestId('lattice-run');
  await page.locator('.lg-source').first().waitFor();
  assert(await run.isDisabled());
  const templates108=page.getByTestId('document-template');
  await templates108.locator('summary').click();
  for(const name of ['财务报销','财务付款','人事入职','人事转正','离职交接','薪酬对账']){
    await templates108.getByRole('button',{name,exact:true}).click();
    await templates108.getByText('填入分析问题').click();
    assert((await page.getByLabel('分析问题',{exact:true}).inputValue()).startsWith('【'+name+'】'));
  }
  await templates108.getByRole('button',{name:'报价',exact:true}).click();
  await templates108.getByLabel('模板名称').fill('供应商复核');
  await templates108.getByText('保存为项目模板').click();
  await templates108.getByText('已保存到本地项目').waitFor({timeout:4000});
  await templates108.getByText('填入分析问题').click();
  assert.match(await page.getByLabel('分析问题',{exact:true}).inputValue(),/供应商与批次/);
  await page.getByLabel('分析问题',{exact:true}).fill('');
  await templates108.locator('summary').click();
  const matches = page.getByTestId('lens-matches');
  const option = matches.getByRole('checkbox');
  assert(!(await option.isChecked()));
  assert.match(await matches.innerText(), /检测报告/);
  if (process.env.MATCH_CAPTURE) await matches.screenshot({ path: process.env.MATCH_CAPTURE });
  await option.check();
  assert.match(await page.locator('.lg-summary').innerText(), /报告核验法/);
  await option.uncheck();
  const source = page.locator('.lattice article').filter({ hasText: '上线前需检测报告' }).getByRole('checkbox');
  await page.locator('.lattice .lg-source').first().click();
  assert(await source.isChecked());
  await source.uncheck();
  assert.match(await scope.innerText(), /起始卡片 1 \/ 3 张/);
  const question = page.getByLabel('分析问题',{exact:true});
  await question.fill('交期有变化吗');
  await page.locator('.lg-next button').click();
  assert(await page.getByRole('button', { name: '更新资料' }).evaluate(el => el === document.activeElement));
  await page.keyboard.press('Enter');
  await page.locator('.lattice article').filter({ hasText: '交期有变化吗' }).waitFor();
  assert(!(await source.isChecked()));
  await question.fill('');
  await question.press('Enter');
  await page.locator('.lattice article').filter({ hasText: '交期有变化吗' }).waitFor({ state: 'detached' });
  assert(!(await source.isChecked()));
  assert.equal(await matches.count(), 0);
  await source.check();
  assert(!(await option.isChecked()));
  assert(!(await page.locator('.lattice article').filter({ hasText: '6500' }).getByRole('checkbox').isChecked()));
  await page.locator('.lg-dates summary').click();
  await page.getByRole('button', { name: '时间轴来源 S1' }).click();
  assert.equal(await page.locator('.lattice article input:focus').count(), 1);
  await page.getByRole('button', { name: /前往确认发送授权/ }).click();
  assert(await page.locator('.lg-warning input').evaluate(el => el === document.activeElement));
  await page.keyboard.press('Space');
  await run.click();
  await page.getByTestId('lattice-report').waitFor();
  const audit108=page.getByTestId('evidence-audit');
  await audit108.locator('summary').click();
  const search118=audit108.getByTestId('premise-search');
  await search118.getByRole('searchbox').fill('检测报告');
  assert.match(await search118.getByRole('status').innerText(),/找到 2 处/);
  await search118.getByRole('button',{name:/查看原文 · S1/}).last().click();
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(),'检测报告');
  await page.getByRole('button',{name:'返回引用处'}).click();
  await search118.getByRole('searchbox').fill('');
  const impact116=audit108.getByTestId('source-impact-preview');
  await impact116.locator('select').selectOption('S2');
  assert.match(await impact116.getByRole('status').innerText(),/共影响 2 条判断 · 其中 1 条失去全部支持引文/);
  assert.match(await impact116.getByRole('status').innerText(),/第 1 条 · 失去反向引文/);
  await impact116.locator('select').selectOption('');
  assert.equal(await impact116.getByRole('status').innerText(),'');
  const duplicate108=audit108.getByRole('button',{name:/依据 · S1 第/});
  assert.equal(await duplicate108.count(),2);
  await duplicate108.last().click();
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(),'上线前需检测报告');
  await page.getByRole('button',{name:'返回引用处'}).click();
  await audit108.locator('summary').click();
  const coverage = page.getByTestId('analysis-coverage');
  const coverageText = await coverage.innerText();
  assert.match(coverageText, /请求 3 个视角 · 有效返回 3 · 不同判断 3 · 有支持引文 2/);
  assert.match(coverageText, /缺少支持引文 · 失败预演/);
  assert(!coverageText.includes('报告可能影响排期'));
  const backToCitation = async trigger => {
    await page.keyboard.press('Tab');
    const back = page.getByRole('button', { name: '返回引用处' });
    assert(await back.evaluate(el => el === document.activeElement));
    await page.keyboard.press('Enter');
    assert(await trigger.evaluate(el => el === document.activeElement));
  };
  const checkLinks = async () => {
    const link = coverage.getByRole('button', { name: '查看前置条件 · 支持 1 · 反向 1' });
    await link.focus();
    await page.keyboard.press('Enter');
    const focused = page.locator('.lg-findings tr:focus');
    assert.match(await focused.innerText(), /无法确认产品已上线/);
    await page.keyboard.press('Tab');
    assert.equal(await page.locator('button:focus').innerText(), '返回复核提示');
    await page.keyboard.press('Enter');
    assert(await link.evaluate(el => el === document.activeElement));
    await coverage.getByRole('button', { name: /查看失败预演 · 缺支持引文/ }).click();
    assert.match(await focused.innerText(), /需核实客户要求/);
    assert.equal(await coverage.locator('li').getByRole('button').count(),2);
    const directions=coverage.getByTestId('source-roles');
    assert.equal(await directions.getByRole('button').count(),2);
    assert.match(await directions.innerText(),/正反均有 1/);
    assert.match(await directions.innerText(),/仅支持 1/);
  };
  await checkLinks();
  if (process.env.COVERAGE_CAPTURE) await coverage.screenshot({ path: process.env.COVERAGE_CAPTURE });
  assert.equal(calls, 1);
  assert.equal(await page.locator('.lattice .lg-scroll tbody tr').count(), 3);
  assert.equal(core.getBoard(db, id).items.length, 3);
  await page.locator('.lg-dates summary').click();
  const timeline = page.locator('.lg-dates');
  assert.equal(await timeline.locator('.lg-event').count(), 2);
  assert.deepEqual(await timeline.locator('[data-kind]').allTextContents(), ['计划', '实际']);
  assert.match(await timeline.innerText(), /距上一日期 4 天/);
  if (process.env.TIMELINE_CAPTURE) await timeline.screenshot({ path: process.env.TIMELINE_CAPTURE });
  const grid = page.locator('.lg-grid');
  await grid.locator('summary').click();
  assert.equal(await grid.locator('tbody th').count(), 2);
  await grid.getByRole('button', { name: '未引用', exact: true }).click();
  assert.equal(await grid.getByRole('status').innerText(), '没有符合条件的资料');
  await grid.getByRole('button', { name: '多视角共用' }).click();
  assert.deepEqual(await grid.locator('tbody th').allTextContents(), ['S2']);
  await grid.getByRole('button', { name: '全部', exact: true }).click();
  await grid.getByRole('button', { name: 'S2 前置条件 反向' }).click();
  assert.match(await grid.locator('.lg-inspect').innerText(), /报告延期四天/);
  if (process.env.GRID_CAPTURE) await grid.screenshot({ path: process.env.GRID_CAPTURE });
  await page.setViewportSize({ width: 420, height: 760 });
  assert(await grid.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  const findings = page.locator('.lg-findings');
  assert(await findings.evaluate((el) => {
    const cell = el.querySelector('td');
    const probe = document.createTextNode('A'.repeat(160));
    cell.append(probe);
    const fits = el.scrollWidth <= el.clientWidth + 1 && cell.scrollWidth <= cell.clientWidth + 1;
    probe.remove();
    return fits && getComputedStyle(cell).display === 'block';
  }));
  if (process.env.FINDING_CAPTURE) await findings.locator('tbody tr').first().screenshot({ path: process.env.FINDING_CAPTURE });
  await grid.getByRole('button', { name: 'S2 竞争性假设 支持' }).click();
  assert.match(await grid.locator('.lg-inspect').innerText(), /存在调整排期的可能/);
  await grid.getByRole('button', { name: '查看 S2 原文' }).click();
  assert((await page.locator('.lattice details[open] summary:focus').innerText()).includes('S2'));
  await backToCitation(grid.getByRole('button', { name: '查看 S2 原文' }));
  assert(await timeline.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await page.setViewportSize({ width: 1320, height: 860 });
  assert.equal(await findings.locator('td').first().evaluate((cell) => getComputedStyle(cell).display), 'table-cell');
  await page.getByRole('button', { name: '时间轴来源 S1' }).click();
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(), '2026年12月18日');
  assert.equal(await page.locator('.lattice td b').filter({ hasText: '原文匹配' }).count(), 2);
  await page.getByText('正反引文并存，请核对时间和适用条件。').waitFor();
  await page.getByRole('button', { name: '查看反向来源 S2' }).click();
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(),'报告延期四天');
  await backToCitation(page.getByRole('button', { name: '查看反向来源 S2' }));
  const context = page.locator('.lg-context').filter({ hasText: '上下文 · 2 处' });
  await context.locator('summary').click();
  assert.deepEqual(await context.locator('mark').allTextContents(), ['上线前需检测报告', '上线前需检测报告']);
  await context.locator('summary').click();
  if (process.env.LATTICE_CAPTURE) await page.screenshot({ path: process.env.LATTICE_CAPTURE });
  await page.getByRole('button', { name: '查看来源 S2', exact: true }).click();
  assert((await page.locator('.lattice details[open]').filter({ hasText: '报告延期四天' }).count()) >= 1);
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(),'报告延期四天');
  const retryButton = findings.locator('tbody tr').nth(2).getByRole('button',{name:'单独补充分析'});
  await retryButton.click();
  const compareRetry = page.locator('.lg-retry');
  await compareRetry.getByRole('button',{name:'开始补充分析'}).click();
  await compareRetry.getByRole('button',{name:'采用新判断'}).waitFor();
  assert.match(await compareRetry.innerText(),/如检测缺失/);
  await compareRetry.getByRole('button',{name:'保留原判断'}).click();
  assert.match(await findings.locator('tbody tr').nth(2).innerText(), /需核实客户要求/);
  assert(await retryButton.evaluate(el => el === document.activeElement));
  const choice = page.getByTestId('lattice-layout-choice');
  assert(await choice.isChecked());
  await choice.uncheck();
  assert.match(await page.getByTestId('lattice-apply').innerText(), /保留原布局/);
  await choice.check();
  await page.getByTestId('lattice-apply').click();
  const waitCount = async (n) => {
    for (let i = 0; i < 50; i++) {
      if (core.getBoard(db, id).items.length === n) return;
      await new Promise((r) => setTimeout(r, 80));
    }
    throw Error('Expected ' + n + ' cards: ' + (await page.locator('body').innerText()).slice(-280));
  };
  await waitCount(4);
  assert.equal(await sourceLines.count(), 2);
  await filterRelations.click();
  assert.equal(await sourceLines.count(), 0);
  assert.match(await page.getByTestId('edge-filter-count').innerText(), /0 \/ 2/);
  await filterAll.click();
  assert.equal(await sourceLines.count(), 2);
  assert.equal(await page.getByTestId('lattice-auto').getAttribute('aria-pressed'), 'true');
  const positions = () => core.getBoard(db, id).items.map(({ id, x, y }) => [id, x, y]);
  const insight = page.locator('.pb-insight');
  assert.equal(await insight.locator('.pb-insight-row').count(), 3);
  assert.match(await insight.innerText(), /待复核/);
  assert.match(await insight.locator('.pb-insight-row').first().innerText(), /S1/);
  const traceButtons = insight.getByRole('button', {name:/追溯连线/});
  const traceStatus = page.getByTestId('finding-trace');
  const originalEdges = core.getBoard(db, id).edges;
  const originalPositions = positions();
  await filterRelations.click();
  assert.equal(await sourceLines.count(), 0);
  await traceButtons.first().press('Enter');
  assert.match(await traceStatus.innerText(), /支持 1 · 反向 1 · 未引用 0/);
  assert.deepEqual(await sourceLines.getByTestId('edge-label-text').allTextContents(), ['支持','反向']);
  assert.match(await page.locator('[data-item="n0"]').getByTestId('trace-source').innerText(), /S1 · 支持引文/);
  assert.match(await page.locator('[data-item="n1"]').getByTestId('trace-source').innerText(), /S2 · 反向引文/);
  assert.equal(await traceButtons.first().getAttribute('aria-pressed'), 'true');
  await page.getByTestId('board-fit').click();
  assert(await sourceLines.getByTestId('edge-label-text').evaluateAll(labels => {
    const cards = Array.from(document.querySelectorAll('.pb-item'), el => el.getBoundingClientRect());
    return labels.every(el => {
      const rect = el.getBoundingClientRect();
      return cards.every(c => rect.left >= c.right || rect.right <= c.left || rect.top >= c.bottom || rect.bottom <= c.top);
    });
  }));
  if (process.env.TRACE_LINK_CAPTURE) {
    await page.screenshot({path:process.env.TRACE_LINK_CAPTURE});
  }
  const supportQuote = page.getByRole('button',{name:'支持引文 · S1'});
  await supportQuote.press('Enter');
  assert.match(await page.locator('[data-quote-warning]').innerText(), /2 处匹配/);
  assert.equal(await page.locator('.lg-metric-hit').count(), 0);
  await page.getByRole('button',{name:'返回看板判断'}).click();
  assert(await supportQuote.evaluate(el => el === document.activeElement));
  const counterQuote = page.getByRole('button',{name:'反向引文 · S2'});
  await counterQuote.press('Enter');
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(), '报告延期四天');
  await page.keyboard.press('Escape');
  assert(await counterQuote.evaluate(el => el === document.activeElement));
  assert.equal(await traceButtons.first().getAttribute('aria-pressed'), 'true');
  await traceButtons.nth(1).press('Space');
  assert.match(await traceStatus.innerText(), /支持 1 · 反向 0 · 未引用 1/);
  assert.equal(await page.locator('[data-item="n0"].dimmed').count(), 1);
  assert.deepEqual(await sourceLines.getByTestId('edge-label-text').allTextContents(), ['未引','支持']);
  assert.match(await page.locator('[data-item="n1"]').getByTestId('trace-source').innerText(), /S2 · 支持引文/);
  await page.keyboard.press('Escape');
  assert.equal(await traceStatus.count(), 0);
  assert.equal(await filterRelations.getAttribute('aria-pressed'), 'true');
  assert.equal(await sourceLines.count(), 0);
  await filterAll.click();
  assert.deepEqual(await sourceLines.getByTestId('edge-label-text').allTextContents(), ['来源','来源']);
  assert.deepEqual(core.getBoard(db, id).edges, originalEdges);
  assert.deepEqual(positions(), originalPositions);
  const cardBody = page.locator('[data-lattice] .pb-derived-body');
  await cardBody.evaluate(el => { el.scrollTop = 0; });
  const initialZoom = await page.getByTestId('board-zoom').innerText();
  await cardBody.hover();
  await page.mouse.wheel(0, 210);
  await page.waitForFunction(() => document.querySelector('[data-lattice] .pb-derived-body').scrollTop > 0);
  assert.equal(await page.getByTestId('board-zoom').innerText(), initialZoom);
  await cardBody.evaluate((body) => { body.scrollTop = 0; });
  for (const title of ['缩小', '放大']) {
    await page.locator('.pb-tool[title="' + title + '"]').click();
    assert(await cardBody.evaluate((body) => {
      const heading = body.querySelector('strong');
      const original = heading.textContent;
      heading.textContent = '计划' + 'ABCD1234'.repeat(50);
      const fits = body.scrollWidth <= body.clientWidth + 1 &&
        body.getBoundingClientRect().bottom <= body.nextElementSibling.getBoundingClientRect().top + 1;
      heading.textContent = original;
      return fits;
    }));
  }
  if (process.env.INSIGHT_CAPTURE) await page.locator('[data-lattice]').first().screenshot({ path: process.env.INSIGHT_CAPTURE });
  assert.equal(await insight.getByTestId('card-metrics').count(), 0);
  const gridToggle = page.locator('[data-lattice]').first().getByTestId('card-toggle-collapse');
  await gridToggle.click();
  assert.equal(await gridToggle.getAttribute('aria-expanded'), 'false');
  assert.match(await page.locator('[data-lattice]').first().innerText(), /待复核/);
  await gridToggle.click();
  const applied = positions();
  assert.equal(core.getBoard(db, id).edges.length, 2);
  await page.getByTestId('lattice-history').click();
  await page.getByTestId('lattice-report').waitFor();
  assert.equal(await page.getByRole('button', { name: '查看反向来源 S2' }).count(), 1);
  assert.equal(await page.getByTestId('lattice-apply').count(), 0);
  const review104=page.getByTestId('finding-review');
  await review104.locator('summary').click({timeout:4000});
  const first104=review104.getByTestId('finding-entry').first();
  assert.match(await first104.getByTestId('finding-followup').innerText(),/2 个视角共用/);
  await first104.getByText('修改判断').click();
  assert(await first104.getByText('创建这项核查').isDisabled());
  await first104.locator('textarea').fill('人工核实后再决定');
  await first104.getByText('确认修改').click();
  assert.match(await first104.innerText(),/人工修订 · 人工核实后再决定/);
  assert.match(await page.getByTestId('analysis-map').innerText(),/人工修订 · 人工核实后再决定/);
  assert.match(await page.getByTestId('check-list').innerText(),/人工修改/);
  await review104.getByLabel('只看已采纳').check();
  assert.equal(await review104.getByTestId('finding-entry').count(),1);
  await page.keyboard.press('Escape');
  assert.match(await insight.innerText(),/人工核实后再决定/);
  await page.getByTestId('lattice-history').click();
  await review104.locator('summary').click();
  assert.match(await first104.innerText(),/人工核实后再决定/);
  await page.keyboard.press('Escape');
  await page.getByTestId('board-undo').click();
  await page.getByTestId('lattice-history').click();
  assert.match(await review104.locator('summary').innerText(),/已采纳 0/);
  assert.equal(await coverage.innerText(), coverageText);
  await checkLinks();
  assert(!core.getBoard(db, id).items.find((it) => it.meta?.latticeSnapshot).text.includes('报告可能影响排期'));
  await page.keyboard.press('Escape');
  await filterRelations.click();
  await page.getByTestId('board-undo').click();
  await waitCount(3);
  assert.equal(await filterAll.count(), 0);
  assert.equal(await page.getByTestId('lattice-auto').getAttribute('aria-pressed'), 'false');
  assert.equal(core.getBoard(db, id).edges.length, 0);
  await page.getByTestId('board-redo').click();
  await waitCount(4);
  assert.deepEqual(positions(), applied);
  assert.deepEqual(await sourceLines.getByTestId('edge-label-text').allTextContents(), ['来源', '来源']);
  await sourceLines.last().dispatchEvent('mousedown');
  assert.match(await page.getByTestId('source-usage').innerText(), /S2 · 正反均有/);
  await page.getByTestId('link-snapshot').click();
  assert.match(await page.locator('.lg-report > details[open] summary:focus').innerText(), /S2 · 正反均有/);
  await page.getByRole('button', { name:'关闭预览并定位原卡' }).click();
  await page.locator('[data-item="n1"].sel').waitFor();
  await page.getByTestId('return-analysis').click();
  await page.locator('.pb-item.sel[data-lattice]').waitFor();
  assert.equal(calls, 1);
  assert.equal(await filterAll.getAttribute('aria-pressed'), 'true');
  assert.equal(await sourceLines.count(), 2);
  assert.equal(await page.getByTestId("lattice-auto").getAttribute("aria-pressed"), "true");
  await page.getByTestId('lattice-history').click();
  const tasks = page.getByTestId('check-list');
  await tasks.waitFor();
  assert.equal(await tasks.getByRole('checkbox').count(), 2);
  assert.match(await tasks.innerText(), /前置条件、竞争性假设/);
  await review104.locator('summary').click();
  await first104.getByText('创建这项核查').click({timeout:4000});
  await first104.getByText('定位任务').waitFor({timeout:4000});
  assert.equal(await review104.getByText('定位任务',{exact:true}).count(),2);
  assert.match(await first104.innerText(),/尚无核查记录/);
  await page.keyboard.press('Escape');
  await page.getByTestId('board-undo').click();
  await waitCount(4);
  await page.getByTestId('lattice-history').click();
  for (const checkbox of await tasks.getByRole('checkbox').all()) await checkbox.check();
  if (process.env.CHECK_CAPTURE) await tasks.screenshot({ path: process.env.CHECK_CAPTURE });
  await page.getByTestId('create-checks').click();
  await waitCount(6);
  assert.equal(core.getBoard(db, id).edges.length, 4);
  const parent = await page.locator('[data-lattice]').boundingBox();
  for (const task of await page.getByTestId('check-card').all()) {
    const box = await task.boundingBox();
    assert(box.x >= parent.x + parent.width || box.y >= parent.y + parent.height ||
      box.x + box.width <= parent.x || box.y + box.height <= parent.y);
  }
  await page.getByTestId('board-undo').click();
  await waitCount(4);
  await page.getByTestId('board-redo').click();
  await waitCount(6);
  const firstTask = page.getByTestId('toggle-check').first();
  await firstTask.click();
  assert.equal(await firstTask.getAttribute('aria-pressed'), 'true');
  await page.getByTestId('board-undo').click();
  assert.equal(await firstTask.getAttribute('aria-pressed'), 'false');
  await page.getByTestId('board-redo').click();
  assert.equal(await firstTask.getAttribute('aria-pressed'), 'true');
  assert.equal(calls, 1);
  const openChecks = page.getByTestId('open-checks');
  const overview = page.getByTestId('check-overview');
  await openChecks.click();
  await overview.getByText('已完成 1 / 2').waitFor();
  if (process.env.OVERVIEW_CAPTURE) await overview.screenshot({ path: process.env.OVERVIEW_CAPTURE });
  await overview.getByRole('button', { name: '待核查 1' }).click();
  assert.equal(await overview.locator('article').count(), 1);
  await overview.getByRole('button', { name: '标记完成' }).click();
  await overview.getByRole('status').waitFor();
  await overview.getByRole('button', { name: '清除筛选' }).click();
  assert.equal(await overview.locator('article').count(), 2);
  await overview.getByRole('button', { name: '已完成 2' }).click();
  await overview.getByRole('searchbox').fill('竞争性假设');
  assert.equal(await overview.locator('article').count(), 1);
  const traceToggle = overview.getByRole('button', { name: '追溯依据 · 2 个视角' });
  await traceToggle.press('Enter');
  const findingsForTask = overview.locator('.check-finding');
  assert.equal(await findingsForTask.count(), 2);
  assert.match(await findingsForTask.first().innerText(), /前置条件/);
  assert.match(await findingsForTask.last().innerText(), /竞争性假设/);
  assert.equal(await findingsForTask.first().locator('[data-direction="反向"]').count(), 1);
  assert.equal(await findingsForTask.last().locator('[data-direction="反向"]').count(), 0);
  const supporting = findingsForTask.first().locator('[data-direction="支持"]');
  await supporting.locator('summary').press('Enter');
  assert.deepEqual(await supporting.locator('mark').allTextContents(), ['上线前需检测报告', '上线前需检测报告']);
  assert(!(await overview.innerText()).includes('编造内容'));
  assert(!(await overview.innerText()).includes('未提供解释'));
  await page.setViewportSize({ width: 420, height: 760 });
  assert(await overview.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await page.setViewportSize({ width: 1320, height: 860 });
  if (process.env.TRACE_CAPTURE) await overview.screenshot({ path: process.env.TRACE_CAPTURE });
  await overview.getByRole('button', { name: '记录核查' }).click();
  await page.keyboard.press('Escape');
  assert(await overview.getByRole('button', { name: '记录核查' }).evaluate(el => el === document.activeElement));
  await page.keyboard.press('Enter');
  await page.getByLabel('核查的说法').fill('报告能否按时收到');
  await page.getByRole('button', { name: '保存记录' }).click();
  assert.match(await overview.getByTestId('check-record').innerText(), /仍无法判断/);
  const judgment = overview.getByLabel('按人工判断筛选');
  await judgment.selectOption('支持');
  await overview.getByRole('status').waitFor();
  await judgment.selectOption('仍无法判断');
  assert.match(await overview.locator('.check-state').innerText(), /已完成[\s\S]*仍无法判断/);
  await judgment.selectOption('');
  await overview.getByRole('button', { name: '重新打开' }).click();
  await overview.getByRole('button', { name: '全部 2' }).click();
  await overview.getByRole('button', { name: '定位分析卡' }).click();
  await page.locator('.pb-item.sel[data-lattice]').waitFor();
  await page.keyboard.press('Delete');
  await waitCount(5);
  await openChecks.click();
  await overview.getByRole('button', { name: '需复查 2' }).click();
  assert.equal(await overview.getByText(/原分析卡已移除/).count(), 2);
  assert.equal(await overview.getByText('定位分析卡').count(), 0);
  assert.equal(await overview.getByRole('button', { name: /追溯依据/ }).count(), 0);
  await page.keyboard.press('Escape');
  await page.getByTestId('board-undo').click();
  await waitCount(6);
  await openChecks.click();
  await overview.getByRole('button', { name: '需复查 0' }).waitFor();
  await overview.getByText('定位任务').first().click();
  await page.locator('.pb-item.sel [data-testid="check-card"]').waitFor();
  archived = true;
  await page.reload();
  await openChecks.waitFor();
  assert.match(await openChecks.innerText(), /只读/);
  assert.equal(await openAnalysis.count(), 0);
  await openChecks.click();
  await overview.getByText('只读').waitFor();
  assert.equal(await overview.getByRole('button', { name: /记录核查|编辑记录/ }).count(), 0);
  assert.match(await overview.getByTestId('check-record').innerText(), /报告能否按时收到/);
  await traceToggle.click();
  assert.equal(await findingsForTask.count(), 2);
  await overview.getByRole('button', { name: '追溯依据 · 1 个视角' }).click();
  assert.equal(await findingsForTask.count(), 1);
  assert.match(await findingsForTask.innerText(), /缺少支持引文/);
  assert(!(await findingsForTask.innerText()).includes('编造内容'));
  assert.equal(await overview.getByRole('button', { name: /标记完成|重新打开/ }).count(), 0);
  assert.equal(calls, 1);
  archived = false;
  core.saveBoard(db,id,{items,edges:[]});
  await page.reload();
  await openAnalysis.click();
  await run.click();
  await retryButton.click();
  holdRetry = true;
  await compareRetry.getByRole('button',{name:'开始补充分析'}).click();
  await compareRetry.getByRole('button',{name:'停止补充并保留原判断'}).click();
  holdRetry = false;
  await retryButton.click();
  await compareRetry.getByRole('button',{name:'开始补充分析'}).click();
  await compareRetry.getByRole('button',{name:'采用新判断'}).click();
  assert.equal(cancellations,1);
  assert.match(await coverage.innerText(),/尚未重新综合/);
  assert.doesNotMatch(await coverage.innerText(),/摘要却给出/);
  assert.match(await findings.locator('tbody tr').nth(2).innerText(),/如检测缺失/);
  const rebuild = coverage.getByRole('button',{name:'重新综合'});
  await rebuild.click();
  assert.match(await coverage.getByRole('alert').innerText(),/冲突/);
  const related = coverage.getByRole('button',{name:/核对前置条件 · S1、S2/});
  await related.press('Enter');
  assert.match(await findings.locator('tr:focus').innerText(),/无法确认产品已上线/);
  await findings.getByRole('button',{name:'返回复核提示'}).press('Enter');
  assert(await related.evaluate(el => el === document.activeElement));
  await related.click();
  await findings.locator('tbody tr').first().getByRole('button',{name:'单独补充分析'}).click();
  await compareRetry.getByRole('button',{name:'开始补充分析'}).click();
  await compareRetry.getByRole('button',{name:'采用新判断'}).click();
  assert.equal(await coverage.getByRole('alert').count(),0);
  assert.match(await findings.locator('tbody tr').first().innerText(),/实际日期待核对/);
  await rebuild.click();
  await coverage.getByRole('button',{name:'放弃草稿'}).waitFor();
  assert(await page.getByTestId('lattice-apply').isDisabled());
  await coverage.getByRole('button',{name:'放弃草稿'}).click();
  await rebuild.click();
  await coverage.getByRole('button',{name:/失败预演 · 1 支持/}).click();
  await findings.getByRole('button',{name:'返回综合判断'}).click();
  await coverage.getByRole('button',{name:'采用综合判断'}).click();
  assert.match(await coverage.innerText(),/报告延期可能影响排期/);
  await page.getByTestId('lattice-apply').click();
  await waitCount(4);
  const amended = JSON.parse(core.getBoard(db,id).items.find(i => i.meta?.latticeSnapshot).meta.latticeSnapshot).report;
  assert.equal(amended.summary,'报告延期可能影响排期。');
  assert.equal(amended.resynthesized,true);
  assert.match(amended.rows[2].judgment,/如检测缺失/);
  assert.equal(amended.rows[1].judgment,'存在调整排期的可能');
  core.saveBoard(db, id, {items:[{...items[0],text:'旧报价80元。'+'核对交付要求。'.repeat(115)+'甲报价120元，乙报价80元，含安装费。甲库存80件。甲预算15万元。'}, {...items[1],text:'丙报价90元，运费另计。丁报价50元/件。乙库存40件。乙预算20万元。'}],edges:[{id:'base-link',from:'n0',to:'n1',kind:'relation'}]});
  await page.reload();
  await filterRelations.click();
  assert.equal(await filterRelations.getAttribute('aria-pressed'), 'true');
  await openAnalysis.click();
  await page.getByRole('button', { name: /普通分析/ }).click();
  assert.equal(await page.getByTestId('lens-matches').count(), 0);
  const material = page.locator('.lattice article').getByRole('checkbox').first();
  await material.check();
  await page.locator('.lattice article').getByRole('checkbox').nth(1).check();
  await page.getByRole('button', { name: /思维格栅交叉分析/ }).click();
  assert(await material.isChecked());
  await page.getByRole('button', { name: /普通分析/ }).click();
  await page.getByRole('button', { name:'开始普通分析' }).click();
  const map = page.getByTestId('analysis-map');
  await map.waitFor();
  assert.equal(await map.getByTestId('metric-chart').first().getByRole('button').count(), 3);
  const checkJump = async () => {
    const bar = map.getByTestId('metric-chart').first().getByRole('button').nth(1);
    await bar.press('Enter');
    const mark = page.locator('.lg-metric-hit:focus');
    assert.equal(await mark.innerText(), '80元');
    assert(await mark.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      const area = el.closest('.modal-body').getBoundingClientRect();
      return el.previousSibling.textContent.endsWith('乙报价') &&
        bounds.top >= area.top && bounds.bottom <= area.bottom;
    }));
    await backToCitation(bar);
  };
  await page.setViewportSize({width:420,height:760});
  await checkJump();
  const priceChart = map.getByTestId('metric-chart').first();
  const pick = priceChart.getByRole('checkbox');
  const pair = priceChart.getByTestId('metric-pair');
  const beforePair = calls;
  assert.equal(await pair.count(),0);
  assert.deepEqual(await priceChart.locator('.am-hint').allTextContents(),['全部数值 · 条件归属待核对']);
  assert.equal(await priceChart.getByRole('checkbox',{name:/条件归属待核对/}).count(),3);
  assert.equal(await priceChart.getByRole('button',{name:/条件归属待核对/}).count(),3);
  assert(await priceChart.locator('.am-value').evaluateAll(rows=>rows.every(el=>el.scrollWidth<=el.clientWidth+1)));
  assert.equal(await map.getByTestId('metric-chart').nth(1).locator('.am-hint').count(),0);
  if (process.env.PAIR_CAPTURE) await priceChart.screenshot({path:process.env.PAIR_CAPTURE+'-before.png'});
  await pick.first().press('Space');
  await pick.nth(1).press('Space');
  await pair.waitFor();
  assert(await pair.evaluate(el=>document.activeElement===el));
  assert.match(await pair.innerText(),/同一来源的两处记录/);
  assert.deepEqual(await pair.locator('mark').allTextContents(),['120元','80元']);
  assert(await pick.last().isDisabled());
  assert(await pair.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert(await pair.locator('.am-excerpts').evaluate(el=>el.children[1].offsetTop>el.children[0].offsetTop));
  assert.deepEqual(await pair.locator('.am-terms').allTextContents(),['归属待核对 · 含安装费','归属待核对 · 含安装费']);
  for (const [i,amount] of ['120元','80元'].entries()) {
    const btn = pair.getByRole('button').nth(i);
    await btn.press('Enter');
    assert.equal(await page.locator('.lg-metric-hit:focus').innerText(),amount);
    await backToCitation(btn);
  }
  await pick.first().uncheck();
  assert.equal(await pair.count(),0);
  await pick.last().check();
  assert.match(await pair.innerText(),/不同资料编号/);
  assert.match(await pair.innerText(),/适用范围不明确/);
  assert.doesNotMatch(await pair.innerText(),/限定词不同/);
  assert.deepEqual(await pair.locator('.am-terms').allTextContents(),['归属待核对 · 含安装费','归属待核对 · 运费另计']);
  assert.deepEqual(await pair.locator('mark').allTextContents(),['80元','90元']);
  if (process.env.PAIR_CAPTURE) await priceChart.screenshot({path:process.env.PAIR_CAPTURE+'-compact.png'});
  await page.setViewportSize({width:1320,height:860});
  assert(await pair.locator('.am-excerpts').evaluate(el=>el.children[1].offsetTop===el.children[0].offsetTop));
  if (process.env.PAIR_CAPTURE) await priceChart.screenshot({path:process.env.PAIR_CAPTURE+'-wide.png'});
  await pair.getByRole('button').last().press('Enter');
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(),'90元');
  await backToCitation(pair.getByRole('button').last());
  await priceChart.getByRole('button',{name:'清空选择'}).press('Enter');
  await priceChart.locator('input:focus').waitFor();
  assert(await pick.first().evaluate(el=>el===document.activeElement));
  assert.equal(await pair.count(),0);
  assert.equal(calls,beforePair);
  await page.setViewportSize({width:420,height:760});
  const notes = map.getByTestId('metric-notes');
  await notes.locator('summary').click();
  assert.match(await notes.innerText(), /含计价基准.*50元\/件/);
  await notes.getByRole('button').click();
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(), '报价50元');
  await backToCitation(notes.getByRole('button'));
  await map.getByRole('button', {name:/同指标.*丙报价/}).click();
  assert.match(await map.locator('.am-tree strong').innerText(), /丙报价/);
  await map.getByRole('button', {name:/同指标.*甲报价/}).click();
  await map.getByRole('button', {name:/共用 S1.*乙报价/}).click();
  assert.match(await map.locator('.am-tree strong').innerText(), /乙报价/);
  await map.locator('.am-node .lg-link').click();
  await backToCitation(map.locator('.am-node .lg-link'));
  await page.setViewportSize({width:420,height:760});
  assert(await map.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await page.setViewportSize({width:1320,height:860});
  if (process.env.MAP_CAPTURE) await map.screenshot({path:process.env.MAP_CAPTURE});
  await page.getByTestId('lattice-apply').click();
  await waitCount(3);
  assert.equal(await filterAll.getAttribute('aria-pressed'), 'true');
  assert.equal(await sourceLines.count(), 2);
  const metricCard = page.locator('[data-lattice]').first();
  const mini = metricCard.getByTestId('card-metrics');
  const miniBars = mini.locator('.pb-read');
  await mini.waitFor();
  const groupMenu = mini.getByRole('combobox', {name:'切换对照指标'});
  assert.equal(await groupMenu.locator('option').count(), 3);
  const brief = metricCard.locator('.pb-brief > span');
  assert(await brief.evaluate(el => el.clientHeight < el.scrollHeight));
  await metricCard.getByRole('button', { name:'展开摘要' }).press('Enter');
  assert(await brief.evaluate(el => el.clientHeight >= el.scrollHeight - 1 && el.innerText.endsWith('请在签字前复核。')));
  await metricCard.getByRole('button', { name:'收起摘要' }).click();
  assert(await brief.evaluate(el => el.clientHeight < el.scrollHeight));
  assert.equal(await miniBars.count(), 3);
  assert.deepEqual(await mini.locator('.am-hint').allTextContents(),['全部数值 · 条件归属待核对']);
  if (process.env.PAIR_CAPTURE) await mini.screenshot({path:process.env.PAIR_CAPTURE+'-mini.png'});
  assert.doesNotMatch(await mini.innerText(), /50元/);
  assert.deepEqual(await miniBars.locator('i').evaluateAll(bars => bars.map(bar => Math.round(parseFloat(bar.style.width)))), [100,67,75]);
  for (const zoom of ['缩小','放大']) {
    await page.locator('.pb-tool[title="' + zoom + '"]').click();
    assert(await mini.evaluate(el => {
      const pane = el.closest('.pb-derived-body');
      return el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().bottom <= pane.getBoundingClientRect().bottom + 1;
    }));
  }
  const highlight = page.locator('[data-visual-source]');
  const origin = page.locator('[data-visual-origin]');
  const cardPositions = () => page.locator('.pb-item').evaluateAll(els=>els.map(el=>[el.dataset.item,el.style.top,el.style.left]));
  const fixedPositions = await cardPositions();
  await miniBars.first().hover();
  await highlight.waitFor();
  assert.equal(await highlight.getAttribute('data-visual-source'),'S1');
  assert.equal(await origin.getAttribute('data-item'),'n0');
  assert.match(await origin.getByTestId('trace-source').innerText(),/S1 · 数值来源/);
  assert.equal(await highlight.locator('.pb-edge-line').evaluate(el=>getComputedStyle(el).strokeWidth),'4px');
  assert.match(await page.getByTestId('visual-source-hint').innerText(),/便签 · 甲报价120元/);
  if (process.env.VISUAL_CAPTURE) await page.screenshot({path:process.env.VISUAL_CAPTURE});
  await page.mouse.move(1,1);
  await highlight.waitFor({state:'detached'});
  await filterRelations.click();
  assert.equal(await sourceLines.count(),0);
  await miniBars.nth(2).focus();
  await highlight.waitFor();
  assert.equal(await highlight.getAttribute('data-visual-source'),'S2');
  assert.equal(await origin.getAttribute('data-item'),'n1');
  assert.match(await page.getByTestId('visual-source-hint').innerText(),/便签 · 丙报价90元/);
  assert.equal(await sourceLines.count(),1);
  await page.keyboard.press('Escape');
  assert.equal(await highlight.count(),0);
  assert.equal(await page.getByTestId('visual-source-hint').count(),0);
  assert.equal(await sourceLines.count(),0);
  assert.equal(await filterRelations.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await cardPositions(),fixedPositions);
  await filterAll.click();
  await groupMenu.press('2');
  assert.equal(await groupMenu.inputValue(), '库存 · 件');
  assert.match(await metricCard.locator('.pb-insight-row').first().innerText(), /甲库存80件/);
  assert(await groupMenu.evaluate(el => document.activeElement === el));
  assert.deepEqual(await miniBars.locator('i').evaluateAll(bars => bars.map(bar => parseFloat(bar.style.width))), [100,50]);
  const locateStock = mini.getByRole('button',{name:/定位来源卡 · S2 · 乙库存/});
  const backChart = page.getByRole('button',{name:'返回图表'});
  await locateStock.focus();
  const chartStart = await cameraBefore();
  const chartScroll = await cardBody.evaluate(el=>el.scrollTop);
  const chartSel = await selectedIds();
  const saveCount = savedViews.length;
  if (process.env.LOCATE_CAPTURE) await page.screenshot({path:process.env.LOCATE_CAPTURE});
  await locateStock.press('Enter');
  await backChart.waitFor();
  assert(await backChart.evaluate(el=>el===document.activeElement));
  assert.equal(await page.locator('[data-text-located]').getAttribute('data-item'),'n1');
  assert.notEqual(await cameraBefore(),chartStart);
  assert.match(await page.locator('.pb-chart-return').innerText(),/S2 · 乙库存40件/);
  for (let i=0;i<100 && savedViews.length===saveCount;i++) await new Promise(resolve=>setTimeout(resolve,25));
  assert(savedViews.length>saveCount);
  assert.equal(chartStart,await page.evaluate(v=>{
    const el=document.createElement('div');
    el.style.transform='translate('+v.x+'px, '+v.y+'px) scale('+v.zoom+')';
    return el.style.transform;
  },savedViews.at(-1)));
  await page.keyboard.press('Escape');
  await backChart.waitFor({state:'detached'});
  assert.equal(await cameraBefore(),chartStart);
  assert.equal(await groupMenu.inputValue(),'库存 · 件');
  assert.equal(await cardBody.evaluate(el=>el.scrollTop),chartScroll);
  assert.deepEqual(await selectedIds(),chartSel);
  assert.deepEqual(await cardPositions(),fixedPositions);
  assert(await locateStock.evaluate(el=>el===document.activeElement));
  await groupMenu.selectOption('预算 · 万元');
  await insight.getByRole('button', {name:/追溯连线 · 乙预算/}).click();
  assert.match(await traceStatus.innerText(), /支持 1 · 反向 0 · 未引用 1/);
  assert.equal(await page.locator('[data-edge-kind="relation"]').count(), 0);
  await page.getByTestId('board-toolbar').getByRole('button', {name:'退出追溯'}).click();
  assert.equal(await page.locator('[data-edge-kind="relation"]').count(), 1);
  await cardBody.evaluate(el => { el.scrollTop = 0; });
  assert.deepEqual(await miniBars.locator('i').evaluateAll(bars => bars.map(bar => parseFloat(bar.style.width))), [75,100]);
  const ordinaryToggle = metricCard.getByTestId('card-toggle-collapse');
  await ordinaryToggle.click();
  assert.equal(await mini.count(), 0);
  assert.match(await metricCard.innerText(), /两份报价待核对/);
  await ordinaryToggle.click();
  await mini.waitFor();
  assert.equal(await groupMenu.inputValue(), '预算 · 万元');
  assert.match(await metricCard.locator('.pb-insight-row').first().innerText(), /甲预算15万元/);
  assert.equal(await metricCard.locator('.pb-insight-row').count(), 8);
  if (process.env.CARD_CAPTURE) await metricCard.screenshot({ path:process.env.CARD_CAPTURE });
  await miniBars.nth(1).press('Enter');
  const focusedBar = map.locator('[data-metric]:focus');
  assert.match(await focusedBar.innerText(), /乙预算20万元/);
  await focusedBar.press('Enter');
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(), '20万元');
  await page.keyboard.press('Escape');
  await page.reload();
  await mini.waitFor();
  assert.equal(await groupMenu.inputValue(), '报价 · 元');
  await page.getByTestId('lattice-history').click();
  await map.getByTestId('metric-chart').first().waitFor();
  await map.getByTestId('metric-notes').waitFor();
  await checkJump();
  assert.equal(await page.locator('.lg-findings').count(), 0);
  await page.keyboard.press('Escape');
  await sourceLines.first().dispatchEvent('mousedown');
  assert.match(await page.getByTestId('source-usage').innerText(), /支持引文/);
  await page.getByTestId('link-locate').click();
  await page.getByTestId('return-analysis').click();
  const relation = page.locator('[data-edge-kind="relation"]');
  await relation.dispatchEvent('mousedown');
  await page.getByTestId('board-delete').waitFor();
  await page.getByTestId('edge-filter-synthesis').click();
  assert.equal(await page.getByTestId('board-delete').count(), 0);
  await page.keyboard.press('Delete');
  await filterAll.click();
  assert.equal(await relation.count(), 1);
  skin = 'clue';
  await page.reload();
  const threadFilter = page.getByLabel('筛选连线');
  await threadFilter.selectOption('relation');
  assert.equal(await sourceLines.count(), 0);
  assert.match(await page.getByTestId('edge-filter-count').innerText(), /1 \/ 3/);
  await threadFilter.selectOption('all');
  assert.equal(await sourceLines.count(), 2);
  skin = 'standard';
  await page.reload();
  await filterAll.waitFor();
  for (let remaining = 2; remaining >= 0; remaining--) {
    await page.getByTestId('board-edge').first().dispatchEvent('mousedown');
    await page.getByTestId('board-delete').click();
    assert.equal(await page.getByTestId('board-edge').count(), remaining);
  }
  assert.equal(await filterAll.count(), 0);
  await miniBars.first().focus();
  assert.equal(await mini.locator('.pb-chart-locate').count(),0);
  assert.equal(await highlight.count(),0);
  assert.equal(await origin.count(),0);
  await page.getByTestId('board-undo').click();
  assert.equal(await filterAll.getAttribute('aria-pressed'), 'true');
  const beforeUpdate = core.getBoard(db, id);
  core.saveBoard(db, id, { items: beforeUpdate.items.map(it => it.id === 'n0' ? { ...it, text: '更新后甲报价120元，甲库存80件，甲库存80件。' } : it), edges: beforeUpdate.edges });
  await page.reload();
  await metricCard.getByTestId('card-recompute-stale').waitFor();
  assert.equal(await mini.count(), 0);
  assert.equal(await traceButtons.count(), 0);
  const impactCalls = calls;
  const impact = page.getByTestId('source-impact');
  await page.getByTestId('lattice-history').click();
  await impact.locator('summary:focus').waitFor({timeout:4000});
  assert.equal(await impact.locator('.lg-quote-status').count(),0);
  await impact.getByRole('button',{name:/允许本次在本机比对 S1/}).click();
  assert.deepEqual(await impact.locator('.lg-quote-status').allTextContents(),['引文位置已变','当前未找到原句','当前有多处相同引文','当前未找到原句']);
  assert.match(await impact.innerText(),/4 条相关判断 · 3 条重点关注/);
  assert.match(await impact.innerText(),/甲预算15万元/);
  assert.doesNotMatch(await impact.innerText(),/乙预算20万元|丙报价90元/);
  if (process.env.PAIR_CAPTURE) await impact.screenshot({path:process.env.PAIR_CAPTURE+'-impact.png'});
  await page.setViewportSize({width:420,height:820});
  assert(await impact.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.equal(await impact.locator('.lg-impact-row .lg-impact-proof .lg-quote-status').count(),4);
  assert.equal((await impact.innerText()).match(/甲报价120元/g)?.length,1);
  if (process.env.PAIR_CAPTURE) await impact.screenshot({path:process.env.PAIR_CAPTURE+'-small.png'});
  await page.setViewportSize({width:1320,height:860});
  await impact.getByLabel('预算与费用').uncheck();
  assert.doesNotMatch(await impact.locator('summary').innerText(),/重点关注/);
  await impact.getByRole('button',{name:/查看历史原文/}).press('Enter');
  await page.locator('.lg-report > details[open]').getByTestId('snapshot-caution').waitFor({timeout:4000});
  await page.keyboard.press('Escape');
  await page.reload();
  await page.getByTestId('lattice-history').click();
  assert.equal(await impact.locator('.lg-quote-status').count(),0);
  assert(!await impact.getByLabel('预算与费用').isChecked());
  await impact.getByLabel('预算与费用').check();
  await page.keyboard.press('Escape');
  assert.equal(calls,impactCalls);
  // Change only two independent metrics in the same sensitive note.
  core.saveBoard(db,id,{items:beforeUpdate.items.map(it=>it.id==='n0' ?
    {...it,text:it.text.replace('甲预算15万元','甲预算16.25万元').replace('甲库存80件','甲库存72件')} : it),edges:beforeUpdate.edges});
  await page.reload();
  await page.getByTestId('lattice-history').click();
  const changes = impact.getByTestId('metric-change');
  assert.equal(await changes.count(),0);
  assert.doesNotMatch(await impact.innerText(),/16.25万元|72件/);
  await impact.getByRole('button',{name:/允许本次在本机比对 S1/}).press('Enter');
  assert.deepEqual(await changes.locator('figcaption').allTextContents(),['库存 · 件变化 −8件','预算 · 万元变化 +1.25万元']);
  assert.deepEqual(await changes.locator('div b').allTextContents(),['80件','72件','15万元','16.25万元']);
  assert.deepEqual(await changes.locator('i').evaluateAll(bars=>bars.map(el=>Math.round(parseFloat(el.style.width)))),[100,90,92,100]);
  assert.match(await impact.innerText(),/仅含 S1 可比引文/);
  await page.setViewportSize({width:420,height:840});
  assert(await impact.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert(await changes.evaluateAll(els=>els.every(el=>el.scrollWidth<=el.clientWidth+1)));
  assert(await changes.evaluateAll(els=>els.every(el=>{
    const [a,b]=el.querySelectorAll('[aria-hidden=true]');
    return a.clientWidth>0 && a.clientWidth===b.clientWidth;
  })));
  const rule80 = impact.getByTestId('budget-limit');
  await rule80.getByRole('button',{name:'设置预算上限'}).click({timeout:4000});
  const limit80 = rule80.getByRole('textbox',{name:/甲预算上限/});
  await limit80.fill('-2');
  await limit80.press('Enter');
  await rule80.getByRole('alert').waitFor({timeout:3000});
  assert(await rule80.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await limit80.fill('16');
  await limit80.press('Enter');
  await rule80.getByText('本次超出上限 0.25万元').waitFor({timeout:3000});
  if (process.env.PAIR_CAPTURE) {
    await page.setViewportSize({width:420,height:1280});
    await impact.screenshot({path:process.env.PAIR_CAPTURE+'-changes.png'});
  }
  await impact.getByRole('button',{name:'撤销本次比对 S1'}).press('Enter');
  await changes.first().waitFor({state:"detached",timeout:3000});
  assert.equal(await changes.count(),0);
  assert.doesNotMatch(await impact.innerText(),/16.25万元|72件/);
  await impact.getByRole('button',{name:/允许本次在本机比对 S1/}).press('Enter');
  await changes.nth(1).waitFor({state:"visible",timeout:3000});
  assert.equal(await changes.count(),2);
  await rule80.getByText('本次超出上限 0.25万元').waitFor({timeout:3000});
  await rule80.getByRole('button',{name:'修改预算上限'}).click();
  await limit80.fill('14');
  await rule80.getByRole('button',{name:'保存上限'}).click();
  await rule80.getByText('仍超出上限 2.25万元').waitFor({timeout:3000});
  await rule80.getByRole('button',{name:'修改预算上限'}).click();
  await rule80.getByRole('button',{name:'移除上限'}).click();
  await rule80.getByRole('button',{name:'设置预算上限'}).waitFor({timeout:3000});
  await page.keyboard.press('Escape');
  await page.getByTestId('lattice-history').click();
  assert.equal(await changes.count(),0);
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:1320,height:860});
  assert.equal(calls,impactCalls);
  const sharedBoard = core.getBoard(db,id);
  const sharedCard = sharedBoard.items.find(it=>it.meta?.latticeSnapshot);
  const snapshot77 = JSON.parse(sharedCard.meta.latticeSnapshot);
  const sharedRows = snapshot77.report.rows;
  sharedRows.find(r=>r.judgment==='甲预算15万元').counterCitations=sharedRows.find(r=>r.judgment==='甲库存80件').citations;
  sharedCard.meta.latticeSnapshot=JSON.stringify(snapshot77);
  core.saveBoard(db,id,{items:sharedBoard.items,edges:sharedBoard.edges});
  await page.reload();
  await page.getByTestId('lattice-history').click();
  await impact.getByRole('button',{name:/允许本次在本机比对 S1/}).press('Enter');
  assert.equal(await changes.count(),2);
  await changes.first().getByRole('button',{name:/判断/}).press('Enter',{timeout:4000});
  assert.match(await impact.locator('.lg-impact-row:focus').innerText(),/甲预算15万元/);
  await impact.getByRole('button',{name:'查看同一引文的变化图'}).press('Enter');
  assert.match(await impact.locator('.lg-impact-row:focus').innerText(),/甲库存80件/);
  await page.keyboard.press('Escape');
  assert.equal(calls,impactCalls);
  {
    const schedule81 = ['甲合同交付日为2026年12月30日','乙发货日2026-12-30'];
    const scheduleCard = {...items[0],text:schedule81.join('。')};
    core.saveBoard(db,id,{items:[scheduleCard],edges:[]});
    const dateInput={ids:['n0'],question:'',mode:'ordinary',include:['S1'],confirmed:['S1'],grant:true};
    const datePreview=core.previewLattice(db,null,id,dateInput,config);
    const dateReport=await core.runLattice(db,null,id,{...dateInput,hash:datePreview.hash},config,async()=>
      JSON.stringify({summary:'核对两项排期。',rows:schedule81.map(quote=>({category:'时间',judgment:quote,ref:'S1',quote}))}));
    const dateBoard=core.addReport(core.getBoard(db,id),dateReport.report,()=> 'date81');
    dateBoard.items.find(i=>i.id==='n0').text='甲合同交付日为2027年1月2日。乙发货日2026-12-28';
    core.saveBoard(db,id,dateBoard);
    await page.reload();
    await page.getByTestId('lattice-history').click();
    const dateChanges=impact.getByTestId('date-change');
    assert.doesNotMatch(await impact.innerText(),/2027年|2026-12-28/);
    await impact.getByRole('button',{name:/允许本次在本机比对 S1/}).press('Enter',{timeout:4000});
    assert.deepEqual(await dateChanges.locator('b').allTextContents(),['推迟 3 个自然日','提前 2 个自然日']);
    assert.deepEqual(await dateChanges.locator('time').allTextContents(),['2026年12月30日','2027年1月2日','2026-12-30','2026-12-28']);
    await page.setViewportSize({width:420,height:940});
    assert(await impact.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    const dateLabels=impact.locator('.lg-review-date');
    assert.equal(await dateLabels.count(),2);
    assert(await dateLabels.evaluateAll(els=>els.every(el=>el.getClientRects().length===1 && el.scrollWidth<=el.clientWidth+1)));
    if (process.env.PAIR_CAPTURE) await impact.screenshot({path:process.env.PAIR_CAPTURE+'-dates.png'});
    await impact.getByRole('button',{name:'撤销本次比对 S1'}).press('Enter');
    assert.equal(await dateChanges.count(),0);
    assert.doesNotMatch(await impact.innerText(),/2027年|2026-12-28/);
    await page.keyboard.press('Escape');
    await page.setViewportSize({width:1320,height:860});
    assert.equal(calls,impactCalls);
  }
  // Exercise the actual grid parser, snapshot and scoped links together.
  core.saveBoard(db,id,{items:[{...items[0],text:'原计划周五开售。开售前必须检测。'},
    {...items[1],text:'检测报告尚未交付。销售部称已获豁免。'}],edges:[]});
  const crossInput = {ids:['n0','n1'],question:'',mode:'grid',include:['S1','S2'],confirmed:['S1','S2'],grant:true};
  const crossPreview = core.previewLattice(db,null,id,crossInput,config);
  const cross = await core.runLattice(db,null,id,{...crossInput,hash:crossPreview.hash},config,async () =>
    JSON.stringify({rows:[
      {model:'dependency', judgment:'开售条件仍待复核', ref:'S1',quote:'开售前必须检测',
        extraSupport:[{ref:'S2',quote:'检测报告尚未交付'}],extraCounter:[{ref:'S2',quote:'销售部称已获豁免'}]},
      {model:'alternatives', judgment:'需要核对原计划',ref:'S1',quote:'原计划周五开售'},
      {model:'premortem', judgment:'应核实豁免授权',ref:'S2',quote:'销售部称已获豁免'},
    ]}));
  let crossEdge = 0;
  core.saveBoard(db,id,core.addReport(core.getBoard(db,id),cross.report,()=> 'cross-'+crossEdge++));
  await page.reload();
  await traceButtons.first().press('Enter');
  assert.match(await traceStatus.innerText(),/支持 2 · 反向 1 · 未引用 0/);
  await page.getByRole('button',{name:'查看 3 条引文'}).click();
  const crossList = page.locator('.pb-quote-list');
  assert.deepEqual(await crossList.locator('h4').allTextContents(),['S1 · 支持引文（1）','S2 · 支持引文（1）','S2 · 反向引文（1）']);
  await crossList.getByRole('button',{name:'销售部称已获豁免'}).click();
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(),'销售部称已获豁免');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await traceStatus.waitFor({state:'hidden'});
  const milestones = ['计划2026年12月30日交付', '2027-01-03交付延期', '2027-01-04会议已取消', '1月5日已完成验收'];
  core.saveBoard(db, id, { items:[{...items[0], text: milestones.join('。') + '。2月3日内部备注。'}], edges:[] });
  const dateInput = { ids:['n0'], question:'' };
  const datePreview = core.previewLattice(db, null, id, dateInput, config);
  const dated = await core.runLattice(db, null, id, { ...dateInput, hash:datePreview.hash,
    include:['S1'], confirmed:['S1'], mode:'ordinary', grant:true }, config, async () =>
      JSON.stringify({ summary:'交付排期调整，验收年份待确认', rows:milestones.map(quote =>
        ({category:'时间', judgment:quote, quote, ref:'S1'})) }));
  core.saveBoard(db, id, core.addReport(core.getBoard(db, id), dated.report, () => 'time-link'));
  await page.reload();
  const datesCard = page.getByTestId('card-timeline');
  await datesCard.waitFor();
  await page.getByTestId('board-fit').click();
  assert.deepEqual(await datesCard.locator('[data-kind]').allTextContents(), ['计划','延期','取消','实际']);
  assert.match(await datesCard.innerText(), /年份未明/);
  assert.doesNotMatch(await datesCard.innerText(), /2月3日/);
  assert(await datesCard.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  if (process.env.DATES_CAPTURE) await metricCard.screenshot({ path:process.env.DATES_CAPTURE });
  const locateDate = datesCard.locator('.pb-chart-locate').nth(2);
  const dateCamera = await cameraBefore();
  await locateDate.click();
  assert.equal(await page.locator('[data-text-located]').getAttribute('data-item'),'n0');
  await backChart.click();
  assert.equal(await cameraBefore(),dateCamera);
  assert(await locateDate.evaluate(el=>el===document.activeElement));
  await datesCard.locator('.pb-read').nth(2).focus();
  await highlight.waitFor();
  assert.match(await highlight.textContent(),/S1 · 日期/);
  assert.equal(await origin.getAttribute('data-item'),'n0');
  await datesCard.locator('.pb-read').nth(2).press('Enter');
  const dateTarget = page.locator('.lg-event button:focus');
  await dateTarget.waitFor();
  await dateTarget.press('Enter');
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(), '2027-01-04');
  await page.keyboard.press('Escape');
  await ordinaryToggle.click();
  assert.equal(await datesCard.count(), 0);
  await ordinaryToggle.click();
  await metricCard.locator('.pb-derived-kind').click();
  await page.getByTestId('board-delete').click();
  await waitCount(1);
  assert.equal(await datesCard.count(), 0);
  await page.getByTestId('board-undo').click();
  await waitCount(2);
  await datesCard.waitFor();
  await page.reload();
  await datesCard.waitFor();
  const timeBoard = core.getBoard(db, id);
  core.saveBoard(db, id, {items:timeBoard.items.map(it => it.id === 'n0' ? {...it, text:'会议时间待定'} : it), edges:timeBoard.edges});
  await page.reload();
  await metricCard.getByTestId('card-recompute-stale').waitFor();
  assert.equal(await datesCard.count(), 0);
  const mixedQuotes = ['甲预算15万元', '乙预算20万元', '丙预算25万元', '丁预算30万元', '戊预算40万元',
    ...milestones, '2027-01-06已交付', '2027-01-07已签署补充协议'];
  core.saveBoard(db, id, {items:[{...items[0], text:mixedQuotes.join('。')}], edges:[]});
  const mixedPreview = core.previewLattice(db, null, id, dateInput, config);
  const mixed = await core.runLattice(db, null, id, { ...dateInput, hash:mixedPreview.hash,
    include:['S1'], confirmed:['S1'], mode:'ordinary', grant:true }, config, async () =>
      JSON.stringify({ summary:'交付后已签署补充协议，验收年份待核对', rows:mixedQuotes.map((quote, i) =>
        ({category:i < 5 ? '数据' : '时间', judgment:quote, quote, ref:'S1'})) }));
  const baseMixed = core.getBoard(db, id);
  const many = structuredClone(mixed.report);
  const asCitation = quote => ({ref:'S1', quote});
  many.rows[0].citations = mixedQuotes.slice(0,5).map(asCitation);
  many.rows[0].counterCitations = mixedQuotes.slice(5).map(asCitation);
  core.saveBoard(db, id, core.addReport(baseMixed, many, () => 'many-link'));
  await page.setViewportSize({width:420,height:760});
  await page.reload();
  await mini.waitFor();
  await page.getByTestId('board-fit').click();
  await traceButtons.first().press('Enter');
  await traceStatus.waitFor();
  const toolbarSize = () => page.getByTestId('board-toolbar').evaluate(el => [el.clientHeight,el.scrollHeight,el.clientWidth,el.scrollWidth]);
  const [height, contentHeight, width, contentWidth] = await toolbarSize();
  console.log('many quotes',height, contentHeight, width, contentWidth);
  assert(contentHeight <= height + 1 && contentWidth <= width + 1);
  const camera = () => page.locator('.pb-world').evaluate(el => el.style.transform);
  const quotePicker = page.getByRole('button',{name:'查看 11 条引文'});
  const list = page.locator('.pb-quote-list');
  for (const size of [420,1320]) {
    await page.setViewportSize({width:size,height:760});
    await page.getByTestId('board-fit').click();
    const before = await camera();
    await quotePicker.press('Enter');
    assert.equal(await list.locator('section button:focus').innerText(),mixedQuotes[0]);
    assert.deepEqual(await list.locator('h4').allTextContents(),['S1 · 支持引文（5）','S1 · 反向引文（6）']);
    assert(await list.locator('.modal-body').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    const choice = list.getByRole('button',{name:/补充协议/});
    await choice.press('Enter');
    assert.equal(await page.locator('.lg-metric-hit:focus').innerText(),mixedQuotes.at(-1));
    await page.getByRole('button',{name:'返回引文列表'}).click();
    assert(await choice.evaluate(el => el === document.activeElement));
    await page.keyboard.press('Escape');
    assert(await quotePicker.evaluate(el => el === document.activeElement));
    assert.equal(await camera(),before);
  }
  await quotePicker.click();
  await list.locator('section button').first().click();
  await page.getByRole('button',{name:'关闭预览并定位原卡'}).click();
  await list.waitFor({state:'hidden'});
  assert.equal(await page.locator('.modal-mask').count(),0);
  await page.keyboard.press('Escape');
  await traceStatus.waitFor({state:'hidden'});
  await page.setViewportSize({width:1320,height:860});
  core.saveBoard(db, id, baseMixed);
  core.saveBoard(db, id, core.addReport(core.getBoard(db, id), mixed.report, () => 'mixed-link'));
  await page.reload();
  await mini.waitFor();
  await page.getByTestId('board-fit').click();
  const views = metricCard.getByRole('combobox', {name:'切换卡片视图'});
  assert.equal(await views.count(), 1);
  assert.equal(await views.inputValue(), '预算 · 万元');
  await views.press('2');
  await datesCard.waitFor();
  assert(await views.evaluate(el => document.activeElement === el));
  assert.equal(await datesCard.locator('[data-kind]').count(), 4);
  assert.match(await datesCard.innerText(), /2027-01-07/);
  assert.doesNotMatch(await datesCard.innerText(), /2026-12-30/);
  assert.match(await metricCard.locator('.pb-insight-row').first().innerText(), /交付/);
  if (process.env.MIXED_CAPTURE) await metricCard.screenshot({path:process.env.MIXED_CAPTURE + '.compact.png'});
  const expandDates = datesCard.getByRole('button', {name:/展开全部 6 条/});
  await expandDates.press('Enter');
  assert.equal(await datesCard.locator('[data-kind]').count(), 6);
  assert.match(await datesCard.innerText(), /年份未明/);
  if (process.env.MIXED_CAPTURE) await metricCard.screenshot({path:process.env.MIXED_CAPTURE});
  const expandedLocate = datesCard.getByRole('button',{name:/定位来源卡.*补充协议/});
  await expandedLocate.focus();
  await cardBody.evaluate(el=>{el.scrollTop=65;});
  const expandedScroll = await cardBody.evaluate(el=>el.scrollTop);
  assert(expandedScroll>0);
  await expandedLocate.press('Enter');
  await backChart.waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await datesCard.locator('[data-kind]').count(),6);
  assert.equal(await cardBody.evaluate(el=>el.scrollTop),expandedScroll);
  assert(await expandedLocate.evaluate(el=>el===document.activeElement));
  await datesCard.locator('.pb-read').filter({hasText:/补充协议/}).press('Enter');
  await dateTarget.press('Enter');
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(), '2027-01-07');
  await page.keyboard.press('Escape');
  await views.press('1');
  await mini.waitFor();
  assert(await views.evaluate(el => document.activeElement === el));
  assert.equal(await mini.locator('i').count(), 4);
  const ratios = () => mini.locator('i').evaluateAll(bars => bars.map(el => parseFloat(el.style.width)));
  assert.deepEqual(await ratios(), [37.5, 50, 62.5, 75]);
  await mini.getByRole('button', {name:/展开全部 5 项/}).click();
  assert.deepEqual(await ratios(), [37.5, 50, 62.5, 75, 100]);
  assert.equal(await mini.locator('i').count(), 5);
  await mini.locator('.pb-read').filter({hasText:/戊预算/}).press('Enter');
  await focusedBar.press('Enter');
  assert.equal(await page.locator('.lg-metric-hit:focus').innerText(), '40万元');
  await page.keyboard.press('Escape');
  await views.press('2');
  await datesCard.waitFor();
  assert.equal(await datesCard.locator('[data-kind]').count(), 4);
  await ordinaryToggle.click();
  await ordinaryToggle.click();
  await datesCard.waitFor();
  const mixedBoard = core.getBoard(db, id);
  core.saveBoard(db, id, {items:mixedBoard.items.map(it => it.id === 'n0' ? {...it, text:'更新'} : it), edges:mixedBoard.edges});
  await page.reload();
  await metricCard.getByTestId('card-recompute-stale').waitFor();
  assert.equal(await views.count(), 0);
  assert.equal(await mini.count(), 0);
  assert.equal(await datesCard.count(), 0);
  // Same filename, different folders. The second source is far outside the initial viewport.
  core.saveBoard(db,id,{items:[],edges:[]});
  for (const fid of [82,83]) {
    const name = '区域预算.txt';
    db.run("UPDATE files SET text_status='ok',name=?,path=? WHERE id=?",[name,path.join(dir,'区域'+fid,name),fid]);
  }
  const fileCards = core.addFilesToProject(db,id,[82,83]);
  const amounts = ['甲预算15万元','华东区域第二批采购项目乙预算20.50 万元','甲完成率88.6％','乙完成率90%'];
  const budgets = {get:fid=>({text:amounts[fid-82]+'。'+amounts[fid-80]})};
  batchContent=budgets;
  const budgetQuery = {ids:fileCards.itemIds,question:''};
  const budgetPreview = core.previewLattice(db,budgets,id,budgetQuery,config);
  const budgetRun = await core.runLattice(db,budgets,id,{...budgetQuery,hash:budgetPreview.hash,
    include:['S1','S2'],confirmed:['S1','S2'],mode:'ordinary',grant:true},config, async () =>
      JSON.stringify({summary:'预算金额有差异',rows:amounts.map((quote,i)=>
        ({category:'数据',judgment:quote,quote,ref:'S'+(i%2+1)}))}));
  const remoteBoard = core.addReport(core.getBoard(db,id),budgetRun.report,()=>crypto.randomUUID());
  core.saveBoard(db,id,{...remoteBoard,items:remoteBoard.items.map(it=>({...it,x:it.fileId ? -4500-it.fileId*10 : 0,y:0})),
    viewport:{x:12,y:20,zoom:0.9}});
  await page.setViewportSize({width:420,height:760});
  await page.reload();
  const remoteLocate = mini.getByRole('button',{name:/定位来源卡 · S2/});
  await remoteLocate.waitFor();
  const moreTools = page.getByTestId('board-more-tools');
  await moreTools.waitFor();
  assert.equal(await moreTools.getAttribute('aria-expanded'),'false');
  assert(await openAnalysis.isVisible());
  assert(await page.getByTestId('board-add-files').isVisible());
  assert(await page.getByTestId('board-fit').isVisible());
  assert(await textState.isVisible());
  assert.match(await page.getByTestId('board-status').innerText(),/自动布局|手动布局/);
  const compactHeight = await canvasTop();
  console.log('420px toolbar',await toolbarSize(),'canvas top',compactHeight);
  assert(compactHeight<=225);
  const checkAmounts = async (area,expected) => {
    const values = area.locator('.metric-amount');
    assert.deepEqual(await values.allTextContents(),expected);
    assert(await values.evaluateAll(nodes=>nodes.every(el=>{
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set([...range.getClientRects()].map(r=>Math.round(r.y))).size===1;
    })));
    assert(await area.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.doesNotMatch(await area.innerText(),/正文摘要/);
  };
  await checkAmounts(mini,['15万元','20.50 万元']);
  assert.match(await mini.innerText(),/华东区域第二批采购项目乙预算/);
  assert.deepEqual(await ratios(),[15/20.5*100,100].map(n=>Number(n.toPrecision(6))));
  if (process.env.TOOLS_CAPTURE) await page.screenshot({path:process.env.TOOLS_CAPTURE});
  await groupMenu.selectOption('完成率 · %');
  await checkAmounts(mini,['88.6％','90%']);
  await groupMenu.selectOption('预算 · 万元');
  await miniBars.nth(1).press('Enter');
  await focusedBar.waitFor();
  await checkAmounts(map.getByTestId('metric-chart').first(),['15万元','20.50 万元']);
  await focusedBar.press('Enter');
  assert.equal(await page.locator('.lg-metric-hit:focus').textContent(),'20.50 万元');
  await page.keyboard.press('Escape');
  await moreTools.press('Enter');
  assert.equal(await moreTools.getAttribute('aria-expanded'),'true');
  await page.keyboard.press('Tab');
  assert(await page.getByTestId('lattice-auto').evaluate(el=>el===document.activeElement));
  await filterRelations.press('Space');
  await page.getByTestId('board-focus-chain').press('Enter');
  await page.getByTestId('tool-hand').press('Enter');
  await page.keyboard.press('Escape');
  assert(await moreTools.evaluate(el=>el===document.activeElement));
  assert.equal(await moreTools.getAttribute('aria-expanded'),'false');
  assert.match(await toolbar.innerText(),/显示 0 \/ 2 条连线/);
  await toolbar.getByRole('button',{name:'平移 · 退出'}).click();
  await toolbar.getByRole('button',{name:'链路聚焦 · 退出'}).click();
  await toolbar.getByRole('button',{name:'仅关联线 · 显示全部'}).press('Enter');
  assert(await moreTools.evaluate(el=>el===document.activeElement));
  assert.equal(await sourceLines.count(),2);
  assert.equal(await canvasTop(),compactHeight);
  assert(await toolbar.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await metricCard.locator('.pb-derived-kind').click();
  assert.match(await openAnalysis.innerText(),/已选 1 张/);
  assert.equal(await canvasTop(),compactHeight);
  await page.keyboard.press('Escape');
  assert.match(await openAnalysis.innerText(),/整板 3 张/);
  const remoteView = await cameraBefore();
  assert.match(await remoteLocate.getAttribute('title'),/区域预算.txt · 区域83/);
  const otherLocate = mini.getByRole('button',{name:/定位来源卡 · S1/});
  await otherLocate.focus();
  assert.match(await page.getByTestId('visual-source-hint').innerText(),/区域预算.txt · 区域82/);
  await otherLocate.press('Enter');
  await backChart.waitFor();
  assert(await page.locator('[data-text-located]').evaluate(el=>{
    const r=el.getBoundingClientRect();
    return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('[data-item]')===el;
  }));
  await backChart.press('Enter');
  await remoteLocate.click();
  await backChart.waitFor();
  assert.equal(await page.locator('[data-text-located]').getAttribute('data-item'),fileCards.itemIds[1]);
  assert.match(await page.locator('.pb-chart-return').innerText(),/区域预算.txt · 区域83/);
  if (process.env.REMOTE_CAPTURE) await page.screenshot({path:process.env.REMOTE_CAPTURE});
  assert(await page.locator('.pb-chart-return').evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
  assert(await page.locator('[data-text-located]').evaluate(el=>{
    const r=el.getBoundingClientRect(), c=el.closest('[data-testid=board-canvas]').getBoundingClientRect();
    return Math.abs(r.x+r.width/2-c.x-c.width/2)<3;
  }));
  await backChart.click();
  assert.equal(await cameraBefore(),remoteView);
  assert(await remoteLocate.evaluate(el=>el===document.activeElement));
  await page.setViewportSize({width:1320,height:860});
  await moreTools.waitFor({state:'detached'});
  assert(await filterAll.isVisible());
  assert(await page.getByTestId('tool-note').isVisible());
  await page.setViewportSize({width:420,height:760});
  closed=true;
  await page.reload();
  await moreTools.waitFor();
  assert(await page.getByTestId('clue-read-only').isVisible());
  await moreTools.click();
  assert(await filterAll.isVisible());
  assert.equal(await page.getByTestId('board-add-files').count(),0);
  assert.equal(await openAnalysis.count(),0);
  assert.equal(await page.getByTestId('tool-note').count(),0);
  assert.deepEqual(errors, []);
  console.log('PASS: cloud review, matrix, source links, autosave and undo');
  db.close();
} finally {
  await browser?.close();
  rmSync(dir, { recursive: true, force: true });
}
