import {it,expect} from 'vitest';
import {anchors,auditFinding,candidatePairs} from '../src/core/finding-audit';
import {sanitizeItemMeta,sha256Hex} from '../src/core/projects';
import type {Material,Finding} from '../src/core/lattice';

const a:Material={id:'S1',layer:'选中',text:'采购预算150万元。合同付款期限30天。',sensitive:true};
const b:Material={...a,id:'S2',text:'采购预算120万元。合同付款期限20天。'};
it('候选仅跨来源，金额和单位不能凭子串通过',()=>{
  expect(candidatePairs([a])).toEqual([]);
  expect(candidatePairs([a,b]).map(p=>p.topic)).toEqual(['预算','付款']);
  expect(anchors('同一句。再来。同一句。','同一句')).toEqual([0,7]);
  const r:Finding={model:'m',judgment:'采购预算50万元，货款150元',counter:'',check:'',evidence:'原文匹配',citations:[{ref:'S1',quote:'采购预算150万元'}]};
  expect(auditFinding(r,[a]).join()).toContain('50万元、150元');
  expect(auditFinding(r,[a],'采购预算150万元')).toEqual([]);
  expect(auditFinding(r,[{...a,truncated:true}])).toContain('仅有部分资料');
});
it('审核记录绑定快照，原稿与人工修订分开，拒绝损坏或重复记录',()=>{
  const meta={derivedKind:'synthesis',latticeSnapshot:'原稿',findingReviews:{digest:sha256Hex('原稿'),entries:[
    {index:0,action:'修改',text:'人工稿'},{index:0,action:'驳回',text:''},{index:-1,action:'采纳',text:''}]}};
  expect(sanitizeItemMeta(meta)?.findingReviews?.entries).toEqual([meta.findingReviews.entries[0]]);
  expect(sanitizeItemMeta({...meta,latticeSnapshot:'另一个原稿'})?.findingReviews).toBeUndefined();
});

import {Store} from '../src/core/store';
import {WASM} from './helpers';
import {projectTemplates} from '../src/core/document-templates';
import {createProject,deleteProject} from '../src/core/projects';
it('文档模板按项目保存，内置模板不可覆盖，归档后不可修改',async()=>{
  const db=await Store.open(null,WASM);
  const id=createProject(db,'甲').id, b=createProject(db,'乙').id;
  const draft={name:'采购清单',roles:['单价','批次']};
  expect(projectTemplates(db,id,draft)).toEqual([draft]);
  expect(projectTemplates(db,b)).toEqual([]);
  expect(()=>projectTemplates(db,id,{...draft,name:'合同'})).toThrow();
  db.run("UPDATE projects SET status='archived' WHERE id=?",[id]);
  expect(()=>projectTemplates(db,id,{...draft,roles:null})).toThrow();
  deleteProject(db,id);
  expect(db.getKv('document.templates.'+id)).toBeUndefined();
});

