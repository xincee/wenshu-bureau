import {AdminView} from '../../src/renderer/Admin';
import React,{useState,useEffect} from 'react';
import {WorkbenchView} from '../../src/renderer/Workbench';
import {ProjectView} from '../../src/renderer/Projects';
import {Attendance} from '../../src/renderer/Attendance';
import {Modal,ConfirmHost,Toasts,ContextMenuHost,PromptHost} from '../../src/renderer/ui';
import {CustomerLog} from '../../src/renderer/CustomerLog';
import {HelpCenterModal, type HelpTarget} from '../../src/renderer/HelpCenterModal';
import {MindMapView} from '../../src/renderer/MindMapView';
import {OrderLink} from '../../src/renderer/ShippingTrial';
import {api} from '../../src/renderer/api';

const Orders=(window as any).wsOrders,MA=(window as any).wsTools;
export function Hosts(){
 const [helpOpen,setHelpOpen]=useState(false);
 useEffect(()=>{
  const onKey=(e:KeyboardEvent)=>{
   const el=e.target as HTMLElement|null;
   if(el&&(el.tagName==='INPUT'||el.tagName==='TEXTAREA'||el.tagName==='SELECT'||el.isContentEditable))return;
   if((e.key==='?'&&!e.ctrlKey&&!e.metaKey&&!e.altKey)||e.key==='F1'){
    e.preventDefault();
    setHelpOpen(v=>!v);
   }
  };
  window.addEventListener('keydown',onKey);
  return ()=>window.removeEventListener('keydown',onKey);
 },[]);
 return <>
  <ConfirmHost/><PromptHost/><ContextMenuHost/><Toasts/>
  {helpOpen&&<HelpCenterModal privacyMode={false} onClose={()=>setHelpOpen(false)} onOpenOnboarding={()=>setHelpOpen(false)} onOpenPalette={()=>{setHelpOpen(false);window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true}));}} onNavigate={(t:HelpTarget)=>{setHelpOpen(false);window.dispatchEvent(new CustomEvent('ws-help-nav',{detail:t}));}}/>}
 </>;
}
export function Home(p:any){
 const [tab,choose]=useState(''),[revision,bump]=useState(0),[mindmapOpen,setMindmapOpen]=useState(false);
 const pages:Record<string,string>={hr:'员工花名册',commitments:'到期事项与车辆',expenses:'报销与备用金',procurement:'请购与比价'};
 const label=pages[tab];
 const leave=(key:string)=>{choose('');p.onGo(key)};
 useEffect(()=>{if(p.privacyMode){choose('');}},[p.privacyMode]);
 useEffect(()=>{
  const onHelpNav=(e:Event)=>{
   const t=(e as CustomEvent<HelpTarget>).detail;
   if(!t)return;
   if(t.kind==='mindmap')setMindmapOpen(true);
   else if(t.kind==='admin'){if(pages[t.tab])choose(t.tab);else p.navigate?.({kind:'admin',open:{tab:t.tab}});}
   else if(['business','attendance','payroll'].includes(t.kind))p.open?.(t.kind);
   else if(t.kind==='seal')p.openSeal?.();
   else p.onGo?.(t.kind);
  };
  window.addEventListener('ws-help-nav',onHelpNav);
  return ()=>window.removeEventListener('ws-help-nav',onHelpNav);
 },[]);
 return <OrderLink.Provider value={p.privacyMode?undefined:id=>p.open('business',id)}>
  <WorkbenchView {...p} openSection={key=>p.navigate(key==='inbox'?{kind:'inbox'}:{kind:'admin',open:{tab:key}})} onGo={(k:any)=>k==='mindmap'?setMindmapOpen(true):pages[k]?choose(k):['business','attendance','payroll'].includes(k)?p.open(k):p.onGo(k)}/>
  {label&&!p.privacyMode&&<Modal title={label} width={1200} onClose={()=>choose('')}>
   <div className="ws-office-dialog" style={{height:'72vh',overflow:'auto'}}>
    <AdminView initialTab={tab as React.ComponentProps<typeof AdminView>['initialTab']} state={p.state}
     dataVersion={revision} onSelectFile={id=>api.openFile(id)} onChanged={()=>{bump(x=>x+1);p.refreshProjects()}}
     onOpenSocial={()=>leave('social')} onOpenVault={()=>leave('vault')} onOpenSealStudio={id=>{choose('');p.openSeal(id)}}
     onOpenAttendance={()=>{choose('');p.open('attendance')}}/>
   </div>
  </Modal>}
  {mindmapOpen&&<Modal title="文件思维导图" width={1280} onClose={()=>setMindmapOpen(false)}>
   <div className="ws-office-dialog" style={{height:'76vh',display:'flex'}}>
    <MindMapView state={p.state} privacyMode={Boolean(p.privacyMode)} onPreviewFile={id=>api.openFile(id)} onLocateFile={id=>api.showInFolder(id)} onChanged={()=>{bump(x=>x+1);p.refreshProjects?.()}}/>
   </div>
  </Modal>}
 </OrderLink.Provider>
}
export function Project(p:any){
 const [tools,show]=useState(false),[revision,update]=useState(0);

 return <><OrderLink.Provider value={p.openOrder}><ProjectView key={revision} {...p} openTools={()=>show(true)}/></OrderLink.Provider>{tools&&<Modal title="图表、情景推演与语义关联" width={1360} onClose={()=>{show(false);update(v=>v+1);p.onChanged()}}>
 <div style={{height:'72vh',display:'flex',flexDirection:'column'}}><MA {...p}/></div></Modal>}</>
}
export {Sidebar} from './Sidebar';
export {MindMapView,HelpCenterModal};
export function Office({state,type,onClose,orderId,contacts}:any){
 const [crm,set]=useState(false),[id,select]=useState(orderId||''),[orders,list]=useState<any[]>([]),[err,error]=useState('');
 useEffect(()=>{if(contacts)void follow()},[contacts]);
 if(type!=='business')return <Attendance project={null} files={[]} workspace={type} projects={state.projects.filter((p:any)=>p.boardSkin!=='clue'&&p.decisionClosedAt===undefined)} onClose={onClose}/>;
 async function follow(){
 try{list((await api.tradeList()).filter(o=>o.kind==='销售').map((o:any)=>({...o,sale:{...o.sale,model:o.lines.map((l:any)=>l.model).join(' / '),additional:[]}})));set(true)}catch(e){error(String(e))}
 }
 return <Modal className="ws-business" title="业务台账" width={1180} onClose={onClose}>
 <div className="business-tabs">
 <button aria-pressed={!crm} onClick={()=>set(false)}>销售订单</button>
 <button aria-pressed={crm} onClick={follow}>客户跟进</button>{err}</div>
 {crm?<CustomerLog orders={orders} open={key=>{select(key);set(false)}}/>:<Orders kind="销售" ai={state.ai.ready} initialId={id} onOpen={onClose}/>}
 </Modal>
}

