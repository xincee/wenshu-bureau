import {desktopTest} from './desktop-fixture.mjs';
import {noKeyFixture} from './isolated-ai.mjs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
const calls=[];
const server=createServer(async(req,res)=>{
 const chunks=[];
 for await(const chunk of req)chunks.push(chunk);
 const request=JSON.parse(Buffer.concat(chunks).toString());
 calls.push(request);
 const quoted=(model,judgment,ref,quote,check,counter='',counterRef='',counterQuote='')=>({model,judgment,ref,quote,check,counter,counterRef,counterQuote});
 const answer=request.messages.some(m=>m.content.includes('RPK-150'))?
  {products:{value:'RPK-150',quote:'那批 RPK-150'},quantity:{value:'26',quote:'需要 26 件'},price:{value:'315',quote:'每件 315 元'},freight:{value:'81',quote:'凭空捏造'}}:
  {summary:'先核对产能与周期',disagreement:'能否接受临时调度待确认',rows:[
   quoted('dependency','应核对标配线的交付周期','S2','交付周期：6天','核实最早完工日','可能超过可用时间','S4','交付周期上限：4天'),
   quoted('alternatives','加急线的生产周期更短','S3','交付周期：3天','核对加急排班安排'),
   quoted('premortem','调度人员不足时可能延误','S3','风险：需要临时调度','核对调度人员'),
   quoted('opportunity','不能显示这条编造的判断','S3','没有根据的引文','无'),
  ]};
 res.writeHead(200,{'Content-Type':'application/json'});
 res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify(answer)}}]}));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try{
 await desktopTest('brain',async({app,root,page,call,button,snap})=>{
  await noKeyFixture(app,join(root,'data'));
  const url='http://127.0.0.1:'+server.address().port+'/v1';
  await call('aiSaveConfig',{enabled:true,model:'fixture',baseUrl:url});
  const p=await call('createProject','产线安排');
  const notes=[
   '常规线\n优势：单位成本可控\n风险：留给验收的时间少\n交付周期：6天\n总成本：12600元',
   '加急线\n收益：现有工装可用\n风险：需要临时调度\n交付周期：3天\n总成本：13700元',
   '合同附件中的限制\n交付周期上限：4天\n总成本上限：13000元',
   '与此次选择无关的便签\nPRIVATE-RELATED-NOTE',
  ];
  const items=notes.map((text,i)=>({text,type:'note',id:'piece'+i,x:20+i*255,y:50,w:235,h:204,z:i+1,color:'yellow'}));
  await call('saveBoard',p.id,{items,edges:[{from:'piece0',to:'piece3',id:'link',label:'历史线索'}],viewport:{x:12,y:24,zoom:1}});
  await page.reload();await page.getByTestId('nav-project').filter({hasText:p.name}).click();
  await page.locator('[data-item="piece0"]').click();
  await page.locator('[data-item="piece1"]').click({modifiers:['Shift']});
  await page.getByTestId('compare-selection').click();
  const editor=page.getByTestId('comparison-editor');
  await editor.getByLabel('要决定什么').fill('两种产线怎么安排？');
  await editor.getByLabel('跟进人',{exact:true}).fill('PRIVATE-ASSIGNEE');
  await editor.getByLabel('关键依据').selectOption('piece2');
  const metric=page.getByTestId('comparison-metrics');
  await metric.getByText('超出上限 2天',{exact:true}).waitFor();
  await metric.getByText('超出上限 700元',{exact:true}).waitFor();
  await button('用交付周期复盘').click();
  assert.equal(await editor.getByLabel('目标值').inputValue(),'4');
  await metric.scrollIntoViewIfNeeded();
  await snap('numbers');
  const requests=editor.getByTestId('comparison-requests');
  assert.match(await requests.innerText(),/交付周期需减少 2天/);
  assert.match(await requests.innerText(),/总成本需减少 700元/);
  await button('拟询问 B').click();
  const inquiryDraft=requests.getByRole('textbox',{name:'核实消息'});
  assert.match(await inquiryDraft.inputValue(),/降低“总成本”/);
  assert.doesNotMatch(await inquiryDraft.inputValue(),/[0-9]|PRIVATE|常规线|加急线|交付周期/);
  await requests.evaluate(el=>el.scrollIntoView({block:'center'}));await snap('ask');
  await inquiryDraft.fill('');
  assert.equal(await button('复制消息').isDisabled(),true);
  await inquiryDraft.fill('能否再优化总成本？');
  assert.equal(await button('复制消息').isDisabled(),false);
  await button('收起问询').click();
  assert.equal(calls.length,0);
  assert.equal(await editor.getByLabel('目标值',{exact:true}).inputValue(),'4');
  const trial=metric.getByTestId('limit-trial'),result=trial.getByTestId('limit-result');
  await trial.getByText(/没有方案同时满足已核对的 2 项限制/).first().waitFor();
  await trial.locator('summary').click();
  await button('按 A 的 6天').click();
  await result.getByText('试算 · A 符合已核对的 2 项限制').waitFor();
  await trial.getByLabel('暂时调整').selectOption('1');
  const target=trial.getByLabel('临时试算值');
  await target.fill('13699.99');
  await result.getByText(/总成本超出上限 0.01元/).waitFor();
  await target.fill('13700');
  await result.getByText('试算 · B 符合已核对的 2 项限制').waitFor();
  await trial.evaluate(el=>el.scrollIntoView({block:'center'}));await snap('trial');
  assert.equal(await editor.getByLabel('目标值',{exact:true}).inputValue(),'4');
  await trial.locator('summary').click();
  await trial.locator('summary').click();
  assert.equal(await target.inputValue(),'4');
  await trial.locator('summary').click();
  const start=page.getByTestId('comparison-analyze');
  await start.click();await page.getByTestId('comparison-scope').waitFor();
  const question=page.getByLabel('分析问题',{exact:true});
  assert.match(await question.inputValue(),/两种产线怎么安排/);
  const basis=page.locator('.lattice article').filter({hasText:'合同附件中的限制'}).getByRole('checkbox');
  assert.equal(await basis.isChecked(),false);
  assert.equal(await page.locator('.lattice').getByText(/PRIVATE-RELATED-NOTE/).count(),0);
  assert.equal(calls.length,0);
  await button('返回方案对比').click();
  assert.equal(await editor.getByLabel('跟进人',{exact:true}).inputValue(),'PRIVATE-ASSIGNEE');
  await start.click();await basis.check();
  const option=page.locator('.lattice article').filter({hasText:'常规线'}).getByRole('checkbox');
  await option.uncheck();
  assert.ok(await page.getByTestId('lattice-run').isDisabled());
  await option.check();
  await snap('scope');
  await page.getByTestId('lattice-run').click();
  await page.getByTestId('lattice-report').waitFor();
  assert.equal(calls.length,1);
  assert.doesNotMatch(JSON.stringify(calls),/PRIVATE/);
  assert.match(JSON.stringify(calls),/交付周期上限/);
  await page.getByTestId('lattice-apply').click();
  const refs=page.getByTestId('comparison-advice');
  await refs.locator(':scope > summary').click();
  await refs.getByText('应核对标配线的交付周期',{exact:true}).waitFor();
  assert.doesNotMatch(await refs.innerText(),/不能显示这条编造的判断/);
  assert.equal(await editor.getByLabel('跟进人',{exact:true}).inputValue(),'PRIVATE-ASSIGNEE');
  const source=refs.locator('details').filter({hasText:'反向原话'}).first();
  await source.locator('summary').click();
  assert.equal(await source.locator('mark').innerText(),'交付周期上限：4天');
  await source.scrollIntoViewIfNeeded();await snap('evidence');
  await button('用这句原话起草改选条件').click();
  assert.equal(await editor.getByLabel('什么情况下改选').inputValue(),'交付周期上限：4天');
  await editor.getByLabel('什么情况下改选').fill('超出四天时采用备选方案');
  await editor.getByLabel('采用方案').selectOption('piece0');
  await editor.getByText(/所选方案的交付周期超出/).waitFor();
  assert.equal(await page.getByTestId('comparison-confirm').isDisabled(),true);
  await page.getByTestId('comparison-draft').click();
  await page.getByTestId('comparison-card').waitFor();
  const board=await call('getBoard',p.id);
  assert.equal(board.items.filter(i=>i.meta?.latticeSnapshot).length,1);
  const draft=board.items.find(i=>i.meta?.comparison).meta.comparison;
  assert.equal(draft.verdict,undefined);
  assert.equal(draft.basis.id,'piece2');
  assert.equal(draft.goal.name,'交付周期');
  await page.reload();
  await page.getByTestId('nav-project').filter({hasText:p.name}).click();
  await page.getByTestId('comparison-card').getByRole('button').click();
  await refs.waitFor();
  assert.equal(calls.length,1);
  await page.keyboard.press('Escape');
  await page.getByTestId('nav-workbench').click();
  const input=page.getByLabel('订单原文');
  await input.fill('客户：远桥\n那批 RPK-150，需要 26 件，每件 315 元');
  await button('AI 提取').click();
  const proof=page.locator('.ws-intake-evidence');
  await proof.locator('summary').click();
  await proof.getByRole('button').filter({hasText:'需要 26 件'}).click();
  assert.equal(await input.evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),'需要 26 件');
  assert.doesNotMatch(await proof.innerText(),/凭空捏造/);
  assert.equal(calls.length,2);
  await snap('quick');
  await input.fill('原文变化');
  assert.equal(await proof.count(),0);
  assert.deepEqual(await call('tradeList'),[]);
  console.log('PASS new metrics and limits, local AI fixture, consent scope, private exclusions, return to unsaved comparison, quote anchor, draft, reload, quick reference and no ledger writes');
 });
}finally{server.closeAllConnections();server.close()}