import {evidenceDependencies} from '../src/core/evidence-dependencies';
const finding=(model:string,ref:string,quote:string):Finding=>({
  model,judgment:'需要进一步核实',counter:'',check:'',evidence:'原文匹配',citations:[{ref,quote}]
});
it('跨文件相同引文不作为额外印证，不把不同金额或否定条件合并',()=>{
  const copy={...a,id:'S3',text:'采购 预算150万元。'};
  const denied={...a,id:'S4',text:'未批准采购预算150万元。'};
  const rows=[finding('a','S1','采购预算150万元'),finding('b','S3','采购 预算150万元'),
    finding('c','S2','采购预算120万元'),finding('d','S4','未批准采购预算150万元')];
  const deps=evidenceDependencies({sources:[a,b,copy,denied],rows});
  expect(deps.rows.map(r=>r.notes.length)).toEqual([1,1,0,0]);
  expect(deps.without('S1')).toEqual([{index:0,change:'失去全部支持引文',counter:false}]);
});
it('同文件不同卡一起试算，反证不计入支持，无效引文不参与',()=>{
  const source={...a,fileVersion:{id:1,revision:1}};
  const copy={...source,id:'S3'};
  const rows=[finding('a','S1','采购预算150万元'),finding('b','S3','合同付款期限30天'),finding('c','S2','未出现的凭证')];
  rows[0].counterCitations=[{ref:'S2',quote:'采购预算120万元'}];
  rows[2].counterCitations=[{ref:'S3',quote:'采购预算150万元'}];
  const deps=evidenceDependencies({sources:[source,b,copy],rows});
  expect(deps.rows[0].notes.join()).toContain('反证');
  expect(deps.groups).toEqual([['S1','S3'],['S2']]);
  expect(deps.without('S1').map(r=>r.change)).toEqual(['失去全部支持引文','失去全部支持引文','']);
  expect(deps.without('S2')).toEqual([{index:0,change:'',counter:true}]);
  expect(deps.without('unknown')).toEqual([]);
});
it('剩余支持区分同句与不同句，不修改原始报告',()=>{
  const row=finding('a','S1','采购预算150万元');
  row.citations.push({ref:'S3',quote:'采购预算150万元'});
  const report={rows:[row],sources:[a,b,{...a,id:'S3'}]};
  const before=JSON.stringify(report);
  expect(evidenceDependencies(report).without('S1')[0].change).toContain('仅剩相同措辞');
  expect(JSON.stringify(report)).toBe(before);
  row.citations.push({ref:'S2',quote:'合同付款期限20天'});
  expect(evidenceDependencies(report).without('S1')[0].change).toBe('仍有其他支持引文');
});
it('只提示多条有效支持引文中明确重复的条件，保留否定和金额差异',()=>{
  const quotes=['如果预算获批150万元，启动采购','如果预算获批150万元，通知供应商','如果预算未获批150万元，暂停','如果预算获批120万元，调整','如果预算获批150万元，缺少证据'];
  const sources=quotes.map((text,i)=>({...a,id:'S'+(i+1),text}));
  const rows=sources.map(s=>finding(s.id,s.id,s.text));
  sources[4].text='没有对应原文';
  const deps=evidenceDependencies({sources,rows});
  expect(deps.rows.map(r=>r.notes.length)).toEqual([1,1,0,0,0]);
  expect(deps.rows[0].notes[0]).toContain('如果预算获批150万元」· 第 1、2 条');
});

import {premiseMatches} from '../src/core/evidence-dependencies';
it('两份报价共享条件时可搜索未引用的审批记录，并保留否定与原文位置',()=>{
  const sources:Material[]=['若预算获批，甲报价10万元','若预算获批，乙报价12万元','审批记录。预算未获批。预算待复审。'].map((text,i)=>({...a,id:'S'+(i+1),text}));
  const rows=sources.slice(0,2).map(s=>finding(s.id,s.id,s.text));
  const {premises}=evidenceDependencies({sources,rows});
  expect(premises).toEqual([{text:'若预算获批',query:'预算',rows:[1,2]}]);
  sources.push({...a,id:'Q',layer:'问题',text:'预算是否通过'});
  expect(premiseMatches(sources,'预算获批').every(m=>m.conditional)).toBe(true);
  const hits=premiseMatches(sources,premises[0].query);
  expect(hits.map(m=>m.ref)).toEqual(['S3','S3','S1','S2']);
  expect(hits[0].context).toBe('预算未获批');
  expect(hits[1].start).toBe(sources[2].text.lastIndexOf('预算'));
});