export function OrderFields({children}:any){
 const groups=['客户与订单','交付与结算','渠道与生产','条款与补充信息'];
 const bins:React.ReactNode[][]=groups.map(()=>[]);
 function collect(nodes:any){
  React.Children.forEach(nodes,node=>{
   if(!node)return;
   if(node.type===React.Fragment)return collect(node.props.children);
   const label=node.props?.children?.[0];
   const group=node.type==='datalist'||['公司','客户','供应商','订单号（留空自动编号）','合同号','业务员','经办人','下单日期','签约日期','币种','成交时间','客户订单号'].includes(label)?0:
    ['预计发货日期','回款到期日','付款到期日','运费','约定预付款','开户银行','收款账号','交付备注'].includes(label)?1:
    ['渠道','订单用途','工艺','渲染图编号','业务前缀','阿里编码','报价单号','确认日期'].includes(label)?2:3;
   bins[group].push(node);
  });
 }
 collect(children);
 const section=(fields:any[],i:number)=>fields.length?<section key={i}><h4>{groups[i]}</h4><div className="trade-grid">{React.Children.toArray(fields)}</div></section>:null;
 return <div className="ws-order-fields">{bins.slice(0,2).map(section)}
 <details className="ws-more-order"><summary>渠道、工艺、付款条件及其他信息</summary>{section(bins[2],2)}{section(bins[3],3)}</details>
 </div>
}

