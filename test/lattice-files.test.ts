import { metricOverview } from '../src/core/analysis-metrics';
import { addReport, analysisLink } from '../src/core/lattice';
import { verifyCitations } from '../src/core/lattice-evidence';

import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { demoLibrary } from './kbhelpers';
import { getBoard, createProject, addFilesToProject } from '../src/core/projects';
import { runLattice, reviewLens, previewLattice, latticeRequest } from '../src/core/lattice-service';

it('keeps file coverage and consent consistent across both analysis modes', async () => {
  const { store, content, root, rescan, file } = await demoLibrary();
  const docs = {
    '长.txt': '开头报价120元。' + '13812345678。'.repeat(150) + '末尾有修订',
    '短.txt': '联系方式 test@example.org',
    '空.txt': '',
  };
  for (const [name, body] of Object.entries(docs)) fs.writeFileSync(path.join(root, name), body);
  await rescan();
  const id = createProject(store, '范围').id;
  const { itemIds } = addFilesToProject(store, id, Object.keys(docs).map(name => file(name).id));
  const input = { ids: itemIds, question: '' };
  const cfg = { baseUrl: 'https://example.invalid/v1', model: 'test', enabled: true, budgetChars: 12000 };
  const preview = () => previewLattice(store, content, id, input, cfg);
  const pre = preview();
  const [long, short, empty] = Object.keys(docs).map(name => pre.materials.find(m => m.text.includes(name))!);
  expect(long).toMatchObject({ fileScope: 'excerpt', truncated: true });
  expect(long.text.length).toBeLessThan(1200);
  expect(short).toMatchObject({ fileScope: 'indexed', truncated: false });
  expect(empty.fileScope).toBe('unavailable');
  const include = [long.id, short.id];
  const run = { ...input, hash: pre.hash, include, confirmed: include, grant: true };
  for (const mode of ['ordinary', 'grid'] as const) {
    const sent = JSON.stringify(latticeRequest(pre, { ...run, mode }).messages);
    expect(sent).toContain('开头报价120元');
    expect(sent).toContain('[邮箱]');
    expect(sent).not.toMatch(/末尾有修订|example.org|13812345678|空\.txt/);
    expect(() => latticeRequest(pre, { ...run, mode, confirmed: [] })).toThrow(/单独/);
    expect(() => latticeRequest(pre, { ...run, mode, include: [...include, empty.id] })).toThrow(/正文不可用/);
  }
  const compact = previewLattice(store, content, id, { ...input, question: '末尾有修订吗' }, cfg);
  const complete = compact.materials.find(m => m.card === long.card)!;
  expect(complete.fileScope).toBe('indexed');
  expect(complete.text).toContain('末尾有修订');
  expect(complete.text).not.toContain('13812345678');
  fs.appendFileSync(path.join(root, '长.txt'), '新增尾注');
  await rescan();
  expect(() => latticeRequest(preview(), run)).toThrow(/重新预览/);
  store.run('UPDATE files SET text_status = NULL WHERE id = ?', [file('短.txt').id]);
  const pending = preview().materials.find(m => m.card === short.card)!;
  expect(pending.fileScope).toBe('unavailable');
  expect(pending.text).not.toContain('联系方式');
  store.setNote(file("长.txt").id, "正文摘要：" + "备注".repeat(800));
  expect(preview().materials.find(m => m.card === long.card)?.fileScope).toBe("metadata");
});