import {pinSource} from '../src/core/lattice';
it('核查引用保留重复句的第二处位置，原位上下文变化后不跳到第一处',()=>{
  const s={...a,text:'预算获批。第二次预算获批。'};
  const {ref,start,text,context,contextStart}=premiseMatches([s],'预算获批')[1];
  const pin={ref,start,text,context,contextStart};
  expect(start).toBe(s.text.lastIndexOf(text));
  expect(pinSource([s],pin)).toBe(s);
  expect(pinSource([{...s,text:s.text.replace('第二次','第三次')}],pin)).toBeUndefined();
  expect(pinSource([{...s,layer:'问题'}],pin)).toBeUndefined();
  const record={origin:'a'.repeat(64),basis:'旧备注',claim:'审批完成',outcome:'支持',recordedAt:1};
  const read=(pins:unknown)=>sanitizeItemMeta({taskSource:'grid_123',checkRecord:{...record,pins}})?.checkRecord;
  expect(read([pin,pin,{...pin,start:-1},{...pin,context:'不同内容'}])).toEqual({...record,pins:[pin]});
  expect(read(undefined)).toEqual(record);
});

import {comparePin,sameMaterial} from '../src/core/pin-comparison';
it('同一文件的新快照区分原句移动、重复、金额与否定词变化',()=>{
  const old={...a,fileVersion:{id:3,revision:1},text:'批准采购150万元。'};
  const pin=premiseMatches([old],'批准采购')[0];
  const next={...old,id:'S4',fileVersion:{id:3,revision:2},text:'通知。批准采购150万元。批准采购150万元。未批准采购120万元。'};
  expect(comparePin(old,pin,next).map(h=>h.changes)).toEqual([['原句位置变化'],['原句位置变化'],['数字或单位变化','状态或否定词变化']]);
  expect(comparePin(old,pin,{...next,text:'未批准采购150万元。'})[0].changes).toEqual(['状态或否定词变化']);
  expect(comparePin(old,pin,{...next,text:'批准采购150美元。'})[0].changes).toEqual(['数字或单位变化']);
  expect(comparePin(old,{...pin,start:3},next)).toEqual([]);
  expect(sameMaterial(next,old)).toBe(false);
  expect(sameMaterial(old,{...old,fileVersion:{id:4,revision:1}})).toBe(false);
  expect(sameMaterial(a,a)).toBe(false);
  expect(sameMaterial({...a,entry:2},{...b,entry:2})).toBe(true);
  expect(sameMaterial({...a,card:'a'},{...b,card:'a',layer:'问题'})).toBe(false);
});

import {resultStatus,comparisonSources} from '../src/core/pin-comparison';
import {reportCardId,type Report} from '../src/core/lattice';
import type {BoardItem} from '../src/core/projects';
it('核查总览只列出已校验、未过期的同源报告，排除原报告和未知状态',()=>{
  const old={...a,card:'note1'};
  const make=(key:string):BoardItem=>{
    const report:Report={key,summary:'采购',question:'',disagreement:'',sourceHash:'hash',models:[],rows:[],
      sources:[{...b,card:'note1'},{...a,card:'note2'}]};
    return {id:reportCardId(report),type:'note',x:0,y:0,w:100,h:100,z:1,color:'',text:'',
      fileId:null,fileName:'',filePath:'',kbId:null,meta:{latticeSnapshot:JSON.stringify({schema:1,report})}};
  };
  const items=['original','current','stale','unknown','mismatch'].map(make);
  items[4].meta=items[1].meta;
  const stale=new Map(items.map((item,i)=>[item.id,i===2] as const));
  stale.delete(items[3].id);
  const result={id:items[1].id,key:'card:note1',card:'note1'};
  expect(resultStatus(result,items,stale,'saved').result).toEqual(result);
  expect(resultStatus(result,items,stale,'saving').result).toBeUndefined();
  expect(resultStatus(result,items,stale,'error').message).toContain('尚未保存');
  expect(resultStatus(result,[],stale,'saved').message).toContain('撤销');
  expect(resultStatus({...result,card:'absent'},items,stale,'saved').message).toContain('未收录');
  expect(resultStatus({...result,id:items[2].id},items,stale,'saved').result).toBeUndefined();
  const options=comparisonSources(items,stale,items[0].id,old);
  expect(options.map(o=>[o.id,o.source.id])).toEqual([[items[1].id,'S2']]);
  expect(comparePin(old,premiseMatches([old],'采购预算')[0],options[0].source)[0].changes).toEqual(['数字或单位变化']);
});