export function ImportUndo({kind,done}:any){
 const [preview,set]=useState<any>(null),[busy,lock]=useState(false),[error,warn]=useState('');
 async function run(token?:string){
  lock(true);warn('');
  try{
   const result=await (window as any).suku.call('undoImport',kind,token);
   if(token)done('已撤销导入，共 '+result.removed+' 条。');
   else if(!result)warn('没有可撤销的导入记录。');
   else set(result);
  }catch(e){set(null);warn(String(e))}
  finally{lock(false)}
 }
 return <div style={{margin:'10px 0'}}>
 <button className="btn btn-sm" disabled={busy} onClick={()=>preview?set(null):run()}>{preview?'收起预览':'撤销上次导入'}</button>
 {error&&<span role="status"> {error}</span>}
 {preview&&<section style={{padding:12,background:'var(--bg)'}}>
 <strong>{new Date(preview.at).toLocaleString()} · {preview.rows.length} 条{kind}单据</strong>
 <p>撤销会移除以下单据及随表导入的收付款和发货记录。原文件和跳过的重复单据会保留。</p>
 <div style={{maxHeight:200,overflow:'auto'}}>{preview.rows.map((r:any,i:number)=><div key={i} style={{padding:'5px 0'}}>{r.number}　{r.party}　收付款 {r.transfers} 笔　发货 {r.shipments} 次　<strong>{r.reason}</strong></div>)}</div>
 {preview.rows.some((r:any)=>r.reason)?<p role="alert">有单据发生变化或已关联其他记录，整批保留。</p>:<button className="btn" disabled={busy} onClick={()=>run(preview.token)}>确认撤销 {preview.rows.length} 条</button>}
 </section>}
 </div>
}