it('finds a revised price in a long file and keeps both passages on one verified card', async () => {
  const { store, content, root, rescan, file } = await demoLibrary();
  const original = '甲原报价120元';
  const revised = '甲修订报价80元';
  const name = '供应商.txt';
  fs.writeFileSync(path.join(root, name), original + '。' + '发货日期待定。'.repeat(500) + revised + '。联系 test@example.org');
  await rescan();
  const id = createProject(store, '修订').id;
  const { itemIds: ids } = addFilesToProject(store, id, [file(name).id]);
  const cfg = { baseUrl: 'https://example.invalid/v1', model: 'test', enabled: true, budgetChars: 12000 };
  const question = '修订报价是多少？';
  const preview = (q: string) => previewLattice(store, content, id, { ids, question: q }, cfg);
  expect(preview('').materials[0].text).not.toContain(revised);
  expect(preview('仓库地址').materials[1].fileScope).toBe('unmatched');
  for (const mode of ['ordinary', 'grid'] as const) {
    const pre = preview(question);
    const m = pre.materials[1];
    expect(m.fileScope).toBe('focused');
    expect(m.focusAt).toBeGreaterThan(2500);
    expect(m.text).toContain(original);
    expect(m.text).toContain(revised);
    expect(m.text).toContain('[邮箱]');
    expect(m.text.length).toBeLessThanOrEqual(1200);
    expect(verifyCitations(m.id, '【中间省略】', [m]).invalid).toBe(1);
    const run = { ids, question, mode, hash: pre.hash, include: ['S1', m.id], confirmed: ['S1', m.id], grant: true };
    const { models } = latticeRequest(pre, run);
    const { report } = await runLattice(store, content, id, run, cfg, async messages => {
      expect(JSON.parse(String(messages[1].content)).materials).toEqual([{ id: m.id, text: m.text }]);
      return JSON.stringify({ rows: [original, revised].map((quote, i) => ({
        model: models[i]?.id, category: '数据', judgment: i ? '修订金额需核对生效日期' : '原始金额需核对条款', quote, ref: m.id,
      })) });
    });
    const overview = metricOverview(report!);
    expect(overview.charts).toHaveLength(0);
    expect(overview.notes.some(n => n.reason.includes('修订'))).toBe(true);
    const board = addReport(getBoard(store, id), report!, () => 'link');
    expect(board.edges).toHaveLength(1);
    expect(analysisLink(board.edges[0], board.items.at(-1))?.support).toBe(2);
    if (mode === 'grid') {
      const { draft } = await runLattice(store, content, id, { ...run, extract: true }, cfg, async () =>
        JSON.stringify({ name: '修订核查', method: '检查修订生效日', limit: '需要版本依据', quote: revised, ref: m.id }));
      reviewLens(store, draft!.id, true, content);
    }
  }
});

it('finds phrases across sliding windows in unbroken text and rechecks approval on edits', async () => {
  const { store, content, root, rescan, file } = await demoLibrary();
  const name = '边界.txt';
  fs.writeFileSync(path.join(root, name), '文件样本');
  await rescan();
  const id = createProject(store, '边界').id;
  const f = file(name);
  const { itemIds: ids } = addFilesToProject(store, id, [f.id]);
  const cfg = { baseUrl: 'http://localhost:8080', model: 'test', enabled: true, budgetChars: 12000 };
  const question = '验收期限';
  const quote = '验收期限延至下月';
  const input = { ids, question };
  const preview = () => previewLattice(store, content, id, input, cfg);
  for (const at of [1200, 1478, 1998, 59000]) {
    content.set(f.id, '甲'.repeat(at) + quote + '乙'.repeat(900), 'text');
    const pre = preview();
    expect(pre.local).toBe(true);
    expect(pre.materials[1].text).toContain(quote);
    expect(pre.materials[1].text.length).toBeLessThanOrEqual(1200);
  }
  const run = { ...input, hash: preview().hash, include: ['S1', 'S2'], confirmed: [], grant: false, extract: true };
  const { draft } = await runLattice(store, content, id, run, cfg, async () =>
    JSON.stringify({ name: '验收核查', method: '复核期限', limit: '需正式确认', quote, ref: 'S2' }));
  content.set(f.id, '甲'.repeat(59000) + '验收期限取消' + '乙'.repeat(900), 'text');
  expect(() => reviewLens(store, draft!.id, true, content)).toThrow(/来源已变化/);
});