import {pinDifference} from '../src/core/pin-comparison';
it('按完整金额、单位和状态词高亮，保留其他原文及换行',()=>{
  const texts=['甲已批准150万元，乙50元。','甲尚未批准120美元，乙50元。'];
  const diff=pinDifference(texts[0],texts[1]);
  expect(diff.map(ps=>ps.map(p=>p.text).join(''))).toEqual(texts);
  expect(diff.map(ps=>ps.filter(p=>p.changed).map(p=>p.text))).toEqual([['已','150万元'],['尚未','120美元']]);
  const long='😀甲\n'.repeat(200);
  expect(pinDifference(long+'甲',long+'乙')[1].at(-1)).toEqual({changed:true,text:'乙'});
});

import {pinReview} from '../src/core/pin-comparison';
it('筛选前统计复合变化，分页前排序，重复原句保留独立位置',()=>{
  const old={...a,card:'memo',text:'批准采购150万元。'};
  const pin=premiseMatches([old],'采购')[0];
  const hits=comparePin(old,pin,{...old,text:old.text.repeat(6)+'批准采购160万元。尚未批准采购170万元。采购备注。'});
  const review=pinReview(hits);
  expect(review.counts).toMatchObject({'全部':9,'数字或单位':2,'状态或否定词':1,'重复原句':6,'上下文':1});
  expect(review.visible.slice(0,3).map(r=>r.number)).toEqual([8,7,9]);
  expect(pinReview(hits,'数字或单位',true).visible.map(r=>r.number)).toEqual([7,8]);
  expect(pinReview(hits,'重复原句').visible.map(r=>r.hit.start)).toEqual(hits.slice(0,6).map(h=>h.start));
  expect(pinReview([]).visible).toEqual([]);
});

import {reviewBySource} from '../src/core/pin-comparison';
it('复查按来源去重，区分人工引用与原稿关联，保留未能定位的任务',()=>{
  const source={...a,card:'one'};
  const other={...b,card:'two'};
  const f=finding('a','S1','采购预算150万元');
  f.counterCitations=[{ref:'S2',quote:'采购预算120万元'}];
  const record={claim:'PRIVATE_甲',basis:'PRIVATE_乙',recordedAt:10,outcome:'支持' as const,
    pins:[premiseMatches([source],'采购预算')[0],premiseMatches([source],'付款')[0]]};
  const trace={report:{key:'x',question:'',summary:'',disagreement:'',sourceHash:'x',models:[],sources:[source,other],rows:[f]},
    origins:['origin'],task:{id:'t',text:'',perspectives:[],findings:[f],status:'已完成' as const}};
  const t={id:'t',source:'parent',warning:'来源资料已变化',trace,record,done:true};
  const groups=reviewBySource([t,{...t,id:'u',record:undefined,done:false},{...t,id:'v',trace:undefined},{...t,id:'ok',warning:''}],[],new Map());
  expect(groups.map(g=>[g.ids.size,g.recorded,g.done,g.ready,g.missing,g.unlinked])).toEqual([[2,1,1,0,1,1],[2,1,1,0,0,2],[1,1,1,0,0,1]]);
  expect(JSON.stringify(groups)).not.toMatch(/PRIVATE|采购|万元/);
});

