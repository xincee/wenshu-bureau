import fs from 'node:fs';
import path from 'node:path';
import * as es from 'esbuild';

import {execFileSync} from 'node:child_process';
const d='../wenshu-merge-090/',base=d+'merged/',r=base+'dist/renderer/',read=f=>fs.readFileSync(f,'utf8'),write=fs.writeFileSync;
fs.rmSync(base,{recursive:true,force:true});
fs.cpSync(d+'app',base,{recursive:true});
const manifest=JSON.parse(read(base+'package.json'));
write(base+'package.json',JSON.stringify({...manifest,version:'0.10.1'},null,2));
let main=read(base+'dist/main.js'),ui=read(d+'ui.js');
function change(s,a,b){if(s.split(a).length!==2)throw Error(a+' matches '+(s.split(a).length-1));return s.replace(a,()=>b)}
const m=(a,b)=>main=change(main,a,b),u=(a,b)=>ui=change(ui,a,b);
const extra=("getState dashboard restoreBackupFile dbIntegrityCheck privacyAudit migrationChecklist exportMigrationChecklist invoiceList invoiceDelete invoiceSaveCsv showPathInFolder revealPath openUrl previewDocText retryFailedContent attendanceCarryFixedPay payrollSaveCsv listOfficeSheets hrList hrSave hrDelete hrChecklists hrToggleChecklist hrAddChecklist hrDeleteChecklist hrOffboardingPack hrSummary hrSaveCsv commitList commitSave commitDelete commitLogs commitComplete commitSummary commitSaveCsv advList advSave advDelete advSettle expList expGet expSave expSetStatus expDelete expSummary expSaveCsv expCreateForm reqList reqGet reqSave reqDelete reqSaveQuote reqDeleteQuote reqSelectQuote reqSetStatus reqReceive reqSummary reqSaveCsv reqCreateForm decisionAgenda recheckOrder saveComparison recordOrderChoice previewOrderCard postOrderCard boardFileTextState customerLog lineRules ledgerSettings attendanceMonth chooseOfficeSheet officeSheets projectTemplates projectReviewFocus projectScheduleDecision latticeFileDates latticeFileValues retryBoardText getBoard previewProjectShare previewShareDiagram discardShareDiagram saveProjectShare boardHarvestAnalyze boardHarvestApply boardAnalyzeRelation latticeFileRecovery projectDeadlineLimit projectBudgetLimit latticeFileCheck latticePreview latticeRun latticeRevoke latticeReview boardAnalyzeSynthesis boardDiscoverConnections boardUpdateItemMeta mindmapList mindmapGet mindmapCreate mindmapSave mindmapDelete mindmapAddFiles mindmapDetectRelations mindmapGenerate mindmapSearch mindmapsForFile mindmapExportMd mindmapExportSvg mindmapPlanOrganize mindmapExecuteOrganize").split(" ");
m('this.lastContent = { id: Number(r.id), name: String(r.name),','this.emit({type:"file-text-updated",fileId:Number(r.id)});this.lastContent = { id: Number(r.id), name: String(r.name),');
m('this.lastContent = { id, name: String(f?.name ?? ""),','this.emit({type:"file-text-updated",fileId:id});this.lastContent = { id, name: String(f?.name ?? ""),');
console.log(extra.join(' '));
m('Math.abs(ex.mtime - s.mtime) > 1e3','ex.mtime !== s.mtime');
m('if (!ipcAllowed(method) ||', 'if(method==="batchOrders")return require("./extension.js").batchOrders(api,args[0],args[1],saveOrder);if(method==="extractOrders")return require("./extension.js").extractOrders(api,args[0],args[1],{readDataFile,extractDocText,cellText,findHeader,guessMapping,dateText},args[2]);if(method==="archiveOrders")return require("./extension.js").archiveOrders(api,...args);if(method==="excelTrace")return require("./extension.js").trace(api,args[0],args[1],readDataFile,cellText);if(method==="undoImport")return require("./extension.js").undoImport(api,args[0],args[1]);if(method==="orderSourceText")return require("./extension.js").orderSourceText(api,args[0],args[1],partialHash);if(method==="orderSources")return require("./extension.js").orderSources(api,...args);if(method==="salesInbox")return require("./extension.js").inbox(api.store,...args);if('+JSON.stringify(extra)+'.includes(method))return require("./extension.js").call(api,method,args); if (!ipcAllowed(method) ||');
for(const name of ['sanitizeItemMeta','sanitizeEdgeMeta']){
 const i=main.indexOf('function '+name+'(raw) {'),j=main.indexOf('return Object.keys(out).length',i);
 if(i<0||j-i>6000||j<i)throw Error(name);
 main=main.slice(0,j)+'Object.assign(out,require("./extension.js").'+name+'(raw)||{}); '+main.slice(j);
}
const fields={closedAt:'成交时间',customerPO:'客户订单号',quoteNo:'报价单号',terms:'付款条件',tradeTerms:'贸易条款',destination:'收货地址',invoiceNo:'发票号',afterSale:'售后记录'};
const keys=JSON.stringify(Object.keys(fields));
const anchor='T("shipBy", "预计发货日期", "date")';
u(anchor,anchor+Object.entries(fields).map(([k,v])=>', T("'+k+'","'+v+'","'+(k==='closedAt'?'datetime-local':'text')+'")').join(''));
m('dateValue(sale.confirmed, true);',`dateValue(sale.confirmed,true);
 for(const key of ${keys}) sale[key]=clean(sale[key],1000);
 if(sale.closedAt){if(!/^\\d{4}-\\d{2}-\\d{2}T(?:[01]\\d|2[0-3]):[0-5]\\d$/.test(sale.closedAt))throw Error("成交时间无效");dateValue(sale.closedAt.slice(0,10));}`);