it('keeps alternative revisions out of the model request and saved source snapshot', async () => {
  const { store, content, root, rescan, file } = await demoLibrary();
  const name = '版本.txt';
  const versions = ['草案暂定报价110元', '正式修订报价90元', '撤回通知取消该报价'];
  const gap = '例行工作记录。'.repeat(270);
  fs.writeFileSync(path.join(root, name), ['原报价120元', ...versions].join('。' + gap) + '。');
  await rescan();
  const id = createProject(store, '多次变更').id;
  const { itemIds: ids } = addFilesToProject(store, id, [file(name).id]);
  const cfg = { baseUrl: 'https://example.invalid/v1', model: 'test', enabled: true, budgetChars: 12000 };
  const input = { ids, question: '报价有哪些变化？' };
  const pre = previewLattice(store, content, id, input, cfg);
  expect(versions.filter(v => pre.materials[1].text.includes(v))).toHaveLength(1);
  expect(pre.fileOptions).toHaveLength(3);
  expect(() => previewLattice(store, content, id, { ...input, fileChoices: [{ card: ids[0], position: 1 }] }, cfg))
    .toThrow(/候选片段已变化/);
  for (const [i, option] of pre.fileOptions!.entries()) {
    expect(option.snippet).toContain(versions[i]);
    const fileChoices = [{ card: ids[0], position: option.position }];
    const next = previewLattice(store, content, id, { ...input, fileChoices }, cfg);
    const run = { ...input, mode: 'ordinary' as const, fileChoices, include: ['S1', 'S2'], confirmed: ['S1', 'S2'],
      grant: true, hash: next.hash };
    if (i === 0) expect(() => latticeRequest(next, { ...run, hash: pre.hash })).toThrow(/重新预览/);
    expect(() => latticeRequest(next, { ...run, confirmed: ['S1'] })).toThrow(/单独确认/);
    const { report } = await runLattice(store, content, id, run, cfg, async messages => {
      const sent = JSON.parse(String(messages[1].content));
      expect(sent.materials).toEqual([{ id: 'S2', text: next.materials[1].text }]);
      expect(sent.materials[0].text).toContain(versions[i]);
      return JSON.stringify({ rows: [{ category: '事实', judgment: versions[i], ref: 'S2', quote: versions[i] }] });
    });
    const board = addReport(getBoard(store, id), report!, () => 'link');
    expect(board.edges).toHaveLength(1);
    const saved = analysisLink(board.edges[0], board.items.at(-1))!;
    expect(saved.source.focusAt).toBe(option.position);
    expect(saved.support).toBe(1);
    if (i < 2) expect(metricOverview(saved.report).notes[0].reason).toContain('修订');
    if (i === 1) {
      const updated = previewLattice(store, content, id, { ...input, fileChoices }, cfg);
      const { draft } = await runLattice(store, content, id, { ...run, hash: updated.hash, mode: 'grid', extract: true }, cfg,
        async () => JSON.stringify({ name: '版本核对', method: '检查变更', limit: '需要确认', quote: versions[i], ref: 'S2' }));
      expect(draft?.proofs?.[0].focusAt).toBe(option.position);
      reviewLens(store, draft!.id, true, content);
    }
    for (const other of versions.filter(v => v !== versions[i])) {
      expect(JSON.stringify(saved.report)).not.toContain(other);
      expect(JSON.stringify(latticeRequest(next, run).messages)).not.toContain(other);
    }
  }
});