import {reviewTarget} from '../src/core/pin-comparison';
it('复查预览拒绝同名替代和卡片改绑，支持原文件和普通卡片',()=>{
  const file:BoardItem={id:'a',type:'file',fileId:12,fileName:'采购',filePath:'',kbId:null,text:'',x:0,y:0,w:80,h:80,z:1,color:''};
  expect(reviewTarget('file:12','a',[file]).item).toBe(file);
  expect(reviewTarget('file:12','a',[{...file,id:'b'}]).error).toContain('移除');
  expect(reviewTarget('file:12','a',[{...file,fileId:11}]).error).toContain('更换');
  expect(reviewTarget('card:a','a',[file]).error).toContain('更换');
  expect(reviewTarget('card:a','a',[{...file,type:'note',fileId:null}]).item?.id).toBe('a');
  expect(reviewTarget('entry:1',undefined,[]).error).toContain('卡片');
});

import {reviewFileChoices} from '../src/core/pin-comparison';
it('同源候选优先原卡，移除后按画布位置排序，排除同名异源及非文件卡',()=>{
  const file:BoardItem={id:'old',type:'file',fileId:12,fileName:'采购',filePath:'',kbId:null,text:'',x:0,y:100,w:80,h:80,z:1,color:''};
  const items=[file,{...file,id:'bottom',y:60},{...file,id:'top',y:10},{...file,id:'other',fileId:13},
    {...file,id:'note',type:'note' as const}];
  expect(reviewFileChoices('file:12','old',items).map(i=>i.id)).toEqual(['old','top','bottom']);
  expect(reviewFileChoices('file:12','old',items.slice(1)).map(i=>i.id)).toEqual(['top','bottom']);
  expect(reviewTarget('file:12','top',items.map(i=>({...i,fileId:14}))).error).toContain('更换');
  expect(reviewFileChoices('card:old','old',items)).toEqual([]);
  expect(items[1].id).toBe('bottom');
});

import {reviewCardLabels} from '../src/core/pin-comparison';
it('卡片标签取最内层分区，去重双向连线并排除驳回、断链和分区',()=>{
  const card:BoardItem={id:'a',type:'file',fileId:12,fileName:'采购',filePath:'',kbId:null,text:'',x:0,y:0,w:80,h:80,z:1,color:''};
  const outer:BoardItem={...card,id:'outer',type:'frame',text:'外层',w:200,h:200};
  const inner={...outer,id:'inner',text:'合同\n复查',w:100,h:100};
  const b={...card,id:'b',x:300};
  const edge={from:'a',to:'b',id:'1',label:'',color:'',arrow:'end' as const};
  expect(reviewCardLabels([card,b],[card,b,inner,outer,{...card,id:'c'}],[edge,
    {...edge,id:'2',from:'b',to:'a'},{...edge,to:'outer'},{...edge,to:'missing'},
    {...edge,to:'c',meta:{status:'rejected'}},{...edge,to:'a'}]))
    .toEqual(['合同 复查 · 关联 1 张卡片','未分组 · 关联 1 张卡片']);
});

import {searchSnapshot,snapshotScope} from '../src/core/snapshot-search';
it('快照检索排除文件头和省略段，按原文位置保留同句否定词与重复句',()=>{
  const source:Material={...a,fileVersion:{id:1,revision:2},fileScope:'focused',
    text:'[文件卡] 预算审批.txt\n正文摘要：预算待定。审批完成。预算【中间省略】审批。预算尚未审批。预算尚未审批。'};
  expect(snapshotScope(source).partial).toBe(true);
  const hits=searchSnapshot(source,'审批 预算');
  expect(hits.map(h=>source.text.slice(h.start,h.end))).toEqual(['预算尚未审批','预算尚未审批']);
  expect(hits[1].matches[0].start).toBe(source.text.lastIndexOf('预算'));
  expect(searchSnapshot(source,'预算审批')).toEqual([]);
  expect(searchSnapshot(source,'预算 预算尚未')[0].matches[0].text).toBe('预算尚未');
  expect(searchSnapshot({...source,layer:'问题'},'预算')).toEqual([]);
  expect(searchSnapshot({...source,fileScope:'unavailable'},'预算')).toEqual([]);
  expect(searchSnapshot(source,'中间省略')).toEqual([]);
});
it('自动对照与手工搜索同样排除文件名命中，正文第一句可精确定位',()=>{
  const old:Material={...a,fileVersion:{id:1,revision:2},text:'[文件卡] 预算审批.txt\n正文摘要：预算审批完成。'};
  const pin=premiseMatches([old],'预算审批')[1];
  expect(comparePin(old,pin,{...old,text:old.text.replace('预算审批完成','计划调整')})).toEqual([]);
  expect(comparePin(old,pin,old).map(h=>h.start)).toEqual([pin.start]);
});