const ship='(0, me.jsxs)("label", { children: ["承运方 / 船公司"';
u(ship,'(0,me.jsxs)("label",{children:["发货时间",(0,me.jsx)("input",{type:"time",value:ea.time||"",onChange:x=>yt({...ea,time:x.target.value})})]}),'+ship);
u('ie.date || "未记日期"','[ie.date||"未记日期",ie.time].filter(Boolean).join(" ")');
m('const s = { id: clean(input.token), date: dateValue(input.date), carrier:',String.raw`if(input.time&&!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.time))throw Error("发货时间无效");
 const s = { id: clean(input.token), date: dateValue(input.date), time:clean(input.time), carrier:`);
const pay='(0, me.jsxs)("label", { children: [o ? "本次回款"';
u(pay,`o&&(0,me.jsxs)("label",{children:["回款类型",(0,me.jsx)("select",{id:"ws-payment",children:["未分类","首付款","尾款","其他"].map(k=>(0,me.jsx)("option",{value:k,children:k},k))},e.id+$e)]}),`+pay);
u('A.tradeTransfer(e.id, { token: $e,','A.tradeTransfer(e.id, { paymentKind:o?document.getElementById("ws-payment").value:"", token: $e,');
u('e.transfers.map((ie) => (0, me.jsxs)("div", { className: "trade-request", children: [ie.date,','o&&(0,me.jsx)("p",{children:["首付款","尾款","其他","未分类"].map(k=>k+" "+Lt(e.transfers.filter(t=>!t.voidReason&&(t.paymentKind||"未分类")===k).reduce((a,t)=>a+t.cents,0))).join(" · ")}),e.transfers.map((ie) => (0, me.jsxs)("div", { className: "trade-request", children: [ie.date,o?" "+(ie.paymentKind||"未分类"):"",');
m('const prior = order.transfers.find((x3) => x3.id === t2.id);','if(order.kind==="销售"&&["首付款","尾款","其他"].includes(input.paymentKind))t2.paymentKind=input.paymentKind;const prior = order.transfers.find((x3) => x3.id === t2.id);');
m('ledger.addRow(headers);','if(sales)headers.push(...'+JSON.stringify(Object.values(fields))+',"实收首付款","实收尾款");ledger.addRow(headers);');
m('v.products, v.due, v.note] :','v.products,v.due,v.note,...'+keys+'.map(k=>s?.[k]||""),...["首付款","尾款"].map(k=>v.transfers.filter(t=>!t.voidReason&&t.paymentKind===k).reduce((a,t)=>a+t.cents,0)/100)] :');
m('ships.addRow(shipHeaders);','ships.addRow([...shipHeaders,"发货时间"]);');
m('sh.voidReason || ""]);','sh.voidReason || "",sh.time||""]);');
// Keep SUMIFS and older spreadsheet importers on their original column positions.
const flowHeader=main.split('\n').find(line=>line.trim().startsWith('flow.addRow(['));
m(flowHeader,flowHeader.replace(']);',',"回款类型"]);'));
m('t2.voidReason || ""]);','t2.voidReason || "",sales?t2.paymentKind||"未分类":""]);');
u('function wE({ kind: e, ai: t, onOpen: a, initialId: n = "" }) {',
  'function wE({ kind: e, ai: t, onOpen: a, initialId: n = "" }) { const [dateBasis,setDateBasis]=(0,bn.useState)("ordered");');