it('compares two non-overlapping windows in one file and withholds one-sided summaries', async () => {
  const { store, content, root, rescan, file } = await demoLibrary();
  const name = '版本对照.txt';
  const draft = '报价草案为110元';
  const issued = '正式修订报价90元';
  const withdrawn = '撤回通知取消该报价';
  const gap = '。' + '例行工作记录。'.repeat(270);
  const body = ['原报价120元', draft, issued, withdrawn].join(gap);
  fs.writeFileSync(path.join(root, name), body);
  await rescan();
  const id = createProject(store, '对照').id;
  const { itemIds: ids } = addFilesToProject(store, id, [file(name).id]);
  const cfg = { baseUrl: 'https://example.invalid/v1', model: 'test', enabled: true, budgetChars: 12000 };
  const input = { ids, question: '报价有哪些变化？' };
  const [, second, third] = previewLattice(store, content, id, input, cfg).fileOptions!;
  const choice = { card: ids[0], position: third.position, compareAt: second.position };
  const pair = { ...input, fileChoices: [choice] };
  const preview = () => previewLattice(store, content, id, pair, cfg);
  for (const compareAt of [third.position, second.position + 1]) {
    expect(() => previewLattice(store, content, id, { ...input, fileChoices: [{ ...choice, compareAt }] }, cfg)).toThrow(/片段已变化/);
  }
  const pre = preview();
  const m = pre.materials[1];
  expect(m.text.split('【中间省略】')).toHaveLength(3);
  expect(m.text).not.toContain(draft);
  expect(m.text.indexOf(issued)).toBeLessThan(m.text.indexOf(withdrawn));
  const split = m.text.lastIndexOf('【中间省略】');
  expect(verifyCitations(m.id, m.text.slice(split - 10, split + 20), [m]).invalid).toBe(1);
  const single = previewLattice(store, content, id, { ...input, fileChoices: [{ ...choice, compareAt: undefined }] }, cfg);
  expect(single.materials[1].text).not.toContain(issued);
  const run = { ...pair, include: ['S1', 'S2'], confirmed: ['S1', 'S2'], grant: true, hash: pre.hash };
  expect(() => latticeRequest(single, run)).toThrow(/重新预览/);
  expect(() => latticeRequest({ ...pre, budget: 1200 }, run)).toThrow(/预算/);
  expect(() => latticeRequest(pre, { ...run, confirmed: ['S1'] })).toThrow(/单独确认/);
  for (const mode of ['ordinary', 'grid'] as const) {
    const current = preview();
    const request = { ...run, mode, hash: current.hash };
    const { models } = latticeRequest(current, request);
    const { report } = await runLattice(store, content, id, request, cfg, async messages => {
      expect(JSON.parse(String(messages[1].content)).materials).toEqual([{ id: m.id, text: m.text }]);
      return JSON.stringify({ rows: [issued, withdrawn].map((quote, i) => ({
        model: models[i]?.id, category: '事实', judgment: quote, ref: m.id, quote,
      })) });
    });
    expect(report!.consistencyWarnings?.join()).not.toContain('两处对照');
    expect(report!.consistencyWarnings?.join()).toContain('撤回对象');
    const saved = addReport(getBoard(store, id), report!, () => 'link');
    expect(saved.edges).toHaveLength(1);
    const link = analysisLink(saved.edges[0], saved.items.at(-1))!;
    expect(link.support).toBe(2);
    expect(link.source.compareAt).toBe(second.position);
    expect(link.source.text).toBe(m.text);
  }
  const updated = { ...run, hash: preview().hash };
  const { report } = await runLattice(store, content, id, { ...updated, mode: 'ordinary' }, cfg, async () =>
    JSON.stringify({ summary: '最新报价已生效', rows: [{ judgment: issued, ref: m.id, quote: issued }] }));
  expect(report!.summary).not.toContain('最新报价已生效');
  expect(report!.consistencyWarnings?.join()).toContain('两处对照');
  const result = await runLattice(store, content, id, { ...updated, extract: true }, cfg, async () =>
    JSON.stringify({ name: '双段复核', method: '检查撤回对象', limit: '要有原文', quote: withdrawn, ref: m.id }));
  expect(result.draft?.proofs?.[0].compareAt).toBe(second.position);
  content.set(file(name).id, body.replace(issued, '正式修订报价88元'), 'text');
  expect(() => reviewLens(store, result.draft!.id, true, content)).toThrow(/来源已变化/);
  content.set(file(name).id, body, 'text');
  reviewLens(store, result.draft!.id, true, content);
});