import {materialScope,scopeWarnings} from '../src/core/material-scope';
import {verifyCitations} from '../src/core/lattice-evidence';
it('两种报告共用范围统计，缺页和截断同一来源只计算一次，问题和模型不计入资料',()=>{
  const partial:Material={...a,fileScope:'indexed',truncated:true,position:{spans:[],incomplete:true}};
  const missing:Material={...b,fileScope:'unavailable',truncated:true};
  expect(scopeWarnings([partial,missing,{...a,layer:'问题',truncated:true},{...b,layer:'自定义模型',truncated:true}]))
    .toEqual({partial:[partial],missing:[missing]});
  expect(materialScope(partial).label).toContain('索引可能缺页或截断');
  expect(materialScope({...a,text:'开头【中间省略】续文'}).partial).toBe(true);
  expect(verifyCitations('S2','采购预算120万元',[missing]).citations).toEqual([]);
  expect(auditFinding(finding('a','S2','采购预算120万元'),[missing],'采购预算120万元')).toEqual(['来源无可用正文','数值未核实 · 120万元']);
});

import {fileCountLabel} from '../src/core/material-scope';
import {citationOverview,reviewFinding} from '../src/core/lattice-evidence';
it('同一文件的多个编号和版本保留引文定位，文件去重且排除无效引用',()=>{
  const sources:Material[]=[{...a,fileVersion:{id:12,revision:1}},{...b,fileVersion:{id:12,revision:2}},
    {...a,id:'S3',fileVersion:{id:13,revision:1}},{...a,id:'S4',card:'note'}];
  const row=finding('a','S1','采购预算150万元');
  row.counterCitations=[{ref:'S2',quote:'采购预算120万元'}];
  const extra=finding('b','S3','不存在的数字');
  expect(fileCountLabel(sources)).toBe('文件 2 个 · 文件片段 3 个');
  expect(citationOverview([row,extra],sources)).toContain('文件 1 个 · 文件片段 2 个 · 引文匹配 2 个资料编号 · 2 段不同引文');
  expect(reviewFinding(row,sources).join()).toContain('正反引文来自同一文件（S1、S2）');
  expect(citationOverview([row],sources)).toContain('S1、S2 来自同一文件');
  extra.citations=[{ref:'S3',quote:'采购预算150万元'},{ref:'S4',quote:'采购预算150万元'}];
  expect(citationOverview([row,extra],sources)).toContain('文件 2 个 · 文件片段 3 个 · 引文匹配 4 个资料编号 · 2 段不同引文');
});

import {matchesReportText,reportText} from '../src/core/lattice';
it('历史统计文案仍能识别为分析卡，人工改写不被图表替代',()=>{
  const report:Report={key:'legacy',question:'采购',summary:'采购待确认',sourceHash:'hash',disagreement:'',
    sources:[{...a,fileVersion:{id:4,revision:1}}],rows:[finding('a','S1','采购预算150万元')],
    models:[{id:'a',name:'核对',version:1,method:'',limit:''}]};
  const previous=reportText(report,true);
  expect(previous).not.toContain('文件片段');
  expect(reportText(report)).toContain('文件 1 个 · 文件片段 1 个');
  expect(matchesReportText(report,previous)).toBe(true);
  expect(matchesReportText(report,reportText(report))).toBe(true);
  expect(matchesReportText(report,previous+'人工备注')).toBe(false);
});