export function TracePanel({id}:any){
 const [info,set]=useState<any>(null),[busy,lock]=useState(false),[error,warn]=useState('');
 const [selected,select]=useState<any>(null);
 const [plan,preview]=useState<any>(null),[all,scope]=useState(false),[result,notice]=useState<any>(null);
 const read=(full:boolean|"relink"|{action:string,token:string,all?:boolean})=>(window as any).suku.call('excelTrace',id,full);
 useEffect(()=>{let live=true;read(false).then((v:any)=>{if(live)set(v)}).catch(()=>{if(live)warn('来源读取失败')});return ()=>{live=false}},[id]);
 async function verify(){
  select(null);lock(true);warn('');
  try{set(await read(true))}catch{warn('核对失败，请重新打开订单')}finally{lock(false)}
 }
 async function relink(){
  lock(true);warn('');
  try{const next=await read('relink');if(next){select(null);notice(null);scope(false);preview(next)}}
  catch{warn('未更改关联，请选择与导入时内容完全一致的原表。')}
  finally{lock(false)}
 }
 async function change(action:'confirm'|'cancel'|'undo'){
  lock(true);warn('');
  try{
   const response=await read({action,token:action==='undo'?result.undoToken:plan.token,all});
   if(response){
    select(null);notice(response);set({name:response.name});
   }
  }catch{notice(null);warn('操作未完成，请重新核对原表和单据。')}
  finally{preview(null);lock(false)}
 }
 if(plan)return <section className="ws-trace ws-relink" aria-label="关联预览">
 <strong>重新关联原表</strong>
 <p title={plan.source}>原位置　{plan.source}</p><p title={plan.target}>新位置　{plan.target}　·　内容与导入时一致</p>
 {plan.rows.length>1&&<label><input type="checkbox" disabled={busy} checked={all} onChange={e=>scope(e.target.checked)}/> 同时关联来自同一原表的全部 {plan.rows.length} 张单据</label>}
 <div style={{maxHeight:180,overflow:'auto',margin:'10px 0'}}><table>
 <thead><tr><th>单号</th><th>公司</th><th>往来单位</th><th>范围</th></tr></thead>
 <tbody>{plan.rows.map((row:any)=><tr key={row.id}><td>{row.number}</td><td>{row.company}</td><td>{row.party}</td><td>{id===row.id?'当前单据':all?'一起关联':'保持原样'}</td></tr>)}</tbody></table></div>
 <button type="button" className="btn btn-primary" disabled={busy} onClick={()=>change('confirm')}>确认关联 {all?plan.rows.length:1} 张</button> <button type="button" className="btn" disabled={busy} onClick={()=>change('cancel')}>取消关联</button>
 </section>
 if(!info)return error?<span>{error}</span>:null;
 const changed=info.status==='changed';
 const diff=(c:any)=>changed&&(c.moved||c.value!==c.current);
 const changedCount=changed?info.cells.filter((c:any)=>!c.moved&&c.value!==c.current).length:0;
 const unresolved=changed?new Set(info.cells.filter((c:any)=>c.moved).map((c:any)=>JSON.stringify([c.sheet,c.line]))).size:0;
 const relocated=changed?info.cells.filter((c:any)=>c.currentAddress&&c.currentAddress!==c.address).length:0;
 return <div className="ws-trace">
 <button type="button" className="btn btn-sm" disabled={busy} onClick={()=>info.cells?set({name:info.name}):verify()}>{busy?'正在核对…':info.cells?'收起来源':'核对原表'}</button> {info.name} {error}
 {result&&<span role="status">　{result.undoToken?'已关联':'已撤销关联'} {result.count} 张 {result.undoToken&&<button type="button" className="btn btn-sm" disabled={busy} onClick={()=>change('undo')}>撤销关联</button>}</span>}
 {info.cells&&<>
 <p role="status">{changed?`原件已变化 · ${changedCount} 个值变化 · ${relocated} 个位置变动 · ${unresolved} 行待核对。台账未改动。`:info.status==='same'?'原件与导入时一致。以下为导入时的原始数据。':'原件无法读取，以下为导入时的记录。'} <button type="button" className="btn btn-sm" onClick={verify} disabled={busy}>重新核对</button> {info.status!=='same'&&<button type="button" className="btn btn-sm" onClick={relink} disabled={busy}>重新选择原表</button>}</p>
 {selected&&<div className="ws-cell-row" role="region" aria-label="原表行预览">
 <div><strong>{selected.sheet} · 原第 {selected.line} 行{selected.currentAddress&&selected.address!==selected.currentAddress?' · 现位于 '+selected.currentAddress:''}</strong>　导入字段 <button className="btn btn-sm" type="button" onClick={()=>select(null)}>关闭行预览</button></div>
 <div className="ws-cell-list">{info.cells.filter((c:any)=>c.sheet===selected.sheet&&c.line===selected.line).map((c:any)=><div key={c.address} ref={node=>{if(node&&c.address===selected.address)node.scrollIntoView({block:'nearest',inline:'center'})}} aria-current={c.address===selected.address}>
 <small>{c.address} · {c.label}</small><div>{c.value}</div>{diff(c)&&<strong>{c.moved?c.reason:'现值 '+(c.current||'已清空')}</strong>}</div>)}</div></div>}
 <div style={{maxHeight:240,overflow:'auto'}}><table><thead><tr><th>工作表</th><th>位置</th><th>字段</th><th>导入值</th>{changed&&<th>当前值</th>}</tr></thead>
 <tbody>{[...info.cells].sort((a,b)=>Number(diff(b))-Number(diff(a))).map((c:any,i:number)=><tr key={i}><td>{c.sheet}</td><td><button type="button" className="ws-cell-link" onClick={()=>select(c)}>{c.address}</button>{c.currentAddress&&c.currentAddress!==c.address&&<span> → {c.currentAddress}</span>}</td><td>{c.label}</td><td>{c.value}</td>{changed&&<td>{diff(c)?<strong>{c.moved?c.reason:c.current||'已清空'}</strong>:'一致'}</td>}</tr>)}</tbody></table></div>
 </>}
 </div>
}