it('正文复核仅报告索引内匹配，排除标题、脱敏文字和跨片段拼接',async()=>{
  const {fileQuoteStatus} = await import('../src/core/lattice-impact');
  const old='[文件卡] 同名文件.txt\n正文摘要：交货时间待定【中间省略】联系[邮箱]';
  expect(fileQuoteStatus(old,'交货时间待定','交货时间待定')).toBe('索引中找到一处');
  expect(fileQuoteStatus(old,'交货时间待定，交货时间待定','交货时间待定')).toBe('索引中有多处相同引文');
  expect(fileQuoteStatus(old,'索引不完整','交货时间待定')).toBe('索引中未找到，需核对原件');
  for (const quote of ['同名文件','联系[邮箱]','待定联系']) expect(fileQuoteStatus(old,quote,quote)).toBe('历史正文无法准确定位');
});

it('文件属性未变时按索引版本复核，不混入另一文件或把离线缓存当作原件',async()=>{
  const {sourceImpacts,indexChanged} = await import('../src/core/lattice-impact');
  const {computeSourceHash} = await import('../src/core/projects');
  const {store,root,rescan,file} = await demoLibrary();
  fs.writeFileSync(path.join(root,'更新.txt'),'核对正文');
  await rescan();
  const id=createProject(store,'版本核对').id;
  const fid=file('更新.txt').id;
  const card=addFilesToProject(store,id,[fid]).itemIds[0];
  const board=getBoard(store,id);
  const report:import('../src/core/lattice').Report={key:'test',models:[],rows:[],question:'',summary:'',disagreement:'',
    sourceHash:'',sourceVersions:{[card]:computeSourceHash(board,[card])},sources:[{card,layer:'选中',id:'S1',text:'核对正文',
      sensitive:true,fileVersion:{id:fid,revision:10}}]};
  const info={[fid]:{revision:11}};
  expect(indexChanged(report,{[fid]:{revision:10},[fid+1]:{revision:11}})).toBe(false);
  expect(indexChanged(report,info)).toBe(true);
  expect(sourceImpacts(report,board,[],info,{[fid]:'offline'})[0].fileReview?.unavailable).toMatch(/不可访问/);
  expect(sourceImpacts(report,board,[],{},{} )[0].reason).toBe('正文索引已变化');
  expect(sourceImpacts(report,board,[],info,{[fid]:'ok'})[0].fileReview?.revision).toBe(11);
});

it('本机分块中断后恢复，变更问题重新筛选，拒绝云端分块',async()=>{
  const {store,content,root,rescan,file}=await demoLibrary();
  fs.writeFileSync(path.join(root,'分块.txt'),'本期采购预算为150万元。'.repeat(350)+'最后一笔付款需要签收凭证。');
  await rescan();
  const id=createProject(store,'分块').id;
  const {itemIds}=addFilesToProject(store,id,[file('分块.txt').id]);
  const cfg={baseUrl:'http://127.0.0.1:11434/v1',model:'demo',enabled:true,budgetChars:2400};
  const run=(question:string)=>{
    const input={ids:itemIds,chunks:true,question};
    const pre=previewLattice(store,content,id,input,cfg);
    expect(pre.materials.at(-1)?.text).toContain('签收凭证');
    return {...input,hash:pre.hash,mode:'ordinary' as const,include:pre.materials.map(m=>m.id),confirmed:[],grant:false};
  };
  const input=run('核实付款');
  const plan=previewLattice(store,content,id,input,cfg).reading!;
  expect(plan.count).toBeGreaterThan(1);
  expect(plan.reusable).toBe(0);
  expect(()=>previewLattice(store,content,id,input,{...cfg,baseUrl:'https://example.invalid'})).toThrow(/本机/);
  const seen:string[]=[];
  const send:import('../src/core/kbai').ChatFn=async(messages)=>{
    const data=JSON.parse(String(messages[1].content));
    if(data.chunk) {
      const ref=data.chunk.at(-1).id;
      seen.push(ref);
      if(seen.length===2) throw Error('模拟中断');
      return JSON.stringify({ids:[ref]});
    }
    return JSON.stringify({summary:'核实签收情况',disagreement:'尚需核对',rows:[{category:'行动',judgment:'最后一笔付款需要签收凭证',ref:data.materials.at(-1).id,check:'核对签收凭证'}]});
  };
  await expect(runLattice(store,content,id,input,cfg,send)).rejects.toThrow('模拟中断');
  expect(previewLattice(store,content,id,input,cfg).reading?.reusable).toBe(1);
  expect(previewLattice(store,content,id,{...input,question:'核实采购'},cfg).reading?.reusable).toBe(0);
  const {report}=await runLattice(store,content,id,input,cfg,send);
  expect(seen[2]).toBe(seen[1]);
  expect(report?.rows[0].citations[0].quote).toContain('签收凭证');
  const n=seen.length;
  await runLattice(store,content,id,run('核实采购'),cfg,send);
  expect(seen[n]).toBe(seen[0]);
});