import {searchSnapshots} from '../src/core/snapshot-search';
it('批量补查只搜索指定快照，区分截取、缺失和重复编号',()=>{
  const {rows,skipped}=searchSnapshots([a,{...a,id:'S2',text:'预算。采购',truncated:true},
    {...a,id:'S3'},{...a,id:'S3'},{...a,id:'S4'},{...a,id:'S5',layer:'问题'}],
    ['S1','S1','S2','S3','S5','S6'],'预算 采购');
  expect(rows.map(r=>[r.id,r.hits.length,r.partial])).toEqual([['S1',1,false],['S2',0,true]]);
  expect(skipped).toEqual(['S3','S5','S6']);
});

import {officeQuestion,officeFlows,templateWorkflow} from '../src/core/office-workflows';
it('修改薪酬事项并保存后保留专项流程，兼容旧模板并拒绝伪造的流程名',async()=>{
  const db=await Store.open(null,WASM);
  const id=createProject(db,'工资复核').id;
  const flow=officeFlows.find(f=>f.name==='薪酬对账')!;
  const roles=[...flow.roles,'补发金额'];
  projectTemplates(db,id,{name:'工资补发',roles,workflow:flow.name});
  const [saved]=projectTemplates(db,id);
  const prompt=officeQuestion(saved.roles.join('、'),templateWorkflow(saved.roles,saved.workflow));
  expect(prompt).toMatch(/^【薪酬对账】.*补发金额.*使用人员代号/);
  expect(templateWorkflow(flow.roles)).toBe(flow.name);
  expect(templateWorkflow(flow.roles,'')).toBe('');
  expect(()=>projectTemplates(db,id,{name:'非法',roles,workflow:'伪造'})).toThrow('有效的业务流程');
  expect(projectTemplates(db,id)).toHaveLength(1);
});

it('优先核对同一订单，同值异币和含税口径差异保留为提示',()=>{
  const lines=[
    {...a,text:'订单A12含税报价人民币100元。'},
    {...b,text:'订单B12不含税报价100美元。'},
    {...a,id:'S3',text:'订单A12含税报价CNY120元。'},
  ];
  const pairs=candidatePairs(lines);
  expect(pairs[0].b.ref).toBe('S3');
  expect(pairs[0].warnings).toEqual([]);
  expect(pairs[1].warnings).toEqual(['币种不同','含税口径不同','订单编号不同']);
  expect(candidatePairs([{...a,text:'合同付款30天。'},{...b,text:'合同付款40天。'}])[0].warnings).toEqual([]);
});
it('排除文件头、模型和同一文件，保留尾页原文位置且不跨省略标记',()=>{
  const text='付款合同.txt\n正文摘要：'+'无关说明。'.repeat(80)+'预算【中间省略】  交付日期为5月。';
  const file={...a,text,fileVersion:{id:8,revision:1}};
  const other={...b,text:'付款合同。交付时间为6月。'};
  const pairs=candidatePairs([file,other,{...other,id:'S3',layer:'自定义模型'}]);
  expect(pairs).toHaveLength(1);
  const first=pairs[0].a;
  expect(first.text).toBe('交付日期为5月');
  expect(text.slice(first.start,first.start+first.text.length)).toBe(first.text);
  expect(candidatePairs([file,{...other,fileVersion:file.fileVersion}])).toEqual([]);
});
it('审核按编号核对超过二十次的重复引文，失效位置不为金额背书',()=>{
  const quote='采购预算150万元';
  const source={...a,text:(quote+'。').repeat(50)};
  const row:Finding={model:'m',judgment:quote,counter:'',check:'',evidence:'原文匹配',
    citations:[{ref:'S1',quote,start:source.text.lastIndexOf(quote)}]};
  expect(auditFinding(row,[source])).toEqual([]);
  expect(auditFinding(row,[{...source,text:'变更'+source.text}])).toEqual(['编号位置未通过复核','数值未核实 · 150万元']);
});