// The installed desktop must use the same review and navigation controls as the source app.
export {HomeView} from '../../src/renderer/Home';
export {WorkLogView} from '../../src/renderer/WorkLog';
export {RemindersView} from '../../src/renderer/Reminders';
export {KnowledgeView} from '../../src/renderer/Knowledge';
export {RulesView} from '../../src/renderer/Rules';
export {SocialView} from '../../src/renderer/Social';
export {VaultView} from '../../src/renderer/Vault';
export {QuickLook} from '../../src/renderer/QuickLook';
export {Detail} from '../../src/renderer/Detail';
export {AdminView} from '../../src/renderer/Admin';
export function Integrity({state,refresh,backups}:{state:any;refresh:()=>void;backups:Array<{name:string;path:string}>}){
 const snapshots=backups.filter(b=>b.name.endsWith('.sukubak'));
 const [result,setResult]=useState(''),[busy,lock]=useState(false);
 return <><div className="set-row"><label>自动备份保留份数　<select data-testid="backup-keep-select" disabled={busy} value={state.config.autoBackupKeep??7} onChange={async e=>{
   lock(true);
   try{await api.saveConfig({autoBackupKeep:Number(e.target.value)});refresh()}
   catch(e){setResult(String(e))}
   finally{lock(false)}
 }}>{[7,14,30].map(n=><option key={n} value={n}>{n} 份</option>)}</select></label>
 <button className="btn btn-sm" data-testid="check-db"  disabled={busy} onClick={async()=>{
  lock(true);
  try{const r=await api.dbIntegrityCheck();setResult(r.ok?'数据库正常 · '+r.files+' 个文件 · '+r.tables+' 张表':r.details)}
  catch(e){setResult(String(e))}
  finally{lock(false)}
 }}>{busy?'检查中…':'检查数据库完整性'}</button>
 <button className="btn btn-sm" data-testid="merge-privacy-audit" disabled={busy} onClick={async()=>{
  lock(true);
  try{const r=await api.privacyAudit();setResult(`敏感体检：${r.high} 高风险 · ${r.medium} 提示（${r.counts.files} 文件 / ${r.counts.kb} 知识）`)}
  catch(e){setResult(String(e))}
  finally{lock(false)}
 }}>敏感信息体检</button>
 <button className="btn btn-sm" data-testid="merge-migration-export" disabled={busy} onClick={async()=>{
  lock(true);
  try{const res=await api.exportMigrationChecklist();if(res?.file)setResult('已导出换机清单：'+res.file)}
  catch(e){setResult(String(e))}
  finally{lock(false)}
 }}>导出换机清单 (.md)</button><span role="status">{result}</span></div>
 {!!snapshots.length&&<details><summary>从自动快照恢复（{snapshots.length}）</summary>
 {snapshots.map(b=><div className="set-row" key={b.path}><span>{b.name}</span>
 <button className="btn btn-sm" disabled={busy} onClick={async()=>{
  if(!window.confirm('从 '+b.name+' 恢复？将替换当前索引、台账与设置，原件不受影响。'))return;
  lock(true);
  try{await api.restoreBackupFile(b.path);refresh();setResult('已恢复快照')}
  catch(e){setResult(String(e))}
  finally{lock(false)}
 }}>恢复快照</button></div>)}</details>}</>
}

export function FailedText({status,english}:any){
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const count=status?.errors??status?.roots?.reduce((n:number,r:any)=>n+Number(r.errors||0),0);
 if(!count)return null;
 return <span className="scan-status warn-text" data-testid="content-errors" role="status">
  {english?'OCR failed '+count:'识别失败 '+count}
  <button className="link" disabled={busy} onClick={async()=>{
   setBusy(true);
   try{const n=await api.retryFailedContent();setMessage((english?'Queued ':'已排队 ')+n)}
   catch(e){setMessage(String(e))}finally{setBusy(false)}
  }}>{english?'Retry':'重试'}</button>{message}
 </span>
}
export function hasOfficeWork(ops:any,privacy:boolean){
 return ops&&(ops.agendaTotal||ops.commitOverdue||ops.commitDue30||ops.procInFlight||
   (!privacy&&(ops.hrAlerts||ops.expPending||ops.advOpen)));
}