it('页码跟随索引版本，重复引文可区分，分享过滤重建前的审核',async()=>{
  const {store,content,root,rescan,file}=await demoLibrary();
  fs.writeFileSync(path.join(root,'页码.txt'),'原文测试');
  await rescan();
  const id=createProject(store,'原文').id;
  const f=file('页码.txt');
  const {itemIds:ids}=addFilesToProject(store,id,[f.id]);
  content.set(f.id,'交付日期以签收为准。\n同意延期。\n交付日期以签收为准。','ocr',[1,0,2],3);
  const cfg={baseUrl:'http://localhost:8080',model:'demo',enabled:true,budgetChars:12000};
  const input={ids,question:''};
  const pre=previewLattice(store,content,id,input,cfg);
  const s=pre.materials[0];
  const {sourceLocation}=await import('../src/core/source-position');
  const q='交付日期以签收为准';
  expect(sourceLocation(s,s.text.indexOf(q),q)).toBe('第 1 页 · 页内第 1 行');
  expect(sourceLocation(s,s.text.lastIndexOf(q),q)).toBe('第 3 页 · 页内第 2 行');
  expect(s.position?.incomplete).toBe(true);
  const run={...input,hash:pre.hash,mode:'ordinary' as const,include:[s.id],grant:false,confirmed:[]};
  const {report}=await runLattice(store,content,id,run,cfg,async messages=>{
    expect(JSON.stringify(messages)).not.toContain('"pages"');
    return JSON.stringify({rows:[{category:'事实',ref:s.id,quote:q,judgment:q}]});
  });
  const {saveBoard,sha256Hex}=await import('../src/core/projects');
  const {projectShare}=await import('../src/core/project-share');
  const next=addReport(getBoard(store,id),report!,()=> 'page-edge');
  const meta=next.items.at(-1)!.meta!;
  meta.findingReviews={digest:sha256Hex(meta.latticeSnapshot!),entries:[{index:0,action:'采纳',text:''}]};
  saveBoard(store,id,next);
  const before=projectShare(store,id,true,content);
  expect(before.parts).toHaveLength(1);
  const after=projectShare(store,id,true,{textRevisions:()=>new Map([[f.id,s.fileVersion!.revision+1]])});
  expect(after.parts.map(p=>p.pending)).toEqual([true]);
  expect(after.hash).not.toBe(before.hash);
});

it('旧快照含越界位置时移除提示，保留可复核原文',async()=>{
  const {readSnapshot}=await import('../src/core/lattice');
  const report={key:'old',sourceHash:'old',summary:'摘要',question:'问题',disagreement:'',models:[],rows:[],
    sources:[{id:'S1',layer:'选中',text:'旧正文',position:{spans:[{start:0,end:120,line:1}]}}]};
  const saved=readSnapshot(JSON.stringify({schema:1,report}));
  expect(saved?.sources[0].text).toBe('旧正文');
  expect(saved?.sources[0].position).toBeUndefined();
});