u('(!p || ce.date.startsWith(p))','(!p || (!s || dateBasis==="ordered" ? ce.date.startsWith(p) : dateBasis==="closed" ? ce.sale?.closedAt?.startsWith(p) : ce.shipments.some(sh=>!sh.voidReason&&sh.date?.startsWith(p))))');
u('s ? "下单月份" : "合同月份"', 's ? (0,ot.jsx)("select",{"aria-label":"月份依据",value:dateBasis,onChange:e=>setDateBasis(e.target.value),children:[["ordered","下单月份"],["closed","成交月份"],["shipped","发货月份"]].map(([value,label])=>(0,ot.jsx)("option",{value,children:label},value))}) : "合同月份"');
u('[ce.number, ce.sale?.platform, ce.sale?.renderNo, ce.products,','[ce.number,ce.sale?.customerPO,ce.owner,...ce.lines.map(line=>line.model), ce.sale?.platform, ce.sale?.renderNo, ce.products,');
m('return { lines: [line2], shipments };',`
 if(s?.model)line2.model=s.model;
 if(s?.spec)line2.spec=s.spec;
 if(s?.unit)line2.unit=s.unit;
 const migrated=[line2];
 for(const item of Array.isArray(s?.additional)?s.additional:[]){
   const id=String(migrated.length+1);
   const {shipped:qty,...stage}=statusSeed(status,Number(item.quantity),note);
   migrated.push({id,model:item.model,spec:item.spec||"",unit:item.unit||"",quantity:item.quantity,price:twoDecimals(item.price),...stage});
   if(qty&&shipments.length)shipments[0].items.push({line:id,quantity:qty});
 }
 if(shipments.length&&s?.shippedAt)Object.assign(shipments[0],{date:s.shippedAt.slice(0,10),time:s.shippedAt.slice(11,16),carrier:s.carrier||"",tracking:s.tracking||"",note:"旧订单发货记录"});
 return {lines:migrated,shipments};`);
