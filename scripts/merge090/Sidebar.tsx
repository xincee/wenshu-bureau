import React,{useState,useEffect} from 'react';
import {forgetReview} from './review-session';

// Keep the desktop application's callbacks, privacy gates, project drops and badges.
export function Sidebar({children,nav,modal,go,english,privateMode}:any){
 useEffect(()=>{if(privateMode)forgetReview()},[privateMode]);
 const tr=(zh:string,en:string)=>english?en:zh;
 const parts=React.Children.toArray(children) as React.ReactElement<any>[];
 const section=(name:string)=>parts.find(p=>p.props.id===name)!;
 const collab=section('collab'),office=section('ops'),tools=section('tools');
 const top=React.Children.toArray(parts[0].props.children) as React.ReactElement<any>[];
 const work=React.Children.toArray(office.props.children) as React.ReactElement<any>[];
 const projects=React.Children.toArray(collab.props.children) as React.ReactElement<any>[];
 const all=[...top,...work,...projects];
 const find=(id:string)=>all.find(el=>el.props.testid==='nav-'+id);
 const primary=find('workbench')!;
 const projectList=projects.find(p=>p.props['data-testid']==='side-projects');
 const [panel,setPanel]=useState<'files'|'more'|null>(null);
 const [full,setFull]=useState(false);
 const drawer=React.useRef<HTMLDialogElement>(null);
 const rail=React.useRef<HTMLElement>(null);
 useEffect(()=>{
   const dialog=drawer.current!;
   if(!panel){dialog.close();return}
   const position=()=>dialog.style.left=Math.min(rail.current!.getBoundingClientRect().right+8,window.innerWidth-dialog.offsetWidth-10)+'px';
   dialog.showModal();
   position();
   window.addEventListener('resize',position);
   return ()=>window.removeEventListener('resize',position);
 },[panel]);
 useEffect(()=>{setPanel(null);setFull(false)},[privateMode]);
 const selected=modal?.type==='business';
 function item(id:string,rename?:string){
   const el=find(id);if(!el)return null;
   return React.cloneElement(el,{key:id,on:selected?id==='business':el.props.on,label:rename||el.props.label});
 }
 const list=projectList?React.Children.toArray(projectList.props.children) as React.ReactElement<any>[]:[];
 const recent=list.filter(e=>e.type==='div');
 const shortcuts=recent.slice(0,3);
 const active=recent.find(e=>e.props.children?.props?.on);
 if(active&&!shortcuts.includes(active))shortcuts[2]=active;
 const extra=list.length>3||list.length!==recent.length;
 const files=panel==='files';
 const title=files?tr('文件中心','Files'):tr('更多工具','More tools');
 const sectionBlock=(name:string,items:React.ReactNode)=><section><h3>{name}</h3><div className="side-group">{items}</div></section>;
 return <nav className="sidebar ws-sidebar" ref={rail} aria-label={tr('主要导航','Main navigation')}>
  <div className="side-group ws-pinned">
   {item('workbench')}
   {item('business',tr('业务管理','Business'))}
   {item('projects',tr('项目看板','Boards'))}
   {item('overview')}
   <button className={'ws-entry '+(files||['all','home','inbox','root','category','recent','favorites','smart','unfinished','uncategorized'].includes(nav.kind)?'active':'')} data-testid="section-files" aria-haspopup="dialog" aria-expanded={files} onClick={()=>setPanel('files')}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>
    {tr('文件中心','Files')}{!!find('inbox')?.props.count&&<small>{find('inbox')?.props.count}</small>}<span>›</span>
   </button>
  </div>
  <div className="ws-project">
   <div className="ws-project-title"><b>{tr('项目','Projects')}</b>{collab.props.action}</div>
   {projectList&&React.cloneElement(projectList,{},full?list:shortcuts)}
   {extra&&<button className="ws-expand" aria-expanded={full} onClick={()=>setFull(!full)}>{full?tr('收起列表','Show less'):tr('全部项目与归档','All & archived')}</button>}
  </div>
  <div className="ws-bottom">
   <button className="ws-entry" data-testid="section-more" aria-haspopup="dialog" aria-expanded={panel==='more'} onClick={()=>setPanel('more')}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>
    {tr('更多工具','More tools')}<span>›</span>
   </button>
   <button className="ws-entry" onClick={()=>go({type:'settings'})}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/></svg>
    {tr('设置','Settings')}<small>v0.10.1</small>
   </button>
  </div>
  <dialog className="ws-drawer" data-panel={panel} aria-label={title} ref={drawer} onClose={()=>setPanel(null)} onClick={e=>{
    const t=e.target as HTMLElement;
    if(t.closest('.side-item:not(.disabled)')&&!t.closest('button'))setPanel(null);
    if(t===drawer.current){
      const bounds=t.getBoundingClientRect();
      if(e.clientX<bounds.left||e.clientX>bounds.right||e.clientY<bounds.top||e.clientY>bounds.bottom)setPanel(null);
    }
  }}>
    <header><h2>{title}</h2><button className="btn" aria-label={tr('关闭面板','Close panel')} onClick={()=>setPanel(null)}>×</button></header>
    {files?<>{sectionBlock(tr('浏览','Browse'),<>{item('all')}{item('inbox')}{item('home',tr('文件首页','File dashboard'))}</>)}
      {['folders','categories','unfinished'].map(section)}</>:panel==='more'&&<>
      {sectionBlock(tr('业务与行政','Business & admin'),<>
       {!privateMode&&React.cloneElement(primary,{key:'contacts',testid:'nav-contacts',icon:'phone',label:tr('客户跟进','Customers'),on:selected&&modal.contacts,onClick:()=>go({type:'business',contacts:true})})}
       {work.filter(el=>el.props.testid!=='nav-business')}
      </>)}
      {sectionBlock(tr('知识与协作','Knowledge'),<>{item('knowledge')}{item('mindmap')}{item('worklog')}</>)}
      {sectionBlock(tr('整理与工具','Utilities'),tools.props.children)}
    </>}
  </dialog>
 </nav>
}