it('分享仅在明确选择时展示可拆分的已采纳原文预算金额',async()=>{
  const {store,content,root,rescan,file}=await demoLibrary();
  const name='项目预算.txt';
  const claims=['设备预算8万元','安装预算2万元','维护预算1万元'];
  fs.writeFileSync(path.join(root,name),'项目编号：P-11，'+claims.join('。')+'。');
  await rescan();
  const id=createProject(store,'本地演示').id;
  const ids=addFilesToProject(store,id,[file(name).id]).itemIds;
  const cfg={baseUrl:'http://localhost:8080',model:'demo',enabled:true,budgetChars:12000};
  const input={ids,question:''};
  const pre=previewLattice(store,content,id,input,cfg);
  const run={...input,hash:pre.hash,mode:'ordinary' as const,include:['S1'],grant:false,confirmed:[]};
  const {report}=await runLattice(store,content,id,run,cfg,async()=>JSON.stringify({rows:claims.map(quote=>({category:'数据',quote,judgment:quote,ref:'S1'}))}));
  const {saveBoard,sha256Hex}=await import('../src/core/projects');
  const {projectShare}=await import('../src/core/project-share');
  const {shareStats}=await import('../src/core/share-stats');
  const board=addReport(getBoard(store,id),report!,()=> 'edge-pay');
  const meta=board.items.at(-1)!.meta!;
  meta.findingReviews={digest:sha256Hex(meta.latticeSnapshot!),entries:claims.map((_,index)=>({index,action:'采纳',text:''}))};
  saveBoard(store,id,board);
  const masked=projectShare(store,id,true,content);
  expect(JSON.stringify(masked)).not.toMatch(/80000|8万元/);
  const optIn=projectShare(store,id,true,content,true);
  expect(optIn.hash).not.toBe(masked.hash);
  expect(shareStats(optIn.parts.slice(0,2))?.heading).toContain('100000 元');
  expect(shareStats(optIn.parts)?.heading).toContain('110000 元');
});

import {readingChunks,readingProgress} from '../src/core/chunk-reading';
import type {Material} from '../src/core/lattice';
it('按字数分割长句时保持扩展汉字完整，超过 80 块在预览阶段提示',async()=>{
  const {store}=await demoLibrary();
  const text='甲'.repeat(239)+'𠀀'+'乙'.repeat(245);
  const source:Material={id:'S1',layer:'选中',text,truncated:false,sensitive:true};
  const quotes=readingChunks(source,500).flat().map(p=>p.quote);
  expect(quotes.join('')).toBe(text);
  expect(quotes[1].startsWith('𠀀')).toBe(true);
  expect(()=>readingProgress(store,1,'scope',{...source,text:'甲'.repeat(240*81)},'问题',805))
    .toThrow('预计 81 块，超过 80 块上限');
});

it('交叉核对只发送已确认的编号和差异提示，重复子串定位到正确句子',async()=>{
  const { store, content, root, rescan, file } = await demoLibrary();
  const docs=['旧订单A12含税报价人民币100元。订单A12含税报价人民币100元。','订单B12未税报价100美元。','订单C98报价机密金额。'];
  const names=docs.map((_,i)=>'对照'+i+'.txt');
  names.forEach((name,i)=>fs.writeFileSync(path.join(root,name),docs[i]));
  await rescan();
  const id=createProject(store,'差异提示').id;
  const {itemIds}=addFilesToProject(store,id,names.map(name=>file(name).id));
  const input={ids:itemIds,question:''};
  const pre=previewLattice(store,content,id,input,{baseUrl:'https://example.invalid/v1',model:'test',enabled:true,budgetChars:12000});
  const include=pre.materials.filter(m=>!m.text.includes('机密金额')).map(m=>m.id);
  const request=latticeRequest(pre,{...input,hash:pre.hash,mode:'grid',indexed:true,include,confirmed:include,grant:true});
  const data=JSON.parse(String(request.messages[1].content));
  expect(data.candidates).toHaveLength(2);
  expect(data.candidates.map((c:{refs:string[]})=>c.refs.find(r=>r.startsWith(include[0]+'.'))).sort()).toEqual([include[0]+'.1',include[0]+'.2']);
  expect(data.candidates[0].warnings).toContain('币种不同');
  expect(JSON.stringify(data)).not.toMatch(/机密金额|C98|fileVersion|currencies/);
});