m('mapping: guessMapping(headers, kind) }','...require("./extension.js").recall(this.store,kind,headers,guessMapping(headers,kind)) }');
m('const p = this.tradeImportPlan(kind, sheet, mapping, defaults);','const p = this.tradeImportPlan(kind, sheet, mapping, defaults);const token=import_node_crypto9.randomUUID();this.tradeImportFile.review={token, snapshot:JSON.stringify([kind,sheet,mapping,defaults,this.tradeImportFile.sheets,p])};');
m('return { ...p, rows: p.rows.map(({ input, receipts, seeds, shipments, ...r })','return { ...p, token, rows: p.rows.map(({ input, receipts, seeds, shipments, ...r })');
m('for (const r of rows2) {\n    const get = (h) => r[col.get(h)] ?? null;', 'for (const [index,r] of rows2.entries()) {\n    const get = (h) => r[col.get(h)] ?? null;get.ref={name,line:index+2,header:0,indices:[...col.values()]};');
m('fromSheet = lineRows?.get(key);','fromSheet = lineRows?.get(key);row.related=[...(fromSheet||[]),...(fromSheet&&shipRows?.get(key)||[]),...(flows?.get(key)||[])].map(g=>g.ref);');
const traceAnchor='(0, me.jsxs)("p", { children: [e.owner, "　", o ? "" : e.delivery] })';
u(traceAnchor,traceAnchor+', (0,me.jsx)(Unified.TracePanel,{id:e.id},e.id)');
m('function runImport(store, plan) {','function runImport(store, plan, kind, writeTrace) {const ids=[];');
m('id = saveOrder(store, row.input);','id = saveOrder(store, row.input);ids.push(id);writeTrace(store,id,row);');
m('      imported++;\n    }\n  });\n  store.save();','      imported++;\n    }\n    require("./extension.js").recordImport(store,kind,ids);\n  });\n  store.save();');
u('children: [(0, vt.jsxs)("div", { className: "ti-pick"','children: [(0,vt.jsx)(Unified.ImportUndo,{kind:e,done:n}),(0, vt.jsxs)("div", { className: "ti-pick"');
const first=main.indexOf('  async tradeImportCommit(kind, sheet, mapping, defaults) {');
const last=main.indexOf('    this.hooks.trayRefresh?.();',first);
if(first<0||last-first>800||last<first)throw Error("trade import hook");
main=main.slice(0,first)+`  async tradeImportCommit(kind,sheet,mapping,defaults,token){
 const source=this.tradeImportFile,review=source?.review;
 if(!token||review?.token!==token)throw Error("请重新预览后再确认");
 const store=this.store;
 const ext=require("./extension.js"),hash=await ext.fileHash(source.file);
 const fresh=await readDataFile(source.file);
 if(hash!==await ext.fileHash(source.file))throw Error("表格已变化，请重新预览");
 if(this.store!==store||this.tradeImportFile!==source||source.review!==review)throw Error("预览已过期，请重新选择文件");
 const plan=planImport(store,kind,fresh,sheet,mapping,defaults,ymd());
 if(JSON.stringify([kind,sheet,mapping,defaults,fresh,plan])!==review.snapshot)throw Error("表格或台账已变化，没有导入。请重新选择文件核对预览");
 const grid=fresh.find(s=>s.name===sheet).grid;
 const headers=grid.rows[findHeader(grid.rows,kind)].map(v=>cellText(v));
 const r=runImport(store,plan,kind,ext.traceWriter(source.file,hash,fresh,sheet,findHeader(grid.rows,kind),mapping,cellText));
 source.review=null;
 if(r.imported)try{require("./extension.js").learn(store,kind,headers,mapping)}catch{console.warn("未保存列匹配")}
`+main.slice(last);
u('A.tradeImportCommit(e, o, r, { company: d, currency: u })','K("tradeImportCommit",e,o,r,{company:d,currency:u},f.token)');
u('s ? s.file : "可以是以前自己做的台账','s ? s.file+(s.sheets.find(v=>v.name===o)?.remembered?" · 已沿用上次列匹配，请核对预览":" · 成功导入后记住唯一表头的列匹配") : "可以是以前自己做的台账');
const retention='[7,14,30].includes(cfg.autoBackupKeep)?cfg.autoBackupKeep:7';
m('{ lastAt: force ? 0 : cfg.lastAutoBackupAt, force }','{keep:'+retention+',lastAt:force?0:cfg.lastAutoBackupAt,force}');
m('const o = { dbBytes: this.store.export(), app: import_electron4.app.getVersion(), roots: this.fullBackupRoots() };','const cfgKeep=this.store.getConfig().autoBackupKeep;const o={keep:[7,14,30].includes(cfgKeep)?cfgKeep:7,dbBytes:this.store.export(),app:import_electron4.app.getVersion(),roots:this.fullBackupRoots()};');
u('各保留最近 7 份。完整备份可以','按所选份数轮换保留。完整备份可以');
u('the last 7 of each are kept','retention follows your selection');
u('先在左侧「添加文件夹」','先用顶部「添加文件夹」');
u('可在左侧「整理记录」','可在「更多工具 → 整理记录」');
u('## 0.9.0（2026-12）','## 0.10.1（2026-12）\n- 补齐办公预警、快捷入口联动、多选拖出与文字识别重试。行政模块分组显示。\n- 左侧保留五个常用入口。文件夹和收件箱在文件中心，其余模块可从工作台搜索。\n- 业务订单支持按成交和实际发货月份筛选。修正 Excel 回款公式列位置。\n- 行政台账可查报销关联，考勤支持同步花名册。\n\n## 0.9.0（2026-12）');
write(base+'dist/main.js',main);
const launch='(0, PA.createRoot)(document.getElementById("root")).render((0, FA.jsx)(_A, {}));';
u('za.length > 0 && (0, me.jsxs)("div", { className: "trade-ship"',`o&&e.sale&&(0,me.jsx)("div",{className:"trade-grid",children:Object.entries(${JSON.stringify(fields)}).filter(([k])=>e.sale[k]).map(([k,v])=>(0,me.jsxs)("div",{children:[v,"　",k==="closedAt"?e.sale[k].replace("T"," "):e.sale[k]]},k))}),za.length > 0 && (0, me.jsxs)("div", { className: "trade-ship"`);
const define={'process.env.SUKU_DEFAULT_THEME':'"standard"','process.env.NODE_ENV':'"production"'};
await es.build({entryPoints:['scripts/merge090/extension.ts'],outfile:base+'dist/extension.js',platform:'node',external:['electron'],bundle:true,define});
const code=await es.build({entryPoints:['scripts/merge090/unified.tsx'],bundle:true,write:false,globalName:'Unified',define,jsx:'automatic',plugins:[{name:'native',setup(build){
 build.onResolve({filter:/^react(\/jsx-runtime)?$/},a=>({path:a.path,namespace:'shared'}));
 build.onLoad({filter:/.*/,namespace:'shared'},a=>({contents:'module.exports=window.wsReact.'+(a.path==='react'?'core':'jsx')}));
 build.onLoad({filter:/\/Admin.tsx$/},({path:p})=>({loader:'tsx',contents:change(read(p),"import {TradeDesk} from './TradeDesk';","const TradeDesk=(window as any).wsOrders;")}));
 build.onLoad({filter:/\/i18n.tsx$/},({path:p})=>({loader:'tsx',contents:change(read(p),'return useContext(LocaleContext);','return (window as any).wsLocale();')}));
 build.onLoad({filter:/\/Projects.tsx$/},({path:p})=>({loader:'tsx',contents:change(read(p),'        <button className="btn btn-sm" onClick={async () => { await boardApi.current?.flush(); setExporting(true); }}',`        <button className="btn btn-sm" data-testid="project-tools" onClick={async()=>{await boardApi.current?.flush();arguments[0].openTools()}}>图表与推演</button>
        <button className="btn btn-sm" onClick={async () => { await boardApi.current?.flush(); setExporting(true); }}`)}));
 build.onLoad({filter:/\/Workbench.tsx$/},({path:p})=>({loader:'tsx',contents:"import {Quick} from '../../scripts/merge090/Quick';\n"+change(read(p),'      {matching.filter(g=>g.cards.length).map((g) => (',`      {!privacyMode&&<Quick key={state.dataDir} scope={state.dataDir} open={(id:string)=>arguments[0].open('business',id)} showCard={arguments[0].showCard} refreshProjects={arguments[0].refreshProjects} ready={state.ai.ready}/>}
      {matching.filter(g=>g.cards.length).map((g) => (`)}));
}}]});
u(launch,`window.wsLocale=Je;window.wsReact={core:ht(),jsx:_e()}; window.wsExtract=async text=>{const approval=await ml({purpose:"trade-extract",text});return approval?await A.tradeExtract(text,approval):null};window.wsOrders=wE;window.wsTools=MA;
${code.outputFiles[0].text}
${launch}`);
u('(0, G.jsx)(IE, { state: e, onGo: aa,','(0, G.jsx)(Unified.Home, { navigate:Be,openSeal:sealId=>N({type:"seal",sealId}),refreshProjects:()=>et(),showCard:(id,item)=>{Be({kind:"project",id,item});ca()},open:(type,orderId)=>N({type,orderId}),state: e, onGo: aa,');
u('(0, G.jsx)(MA, { projectId: n.id,','(0, G.jsx)(Unified.Project, { openOrder:Ke?undefined:(orderId)=>N({type:"business",orderId}),projectId: n.id,');
u('b?.type === "seal" && (0, G.jsx)(RE,','(0,G.jsx)(Unified.Hosts,{}),!Ke&&["business","payroll","attendance"].includes(b?.type)&&(0,G.jsx)(Unified.Office,{state:e,type:b.type,contacts:b.contacts,orderId:b.orderId,onClose:()=>{N(null);window.dispatchEvent(new Event("sales-update"))}},b.type),b?.type === "seal" && (0, G.jsx)(RE,');
const social='(0, G.jsx)(Qa, { icon: "share", label: ue("社媒素材"';
u(social,`!Ke&&[["business","业务台账","book"],["attendance","人事考勤","clock"],["payroll","财务薪资","grid"]].map(([type,label,icon])=>(0,G.jsx)(Qa,{icon,label,on:b?.type===type,onClick:()=>N({type}),testid:"nav-"+type},type)),`+social);
u('let [n, s] = (0, lt.useState)({ kind: "home" }), [i, o] = (0, lt.useState)(kf)','let [n, s] = (0, lt.useState)({ kind: "workbench" }), [i, o] = (0, lt.useState)(kf)');
u('(0, st.jsxs)("div", { className: "trade-grid", children: [y("company",','(0, st.jsxs)(Unified.OrderFields, { children: [y("company",');
u('className: "trade-editor", disabled: b, children: [(0, st.jsxs)', 'className: "trade-editor ws-order-editor", disabled: b, children: [(0, st.jsxs)');
u('let Ge = i.find((ce) => ce.id === J);',`let Ge = i.find((ce) => ce.id === J);
(0,bn.useLayoutEffect)(()=>{const box=document.querySelector(".ws-business .modal-body");if(box&&(Ge||U!==null))box.scrollTop=0},[Ge?.id,U]);`);
// Put save beside close, within reach even on short screens.
const saveFirst=ui.indexOf('(0, st.jsxs)("button", { className: "trade-primary", onClick:',ui.indexOf('className: "trade-editor ws-order-editor"'));
const saveLast=ui.indexOf('] });',ui.indexOf('children: ["保存", r ? "销售订单" : "采购合同"]',saveFirst));
if(saveFirst<0||saveLast<saveFirst||saveLast-saveFirst>450||ui.slice(saveFirst-2,saveFirst)!==', ')throw Error('order action changed');
const action=ui.slice(saveFirst,saveLast);
ui=ui.slice(0,saveFirst-2)+ui.slice(saveLast);
const closeOrder='(0, st.jsx)("button", { onClick: i, children: "关闭" })] }), r && s && !t';
u(closeOrder,'(0,st.jsxs)("div",{className:"ws-order-actions",children:[(0,st.jsx)("button",{onClick:i,children:"关闭"}),'+action+']})] }), r && s && !t');
u('(0, G.jsxs)("nav", { className: "sidebar", children:', '(0, G.jsxs)(Unified.Sidebar, { nav:n,modal:b,privateMode:Ke,english:ce==="en",go:N, children:');
u('title: d ?? a, "data-testid": p, children: [e ?', 'title: d ?? a, role:"button", tabIndex:m?-1:0, "aria-current":s?"page":void 0, onKeyDown:event=>{if(!m&&event.target===event.currentTarget&&(event.key==="Enter"||event.key===" ")){event.preventDefault();event.currentTarget.click()}}, "data-testid": p, children: [e ?');
u('go: Yi, onSelect: (L) => u(L)', 'go:route=>route.kind==="admin"?Be({kind:"admin",open:{tab:route.tab,id:route.recordId}}):Yi(route), onSelect: (L) => u(L)');
u('function ZD({ f: e, selected:', 'function ZD({ dragIds, f: e, selected:');
u('window.suku.startDrag([e.id])','window.suku.startDrag(dragIds||[e.id])');
u('(0, tt.jsx)(ZD, { f: q,','(0, tt.jsx)(ZD, { dragIds:t.has(q.id)?[...t]:[q.id],f: q,');
u('re && re.total > re.done && (0, G.jsxs)("span", { className: "scan-status"', '(0,G.jsx)(Unified.FailedText,{status:re,english:ce==="en"}),re && re.total > re.done && (0, G.jsxs)("span", { className: "scan-status"');
u('n.kind === "home" && !e.roots.length ?', 'n.kind === "home" && !e.roots.length && !Unified.hasOfficeWork(e.ops,Ke) ?');
// Swap only views with matching contracts. Preserve legacy sales, split shipments and full backups.
for(const [native,view] of Object.entries({Dx:'HomeView',tT:'WorkLogView',Vx:'RulesView',Nx:'SocialView',DE:'VaultView',xx:'KnowledgeView',Ix:'Detail',$x:'QuickLook',vx:'RemindersView'})){
 u('(0, G.jsx)('+native+', {','(0, G.jsx)(Unified.'+view+', {'+(native==='Dx'?'privacyMode:Ke,':native==='vx'?'onNavigate:route=>Be(route.kind==="project"?{kind:"project",id:route.projectId,item:route.itemId}:route.kind==="admin"?{kind:"admin",open:{tab:route.tab,id:route.recordId}}:{kind:"social"}),':''));
}
u('(0, G.jsx)(EE, { state: e, dataVersion: Ea, open: n.kind === "admin" ? n.open : void 0,','(0,G.jsx)(Unified.AdminView,{state:e,dataVersion:Ea,privacyMode:Ke,initialTab:n.open?.tab,initialRecordId:n.open?.id,');
u('n("数据与备份", "Data & Backup") }) }),','n("数据与备份", "Data & Backup") }) }),(0,C.jsx)(Unified.Integrity,{state:e,refresh:t,backups:s}),');
write(r+'app.js',ui);
for(const f of ['share-canvas.html','share-canvas.js','share-document.png','theme/file-types.svg','theme/folio.png','theme/bureau.css'])fs.copyFileSync('dist/renderer/'+f,r+f);
const adminCss=read('src/renderer/v5.css');
const adminStart=adminCss.indexOf('.v5-office-nav-groups');
if(adminStart<0)throw Error('administration styles missing');
fs.appendFileSync(r+'v5.css','\n'+adminCss.slice(adminStart));
for(const f of ['office-forms.css','office-agenda.css'])write(r+f,read('src/renderer/'+f));
const localCss=read('src/renderer/styles.css');
const start=localCss.indexOf('/* Board analysis and source review */');
if(start<0)throw Error('分析与考勤样式缺失');
fs.appendFileSync(r+'styles.css','\n'+localCss.slice(start));
write(r+'theme/bureau.css',read('src/renderer/theme/bureau.css')+'\n'+read('scripts/merge090/quick.css')+'\n'+read('src/renderer/workspace.css')+'\n'+read('src/renderer/mindmap.css'));
write(r+'index.html',change(read(r+'index.html'),'</head>','<link rel="stylesheet" href="theme/bureau.css"/></head>'));
const legacyDir='scripts/merge090/legacy/node_modules/';
write(base+'OFFICE-NOTICES.txt',fs.readdirSync(legacyDir).filter(n=>!n.startsWith('.')).map(n=>n+'\n'+read(legacyDir+n+(n==='saxes'?'/README.md':'/LICENSE'))).join('\n\n'));
execFileSync('node_modules/.bin/asar',['pack',base,d+'merged.asar']);
