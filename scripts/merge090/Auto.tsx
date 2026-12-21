import {ColumnChoice} from './ColumnChoice';
import {checkPosting,postingIndex} from '../../src/core/posting-check';
import {PostingReview} from './PostingReview';
import {documentIssue,reversalHint,type ColumnResolution} from '../../src/core/intake-columns';
import {ReviewBar} from './ReviewBar';
import {reviewItems,sourceId,type ReviewItem} from '../../src/core/order-review';
import {DifferenceView,resolveQuote,checkedSource} from './DifferenceView';
import {Archive} from './Archive';
import {BatchOrders} from './BatchOrders';
import {handoffReview,lastReview,forgetReview} from './review-session';
import {confirmDialog} from '../../src/renderer/ui';
import {differences} from './compare';
import {ReviewPrint} from './ReviewPrint';
import React,{useEffect,useRef,useState,useMemo} from 'react';
import {api} from '../../src/renderer/api';
import {groupDocuments,summarizeDocument,reviewLabels} from '../../src/core/order-summary';
import {extractImage,extractPdf,finishOcr} from '../../src/ocr/extract';

const indexText=(value:string)=>value.normalize('NFKC').toLowerCase().trim();
const containsQuery=(d:any,needle:string)=>indexText([d.name,d.type,d.party,d.summary,d.number,d.reconciliation?.title].join(' ')).includes(needle);
const postingReasons:Record<string,string>={
 '本笔金额不一致':'金额有差异','本批数量不一致':'数量有差异','本批型号不一致':'型号有差异',
 '仅找到已作废记录':'记录已作废','未找到对应流水号':'流水待查','未找到对应运单号':'运单待查',
 '资料编号重复':'编号重复','到账日期不一致':'日期有差异','发货日期不一致':'日期有差异',
};
const pdfCheck={
 retryAtNative(raw:string){
  const d=summarizeDocument(raw);
  return !d.number||!d.party;
 },
 preferNative(original:string,retry:string){
  const a=summarizeDocument(original),b=summarizeDocument(retry);
  const fields=new Map(b.values.map(([k,v])=>[k.replace(/^候选/,''),v]));
  return !!b.number&&!!b.party&&(!a.number||a.number===b.number)&&a.values.every(([k,v])=>fields.get(k.replace(/^候选/,''))===v);
 }
};
function Evidence({d}:any){
 const [proof,set]=useState<{title:string;lines:{line:number;quote:string}[]}>();
 async function reveal(label:string,value:string){
  set(await resolveQuote(d,label,value));
 }
 const pairs=d.number?[['订单号',d.number],...d.values]:d.values;
 return <>{pairs.length?pairs.map(([k,v]:string[])=><button type="button" className="ws-proof" key={k} onClick={()=>reveal(k,v)} aria-label={k+' '+v}><small>{k}</small> <b>{v}</b></button>):d.summary||d.reason||'没有识别出可靠文字，请查看原件'}
 {proof&&<div className="ws-quote"><button className="btn btn-sm" onClick={()=>set(undefined)}>收起依据</button>
 {proof.title} · {proof.lines.length===1?'识别文本定位':proof.lines.length?'多处匹配，待核对':'未能唯一定位，待核对'}
 {proof.lines.slice(0,5).map(m=><div key={m.line}>{d.addresses?.[m.line-1]||'第 '+m.line+' 行'}　<mark>{m.quote}</mark></div>)}</div>}</>
}
export function Auto({orders,refreshSales,salesStatus,open,adopt,occupied,showCard,refreshProjects,company,companies,scope}:any){
 const [session,dropSession]=useState(()=>lastReview(scope));
 useEffect(()=>{
  forgetReview();dropSession(undefined);
  const input=picker.current;
  const reset=()=>{replacing.current=undefined;if(input)input.multiple=true};
  input?.addEventListener('cancel',reset);
  return ()=>input?.removeEventListener('cancel',reset);
 },[]);
 const [data,set]=useState<any>({roots:[],docs:[]}),[expanded,show]=useState(false),[status,msg]=useState(''),[filter,search]=useState(session?.filter||'');
 const [processing,processFiles]=useState(false);
 const [local,files]=useState<any[]>(session?.docs||[]),running=useRef(false),picker=useRef<HTMLInputElement>(null);
 const serial=useRef(0),seen=useRef(new Set<string>(local.map(d=>d.digest).filter(Boolean)));
 const replacing=useRef<{digest?:string;uploadId:string}|undefined>(undefined);
 const added=useRef(new Set<string>());
 const wasAdded=(doc:any)=>added.current.has(sourceId(doc))||added.current.has('digest:'+doc.digest);
 function chooseFiles(previous?:{digest?:string;uploadId:string}){
  if(!picker.current||running.current)return;
  replacing.current=previous;
  picker.current.multiple=!previous;picker.current.click();
 }
 function matchesOriginal(item:any,previous:any){
  return previous.digest?previous.digest===item.digest:previous.uploadId===item.uploadId;
 }
 function release(docs:any[]){
  const tokens=docs.map(d=>d.origin).filter(Boolean);
  if(tokens.length)void window.suku.call('batchOrders','forget',tokens).catch(()=>{});
  for(const d of docs)seen.current.delete(d.digest);
 }
 async function removeFile(current?:any){
  const affected=current?local.filter(d=>matchesOriginal(d,current)):local;
  if(running.current||!affected.length||document.querySelector('.ws-archive section'))return;
  const title=current?'从本批移出「'+(current.file?.name||current.name)+'」？':'清空本次添加的文件？';
  const note=(current&&affected.length>1?'同一原件的 '+affected.length+' 条记录会一起移出。':'')+
   '只移出当前核对列表。原文件、关联目录、已建订单和决策卡都会保留。';
  if(!await confirmDialog(title,note,current?'移出本批':'清空本批')||running.current)return;
  release(affected);files(old=>old.filter(d=>!affected.includes(d)));
  if(!current){search('');restrict(false);setViewed(new Set());configure(false)}
  flag('');msg('');compare(undefined);proof(undefined);pickDoc('');
 }
 async function load(id?:number){
  const current=++serial.current;
  try{const result=await window.suku.call('orderSources',id);if(current===serial.current)set(result)}
  catch(e){msg(String(e))}
 }
 useEffect(()=>{
  load();
  let timer:any;
  const off=window.suku.on((e:any)=>{if(['file-text-updated','index-changed','scan-done'].includes(e.type)){clearTimeout(timer);timer=setTimeout(()=>load(),500)}});
  const poll=setInterval(()=>{if(!document.hidden)load()},30000);
  return ()=>{off();clearTimeout(timer);clearInterval(poll)}
 },[]);
 async function connect(){
  try{
   const path=await api.pickFolder();if(!path)return;
   const existing=(await api.getState()).roots.find(r=>r.path===path);
   if(existing&&existing.contentMode!=='ocr'){msg('已关联此文件夹，请先在文件夹设置中开启 OCR');return}
   const r=existing||await api.addRoot(path,'readonly','ocr');
   await load(r.id);show(true);msg('');
  }catch(e){msg(String(e))}
 }
 async function recognize(batch:File[],previous?:{digest?:string;uploadId:string},choices?:ColumnResolution[]){
  if(!batch.length)return;if(running.current){msg('上一批仍在识别，请稍后再添加');return}
  if(document.querySelector('.ws-archive section,[role=dialog]'))return;
  if(previous&&batch.length!==1){msg('一次只能选择一个替换文件');return}
  running.current=true;added.current.clear();processFiles(true);show(true);configure(false);let skipped=0,flagged=false;
  try{
   for(const f of batch){
    msg('正在本机识别 '+f.name);
    try{
     if(f.size>32*1024*1024)throw Error('超过 32 MB');
     const bytes=new Uint8Array(await f.arrayBuffer());
     const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(n=>Number(n).toString(16).padStart(2,'0')).join('');
     if(choices&&digest!==previous?.digest)throw Error('表格已经变化，请替换本次文件后再选列');
     if(!choices&&seen.current.has(digest)){
      skipped++;
      // A renamed copy may be the only indication of a cancellation. Keep
      // one original and carry the warning across sheet column selection.
      if(reversalHint(f.name)){
       flagged=true;added.current.add('digest:'+digest);
       files(old=>old.map(item=>item.digest===digest?{...item,warningCopy:f.name}:item));
      }
      continue;
     }
     const warningCopy=choices&&local.find(item=>item.digest===digest)?.warningCopy;
     let records;
     if(/\.(docx?|xlsx?|xlsm|et|csv|pptx|txt|md|html?|xml)$/i.test(f.name)){
      const parsed=await window.suku.call('extractOrders',window.suku.pathForFile(f),digest,choices);
      if(parsed.columns?.length){
       if(previous)throw Error('表头有多列可选，请单独添加新版后选列');
       const unresolved={...summarizeDocument(''),uploadId:crypto.randomUUID(),name:f.name,file:f,digest,
        columns:parsed.columns,status:'columns',type:'待选列'};
       added.current.add(sourceId(unresolved));seen.current.add(digest);
       files(old=>[unresolved,...old]);continue;
      }
      records=parsed.rows.filter((r:any)=>r.text.trim());
      let partial=parsed.limited;
      for(const picture of parsed.pictures){
       msg('识别 '+f.name+' · '+picture.location);
       try{
        const data=new Uint8Array(picture.data);
        const bitmap=await createImageBitmap(new Blob([data]));
        const {width,height}=bitmap;bitmap.close();
        if(width<120||height<70||width*height<32000)continue;
        if(width*height>16000000){partial=true;continue}
        const result=await extractImage(data);
        const summary=summarizeDocument(result.text);
        if(summary.number||summary.values.length||result.text.length>=16)records.push({text:result.text,location:picture.location,ocr:true});
        else partial=true;
       }catch{partial=true}
      }
      if(!records.length)records.push({text:'',location:''});
      if(partial)records.forEach((r:any)=>r.partial=true);
     }else{
      const result=/\.pdf$/i.test(f.name)?await extractPdf(bytes,{name:f.name,ocr:true,...pdfCheck},msg):await extractImage(bytes);
      records=[{text:result.text||'',location:'',ocr:true}];
     }
     const next=records.map(({text,location,partial,ocr,sheet,addresses,origin,intakeIssue}:any,index:number)=>{
      const d=summarizeDocument(text);
      return {...d,warningCopy,uploadId:d.text?String(index):crypto.randomUUID(),originalText:text,partial,ocr,sheet,addresses,origin,intakeIssue:intakeIssue||documentIssue(f.name),table:!ocr&&/\.(xlsx?|xlsm|et|csv)$/i.test(f.name),file:f,digest,name:f.name+(location?' · '+location:''),status:d.text?'ok':'empty'};
     });
     if(previous&&!next.some((d:any)=>d.text))throw Error('新版未识别到文字');
     if(previous)release(local.filter(d=>matchesOriginal(d,previous)));
     if(next.some((d:any)=>d.text))seen.current.add(digest);
     for(const doc of next)added.current.add(sourceId(doc));
     files(old=>[...next,...old.filter(d=>!previous||!matchesOriginal(d,previous))]);
    }catch(e){
     if(previous){msg((choices?'选列未生效。':'替换失败，旧版已保留。')+String(e));return}
     const failed={...summarizeDocument(''),name:f.name,uploadId:crypto.randomUUID(),status:'error',reason:String(e)};
     added.current.add(sourceId(failed));
     files(old=>[failed,...old])
    }
   }
   msg(flagged?'已去重，文件名中的异常标记已保留':skipped?'跳过 '+skipped+' 份重复文件':choices?'已按所选列重新识别，请核对结果':previous?'已替换本次核对文件，台账和看板未变':'');
  }finally{await finishOcr();running.current=false;processFiles(false)}
 }
 useEffect(()=>{
  function paste(e:ClipboardEvent){
   const images=Array.from(e.clipboardData?.files||[]).filter(f=>f.type.startsWith('image/')||/\.(pdf|docx?|xlsx?|xlsm|et|csv|pptx|txt|md|html?|xml)$/i.test(f.name));
   if(images.length&&!document.querySelector('[role=dialog],.modal')){e.preventDefault();recognize(images)}
  }
  document.addEventListener('paste',paste);return ()=>document.removeEventListener('paste',paste);
 },[]);
 const [stale,flag]=useState('');
 const [comparison,compare]=useState<string|undefined>(session?.comparison);
 const [viewed,setViewed]=useState<ReadonlySet<string>>(()=>session?.viewed||new Set());
 const [proofState,proof]=useState<{stamp:string;reason:string}>();
 const detailRef=useRef<HTMLDivElement>(null);
 function mark(item:ReviewItem,seen:boolean) {
  setViewed(old=>{
   const updated=new Set(old);
   if(seen)updated.add(item.stamp);
   else updated.delete(item.stamp);
   return updated;
  });
 }
 function move(item:ReviewItem){
  pick(item.group);proof(undefined);
  compare(item.kind==='field'?item.stamp:undefined);
  if(item.kind==='source')pickDoc(item.source);
 }
 const [active,pick]=useState(session?.active||''),[docKey,pickDoc]=useState(session?.docKey||''),[settings,configure]=useState(false);
 const [printing,preview]=useState<any[]|null>(null),[only,restrict]=useState(session?.only||false);
 function goToBoard(project:number,id:string){
  showCard(project,id);
 }
 // Unmounting while switching pages should not discard the current batch.
 // Store only the last committed view, in this renderer and for this store.
 const sessionRef=useRef<Parameters<typeof handoffReview>[0]|undefined>(undefined);
 React.useLayoutEffect(()=>{sessionRef.current={scope,docs:local,active,filter,only,docKey,comparison,viewed}});
 React.useLayoutEffect(()=>()=>{if(sessionRef.current)handoffReview(sessionRef.current)},[]);
 const {grouped,count}=useMemo(()=>{
 const sources=[...local,...data.docs];
 const totals=new Map<string,number>();
 const all=sources.map(doc=>{
  const n=(totals.get(doc.name)||0)+1;
  totals.set(doc.name,n);
  return {...doc,ordinal:n,intakeIssue:doc.warningCopy?'重复文件名提示撤销、退回或支出，请核实':doc.intakeIssue};
 }).map(doc=>({...doc,displayName:totals.get(doc.name)!>1?
  (doc.id?'关联':'本次')+' '+doc.ordinal+' · '+doc.name:doc.name}));

 const postings=postingIndex(orders,all);
 for(const doc of all)if(doc.posting)doc.reconciliation=checkPosting(doc,postings);
 const grouped=groupDocuments<any>(all).map(g=>{
  const matched=g.number?orders.filter((o:any)=>o.number.toUpperCase()===g.number.toUpperCase()):[];
  const mismatch=matched.length>1||matched.length===1&&g.items.some(d=>d.party&&d.party!==matched[0].party);
  const tags=reviewLabels(g.items,g.conflicts);
  const rows=g.items.map(d=>matched.length===1&&!mismatch?differences(matched[0],d):[]);
  const changes=rows.flatMap((row,i)=>row.map(v=>g.items[i].displayName+' · '+v));
  if(g.items.some(d=>d.multi))tags.push('包含多单');
  if(g.items.some(d=>d.partial))tags.push('部分图片待核对');
  if(changes.length)tags.push('台账差异');
  if(mismatch)tags.push('台账归属待核对');
  const party=g.conflicts.includes('客户')?'客户不一致':g.items.find(d=>d.party)?.party||'';
  const key=g.number?'order:'+g.number.toUpperCase():sourceId(g.items[0]);
  const priority=g.items.some(d=>d.columns)?3:g.conflicts.length||mismatch||changes.length||g.items.some(d=>d.reconciliation?.state==='different')?2:tags.length?1:0;
  const postingDifference=g.items.find(d=>d.reconciliation?.state==='different');
  const notice=postingDifference?.reconciliation.title||tags[0];
  const reason=mismatch?'归属待核对':g.conflicts.length?g.conflicts[0]+'不一致':changes.length?'台账差异':postingReasons[notice]||notice;
  const localNotices=new Set(g.items.flatMap(d=>d.posting?[d.reconciliation?.title,'到账待核实']:[]));
  const alerts=tags.filter(k=>!localNotices.has(k));
  const ownership=mismatch?JSON.stringify(matched.map((o:any)=>[o.id,o.company,o.party]).sort()):'';
  const tasks=reviewItems(key,g.items,g.differences,rows,ownership);
  return {...g,tags,alerts,mismatch,matched,changes,party,key,priority,reason,tasks};
 }).sort((a,b)=>b.priority-a.priority);
 return {grouped,count:new Set(all.map(doc=>doc.digest||doc.id||doc.uploadId)).size};
 },[local,data.docs,orders]);
 // A previous unresolved order must not hide a newly dropped file. Keep the
 // priority sort, but move focus to the most urgent group from this drop.
 React.useLayoutEffect(()=>{
  if(processing||!added.current.size)return;
  const group=grouped.find(g=>g.items.some(wasAdded));
  const addedHere=group?.items.filter(wasAdded)||[];
  const fresh=addedHere.find(d=>d.reconciliation?.state==='different')||addedHere[0];
  if(!group||!fresh)return;
  added.current.clear();
  compare(undefined);proof(undefined);flag('');restrict(false);search('');
  pick(group.key);pickDoc(sourceId(fresh));
 },[grouped,processing]);
 useEffect(()=>{
  const valid=new Set(grouped.flatMap(g=>g.tasks.map(i=>i.stamp)));
  setViewed(old=>[...old].every(k=>valid.has(k))?old:new Set([...old].filter(k=>valid.has(k))));
 },[grouped]);
 const needle=indexText(filter);
 const matches=(d:any)=>containsQuery(d,needle);
 const groups=grouped.filter(g=>!only||g.tags.length).filter(g=>!needle||g.items.some(matches));
 const current=groups.find(g=>g.key===active)||groups[0];
 const d=current?.items.find(item=>sourceId(item)===docKey)
  ||(needle&&current?.items.find(item=>item.posting?.reference&&indexText(item.posting.reference)===needle))
  ||(needle&&current?.items.find(matches))
  ||current?.items.find(item=>item.reconciliation?.state==='different')||current?.items[0];
 const queue=groups.flatMap(g=>g.tasks);
 const fields=current?.tasks.filter(i=>i.kind==='field')||[];
 const comparing=fields.find(i=>i.stamp===comparison);
 const sourceTask=current?.tasks.find(i=>i.kind==='source'&&i.source===sourceId(d));
 const target=comparing||sourceTask;
 function changeFilter(value:string){
  const next=indexText(value);
  search(value);
  // Narrowing the list to the order already being compared must keep the
  // active field. A specific receipt or parcel can override that view.
  if(!next)return;
  const explicit=current?.items.find(item=>item.posting?.reference&&indexText(item.posting.reference)===next);
  if(explicit||d&&!containsQuery(d,next)){
   pickDoc(explicit?sourceId(explicit):'');
   compare(undefined);proof(undefined);
  }
 }
 const blocked=comparing?(proofState?.stamp===comparing.stamp?proofState.reason:'正在核对原文'):
  d?.columns?'请先选列':d&&stale===sourceId(d)?'原件待刷新':'';
 useEffect(()=>{
  if(detailRef.current)detailRef.current.scrollTop=0;
 },[current?.key,comparing?.stamp,docKey,needle]);
 function compareLabel(label:string){
  const candidates=fields.filter(i=>i.field.label===label);
  const item=candidates.find(i=>!viewed.has(i.stamp))||candidates[0];
  if(item)move(item);
 }
 const navRef=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  if(!expanded||!navRef.current)return;
  const nav=navRef.current;
  const align=()=>{
   const item=nav.querySelector('button[aria-current=true]');
   if(!item)return;
   const row=item.getBoundingClientRect(),bounds=nav.getBoundingClientRect();
   if(row.top<bounds.top)nav.scrollTop+=row.top-bounds.top;
   else if(row.bottom>bounds.bottom)nav.scrollTop+=row.bottom-bounds.bottom;
  };
  const observer=new ResizeObserver(align);
  observer.observe(nav);align();return ()=>observer.disconnect();
 },[expanded,current?.key,filter,only]);
 const pending=grouped.filter(g=>g.tags.length).length;
 return <div className="ws-auto" data-view={expanded?'review':'compact'} onDragOver={e=>{e.preventDefault();e.stopPropagation()}} onDrop={e=>{e.preventDefault();e.stopPropagation();recognize(Array.from(e.dataTransfer.files))}}>
 <div className="ws-result-head">
 <b>{expanded?'单据核对':'单据自动归纳'}</b>
 <button className="btn ws-toggle-results" aria-label={expanded?'返回工作台':undefined} onClick={()=>{configure(false);proof(undefined);show(!expanded)}} aria-expanded={expanded}>{expanded?'返回工作台':count?'查看 '+count+' 份资料':'查看与设置'}</button>
 <button className="btn" disabled={processing} onClick={()=>chooseFiles()}>{expanded?'添加文件':'识别图片、PDF 或办公文件'}</button>
 <input hidden ref={picker} type="file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.xlsm,.et,.csv,.pptx,.txt,.md,.html,.htm,.xml" onChange={e=>{const previous=replacing.current;replacing.current=undefined;recognize(Array.from(e.target.files||[]),previous);e.target.value='';e.target.multiple=true}}/>
 <BatchOrders expanded={expanded} busy={processing} groups={groups} company={company} companies={companies}
  jump={id=>{pick(id);compare(undefined);pickDoc('');proof(undefined)}}/>
 {expanded&&!!count&&<button className="btn" aria-expanded={settings} onClick={()=>configure(!settings)}>更多</button>}
 {!expanded&&!status&&<span>粘贴截图，或拖入 Word、Excel 等文件</span>}
 </div>
 {(status||data.pending>0)&&<div role="status" className="ws-progress">{status||'正在识别 '+data.pending+' 份资料'}</div>}
 <div hidden={!expanded}><Archive orders={orders} docs={local} busy={processing}/></div>
 {expanded&&<div className="ws-result-body">
 {data.root&&!data.root.online&&<div className="ws-offline" role="status"><span>关联文件夹离线，已暂停读取</span><button className="btn" onClick={async()=>{try{await api.rescan(data.root.id);await load()}catch{msg('请检查文件夹连接')}}}>重新连接</button><button className="btn" onClick={()=>load(0)}>取消关联</button></div>}
 {(settings||!count)&&<div className="ws-settings"><div className="ws-row">
 <button className="btn" disabled={!groups.length} onClick={()=>preview(groups)}>打印预览 · {groups.length} 组</button>
 {!!local.length&&<button className="btn" disabled={processing} onClick={()=>removeFile()}>清空本次文件</button>}
 <b>资料来源</b>
 <select aria-label="订单资料来源" value={data.root?.id||0} onChange={e=>load(+e.target.value)}><option value={0}>不自动归纳文件夹</option>{data.roots.map((r:any)=><option key={r.id} value={r.id}>{r.path}</option>)}</select>
 <button className="btn" onClick={connect}>关联只读文件夹并启用 OCR</button>
 <button className="btn" onClick={()=>load()}>刷新</button></div>
 <span>关联后在本机索引文件夹及子目录。取消归纳会保留索引。仅本次添加的文件可归档。{data.total>250?'当前展示最近 250 份。':''}</span></div>}
 {!count&&!processing&&!data.pending&&!data.root&&<div className="ws-empty">拖入单据或点击「添加文件」，识别后在这里核对。</div>}
 {!count&&!processing&&!data.pending&&data.root?.online&&<div className="ws-empty">关联文件夹中暂无可识别的单据</div>}
 {printing&&<ReviewPrint groups={printing} close={()=>preview(null)}/>}
 {!!count&&<div className="ws-results">
 <aside>
 <div className="ws-result-count"><strong>{grouped.length} 组单据</strong><small>{pending?'待核对 '+pending+' 组':'暂无待核对项'}</small></div>
 <input type="search" aria-label="搜索单据" placeholder="查客户、单号、流水号或文件" value={filter} onChange={e=>changeFilter(e.target.value)}/>
 <div className="ws-switches">{[false,true].map(b=><button key={String(b)} aria-pressed={only===b} onClick={()=>restrict(b)}>{b?'待核对 '+pending:'全部 '+grouped.length}</button>)}</div>
 <div className="ws-result-nav" ref={navRef}>{groups.map(g=><button key={g.key} aria-current={current===g?'true':undefined} onClick={()=>{compare(undefined);proof(undefined);pick(g.key);pickDoc('')}}>
 <b title={g.party||g.number||g.items[0].displayName}>{g.party||g.number||g.items[0].displayName}</b>{g.tags.length>0&&<span className="ws-reason" title={g.tags.join('、')}>{g.reason}</span>}
 <small>{[g.party&&g.number?g.number:g.items[0].type,g.items.length+' 份',g.tasks.length&&g.tasks.every(t=>viewed.has(t.stamp))?'已看过':''].filter(Boolean).join(' · ')}</small></button>)}</div>
 </aside>
 <div className="ws-review-detail"><div className="ws-auto-list" ref={detailRef}>{current&&d?<article key={JSON.stringify([sourceId(d),d.version])}>
 <div className="ws-current"><div><h3>{current.party||current.number||d.displayName}</h3>{!d.columns&&<small>{current.number||'未识别单号'} · {current.items.length} 份</small>}</div>
 {!current.mismatch&&current.matched.length===1&&<button className="btn" onClick={()=>open(current.matched[0].id)}>打开订单 · {current.matched[0].party}</button>}
 </div>
 {comparing?<DifferenceView key={comparing.stamp} items={current.items} fields={fields} active={comparing}
 order={current.number} ownership={current.mismatch||current.conflicts.includes('客户')}
 owner={!current.mismatch?current.matched[0]?.owner:''} showCard={goToBoard} refreshProjects={refreshProjects}
 select={move} viewed={viewed} ready={(stamp,reason)=>{proof({stamp,reason});if(reason==='原件已变化或不可用')mark(comparing,false)}}
 close={()=>{compare(undefined);proof(undefined)}} view={item=>{pickDoc(sourceId(item));compare(undefined);proof(undefined)}}/>:<>
 {!d.columns&&current.alerts.length>0&&<div className="ws-alert">{current.alerts.map(k=>current.conflicts.some(label=>label+'不一致'===k)?<button key={k} className="ws-compare-link" onClick={()=>compareLabel(k.slice(0,-3))}>{k}</button>:<strong key={k} className="ws-tag">{k}</strong>)}
 {current.changes.length>0&&<div className="ws-difference">台账 → 单据　{current.changes.join('　·　')}</div>}</div>}
 {current.items.length>1&&<select aria-label="选择原始单据" value={sourceId(d)} onChange={e=>pickDoc(e.target.value)}>{current.items.map(item=><option key={sourceId(item)} value={sourceId(item)}>{[item.type,item.posting?.reference,item.displayName,item.reconciliation?.state!=='match'&&item.reconciliation?.title].filter(Boolean).join(' · ')}</option>)}</select>}
 <div className="ws-source"><div>
 {current.items.length===1&&!d.columns&&<div className="ws-file-title">{d.intakeIssue&&!d.posting?'待核对资料':d.type} · {d.displayName}</div>}
 {d.warningCopy&&<small className="od-warning">与「{d.warningCopy}」内容相同，请先核实文件状态。</small>}
 {d.posting&&<PostingReview doc={d} refresh={refreshSales} status={salesStatus} stale={value=>{
  flag(value?sourceId(d):'');
  if(value&&sourceTask&&viewed.has(sourceTask.stamp))mark(sourceTask,false);
 }}/>}
 {d.columns?<ColumnChoice fields={d.columns} busy={processing} apply={choices=>recognize([d.file],d,choices)}/>:
  <div className="ws-values" title="点击字段查看原文"><Evidence d={d}/></div>}
 {d.intakeIssue&&!d.posting&&<small className="od-warning">请查看原件，本次不自动带入订单。</small>}
 {d.check&&!(d.intakeIssue&&d.check==='金额相符')&&<small>{d.check}</small>}</div>
 <footer>
 {d.id&&<button className="btn" onClick={()=>api.openFile(d.id)}>打开原件</button>}
 {!d.id&&<details className="ws-source-tools"><summary>管理文件</summary>
  <button type="button" className="btn btn-sm" disabled={processing} onClick={()=>chooseFiles(d)}>替换本次文件</button>
  <button type="button" className="btn btn-sm" disabled={processing} onClick={()=>removeFile(d)}>移出本批</button>
 </details>}
 {d.id&&!d.summary&&<button className="btn" onClick={()=>api.redoContent(d.id)}>重试</button>}
 {d.intakeIssue||d.columns||d.posting?null:d.multi?<span>包含多单，请拆分核对</span>:d.summary&&<button className="btn ws-adopt" disabled={occupied} onClick={async()=>{
 try{
  const raw=await checkedSource(d);
  if(!raw||raw.length>20000){flag(sourceId(d));return}
  const fresh=summarizeDocument(raw);
  if(fresh.number!==d.number||JSON.stringify(fresh.values)!==JSON.stringify(d.values)){flag(sourceId(d));return}
  flag('');adopt(raw,fresh);show(false)
 }catch{flag(sourceId(d))}
 }}>带入记单</button>}
 {stale===sourceId(d)&&<span role="alert">原件已变化、不可用或过长。{d.id&&data.root?<button className="btn" onClick={async()=>{try{await api.rescan(data.root.id);await load();flag('')}catch{msg('无法重新扫描，请检查文件夹连接')}}}>重新扫描文件夹</button>:'请重新添加后核对。'}</span>}
 {occupied&&<small>请先处理当前记单草稿</small>}
 </footer></div></>}</article>:<div className="ws-empty">{filter?'没有匹配的单据':'暂无待核对单据'}<button className="btn" onClick={()=>{search('');restrict(false)}}>查看全部</button></div>}</div>
 {current&&!processing&&<ReviewBar items={queue} group={current.key} active={target} blocked={blocked}
  viewed={viewed} move={move} mark={mark}/>}
 </div>
 </div>}
 </div>}
 </div>
}
