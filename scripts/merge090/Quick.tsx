import {findOrders,differences,norm} from './compare';
import {summarizeDocument} from '../../src/core/order-summary';
import {Auto} from "./Auto";
import {WorkAgenda} from '../../src/renderer/WorkAgenda';
import {decisionChanged} from '../../src/renderer/OrderDecision';
import React,{useEffect,useState} from 'react';
import {api} from '../../src/renderer/api';
import {ymd} from '../../src/core/calendar';
import {money} from '../../src/core/trade-types';
import {parseOrder} from './intake';

const inbox=(...args:any[])=>window.suku.call('salesInbox',...args);
const pending=(o:any)=>o.lines.filter((l:any)=>!l.cancelled&&l.shipped<Number(l.quantity));
export function Quick({open,ready,showCard,refreshProjects,scope}:{scope:string;showCard:(project:number,id:string)=>void;refreshProjects:()=>void;open:(id:string)=>void;ready:boolean}){
 const [text,set]=useState(''),[id,key]=useState(''),[drafts,rows]=useState<any[]>([]),[orders,list]=useState<any[]>([]);
 const [company,choose]=useState(''),[names,options]=useState<string[]>([]),[fields,fill]=useState({}),[busy,lock]=useState(false);
 const [tab,view]=useState(''),[q,search]=useState(''),[msg,notify]=useState('');
 const editor=React.useRef<HTMLTextAreaElement>(null);
 const [evidence,explain]=useState<{label:string;text:string}[]>([]);
 const latestRead=React.useRef(0);
 const [salesStatus,setSalesStatus]=useState<'loading'|'error'|'ready'>('loading');
 async function refresh(){
  const ticket=++latestRead.current;
  setSalesStatus('loading');
  try{
   const [all,companies,queue]=await Promise.all([api.tradeList(),api.formCompanies(),inbox()]);
   if(ticket!==latestRead.current)return;
   const sales=all.filter(o=>o.kind==='销售');
   list(sales);rows(queue);setSalesStatus('ready');
   const choices=Array.from(new Set([...companies.map(c=>c.name),...sales.map(o=>o.company)].filter(Boolean)));
   options(choices);choose(c=>c||(choices.length===1?choices[0]:''));
  }catch(e){if(ticket===latestRead.current){setSalesStatus('error');notify(String(e))}}
 }
 useEffect(()=>{refresh();window.addEventListener('sales-update',refresh);window.addEventListener('focus',refresh);return ()=>{window.removeEventListener('sales-update',refresh);window.removeEventListener('focus',refresh)}},[]);
 const {input,issues,summary}=React.useMemo(()=>parseOrder(text,company,fields),[text,company,fields]);
 const {matches,similar,other}=findOrders(orders,input);
 const source=summarizeDocument(text);
 const target=matches.length===1?matches[0]:null;
 const conflicts=target?differences(target,source):[];
 const canAttach=target&&norm(text)!==norm(target.sourceText)&&text.length<=3000&&!conflicts.length&&!other.length&&(!source.party||norm(source.party)===norm(target.party));
 const todo:Record<string,any[]>={'待补资料':drafts,'待发货':orders.filter(o=>pending(o).length),'待收款':orders.filter(o=>o.balance>0&&o.delivery!=='已取消'),'所有订单':orders};
 const visible=(todo[tab]||[]).filter(o=>[o.body,o.number,o.party,o.company,o.owner,o.lines?.map((l:any)=>l.model).join(' ')].join(' ').toLowerCase().includes(q.trim().toLowerCase()));
 function edit(value:string){set(value);fill({});explain([]);notify('')}
 async function extract(){
  const answer=await (window as any).wsExtract(text);
  if(!answer)return;
  fill(answer.fields);
  explain(answer.evidence.filter((e:{text:string})=>e.text&&text.includes(e.text)));
  notify('已填入候选字段，原件明确列出的值优先。请核对后再建单。');
 }
 function reveal(quote:string){
  const el=editor.current,start=text.indexOf(quote);
  if(!el||start<0)return;
  el.focus();el.setSelectionRange(start,start+quote.length);
 }
 async function run(fn:()=>Promise<void>){lock(true);notify('');try{await fn()}catch(e){notify(String(e))}finally{lock(false)}}
 async function save(){
  const same=drafts.find(d=>norm(d.body)===norm(text));
  if(same&&same.id!==id){notify('这条消息已在待补资料中');return}
  rows(await inbox('save',id||crypto.randomUUID(),text));edit('');key('');notify('已收下，可在待补资料中继续处理');
 }
 async function attach(o:any){
  const [logs,current]=await Promise.all([api.customerLog(),api.tradeList()]);
  const fresh=current.find(r=>r.id===o.id);
  if(!fresh||fresh.revision!==o.revision||fresh.party!==o.party||fresh.company!==o.company){await refresh();notify('订单已变化，请重新核对');return}
  if(logs.some(r=>r.orderId===o.id&&norm(r.content)===norm(text))){notify('这条消息已经记为跟进');return}
  const prior=logs.find(r=>r.orderId===o.id&&r.customer===o.party);
  const today=ymd(),pending=prior?.next&&prior.stage!=='已结束';
  await api.customerLog({id:id||crypto.randomUUID(),orderId:o.id,customer:o.party,contact:prior?.contact||'',phone:prior?.phone||'',
    owner:prior?.owner||o.owner||'',date:today,method:'消息',stage:prior&&prior.stage!=='已结束'?prior.stage:'交付跟进',
    content:text,next:pending?(prior.next<today?today:prior.next):'',action:pending?prior.action:''});
  decisionChanged();
  if(id)rows(await inbox('remove',id));
  edit('');key('');notify('已关联到 '+o.number+' 的跟进记录，未更改发货和回款');
 }
 async function create(){
  if(matches.length||issues.length)return;
  const latest=(await api.tradeList()).filter(o=>o.kind==='销售');
  const check=findOrders(latest,input);
  if(check.matches.length||check.other.length!==other.length||check.similar.length!==similar.length){list(latest);notify('台账有更新，请核对已有订单');return}
  const order=await api.tradeSave(input as any);
  edit('');key('');
  if(id)rows(await inbox('remove',id));
  await refresh();notify('已建单，发货与收款待实际登记');open(order)
 }
 return <section className="ws-intake" data-testid="intake">
 <WorkAgenda orders={orders} showCard={showCard} open={open}/>
 <Auto scope={scope} company={company} companies={names} showCard={showCard} refreshProjects={refreshProjects} orders={orders} refreshSales={refresh} salesStatus={salesStatus} open={open} adopt={(raw:string,d:any)=>{edit(raw);fill({...d.guesses,number:d.number,party:d.party});notify([d.check,d.guesses.products||d.guesses.quantity?'含候选字段，请对照原件确认':'请核对识别结果'].filter(Boolean).join(' · '))}} occupied={busy||!!text.trim()}/>
 <div className="ws-row"><strong>快速记单</strong><span>粘贴聊天记录，或从表格复制型号、数量、单价三列</span></div>
 <div className="ws-row"><textarea ref={editor} disabled={busy} aria-label="订单原文" maxLength={20000} rows={text.includes('\n')?4:2} placeholder="例如：张总要了20台A8，每台150元，运费30，定金500" value={text} onChange={e=>edit(e.target.value)}/>
 <button className="btn" disabled={!text.trim()||busy} onClick={()=>run(save)}>{id?'保存修改':'先收下'}</button>
 {ready&&text.trim()&&<button className="btn" disabled={busy} onClick={()=>run(extract)}>AI 提取</button>}</div>
 {!!evidence.length&&<details className="ws-intake-evidence"><summary>AI 提取依据 · {evidence.length} 项</summary>
  {evidence.map((e,i)=>{
   const repeated=text.indexOf(e.text)!==text.lastIndexOf(e.text);
   return <button key={i} disabled={busy||repeated} onClick={()=>reveal(e.text)}>
    <b>{e.label}</b><span>{e.text}</span><small>{repeated?'多处匹配，待核对':'定位原文'}</small>
   </button>
  })}
 </details>}
 {text.trim()&&<>{matches.length?<div className="ws-row"><b>本次资料</b><span>{source.values.map(([key,v])=>key+' '+v).join(' · ')||'已找到相关订单'}</span></div>:<div className="ws-row"><b>{input.party||'客户待核对'}　{input.number||'自动编号'}</b>
 <span>{input.lines.map(l=>[l.model,l.quantity&&'× '+l.quantity+l.unit,l.price&&'@ '+l.price].filter(Boolean).join(' ')).join(' / ')}</span>
 <strong>{summary}</strong></div>}
 {(target||matches.length>1||similar.length>0||other.length>0)&&<div className="ws-match" role="status">
 <b>{target?target.company+' · '+target.number+' · '+target.party:matches.length>1?'同一单号匹配多张订单，请核对公司':other.length?'其他公司已有相关订单':'同一客户和型号已有订单'}</b>
 {target&&<span>　台账 {target.currency} {money(target.total)}</span>}
 {conflicts.length>0&&<div className="ws-difference">台账 → 本次资料　{conflicts.join('　·　')}</div>}
 {!matches.length&&[...other,...similar].slice(0,3).map(o=><button type="button" className="btn" key={o.id} onClick={()=>open(o.id)}>查看 {o.company} · {o.number}</button>)}
 </div>}
 <div className="ws-row"><label>我方公司　<input list="ws-companies" placeholder="首次指定，后续复用" value={input.company} disabled={busy||!!(fields as any).company||/我方公司|本公司/.test(text)} onChange={e=>choose(e.target.value)}/></label>
 <datalist id="ws-companies">{names.map(n=><option key={n}>{n}</option>)}</datalist>
 {matches.length?matches.map(o=><button className="btn" key={o.id} onClick={()=>open(o.id)}>查看已有订单 {o.company} · {o.number}</button>):issues.length?<span>请核对{issues.join('、')}，也可以先收下</span>:<button disabled={busy} className="btn primary" onClick={()=>run(create)}>{other.length||similar.length?'确认是独立新单，建单':'确认建单'}</button>}
 {canAttach&&<button className="btn" disabled={busy} onClick={()=>run(()=>attach(matches[0]))}>记为 {matches[0].party} 的跟进</button>}
 {id&&<button className="btn" disabled={busy} onClick={()=>run(async()=>{if(window.confirm('移除这条待补资料？已保存的订单不会改变。')){rows(await inbox('remove',id));edit('');key('')}})}>移除草稿</button>}
 {id&&<button className="btn" disabled={busy} onClick={()=>{edit('');key('')}}>收起草稿</button>}</div></>}
 <div role="status">{busy?'处理中…':msg}</div>
 <div className="ws-row">{Object.entries(todo).map(([k,v])=><button className="btn" key={k} aria-pressed={tab===k} onClick={()=>{search('');view(k===tab?'':k)}}>{k}　{v.length}</button>)}
 {tab&&<input aria-label="筛选订单" placeholder="单号、客户、业务员或型号" value={q} onChange={e=>search(e.target.value)}/>}</div>
 {tab&&<div className="ws-queue">{!visible.length&&<span>暂无匹配记录</span>}{visible.map(o=>o.body?<button key={o.id} disabled={!!text.trim()||busy} onClick={()=>{edit(o.body);key(o.id)}}>{o.body}</button>:
 <button key={o.id} onClick={()=>open(o.id)}><b>{o.number} · {o.party}</b>　{o.owner}　{pending(o).map((l:any)=>l.model+' 待发 '+(Number(l.quantity)-l.shipped)+l.unit).join(' / ')||o.delivery}　未收 {o.currency} {money(o.balance)}</button>)}</div>}
 </section>
}
