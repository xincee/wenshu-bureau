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
 const [expanded,setExpanded]=useState('');
 const [projectOpen,showProjects]=useState(true);
 const area=['home','inbox','unfinished','category','uncategorized','smart','root','favorites','recent'].includes(nav.kind)?'files':
 ['knowledge','worklog'].includes(nav.kind)?'notes':['admin','reminders','radar','social'].includes(nav.kind)||['attendance','payroll'].includes(modal?.type)?'office':
 ['rules','versions','dupes','batches','vault'].includes(nav.kind)?'tools':'';
 useEffect(()=>{setExpanded(area);if(nav.kind==='project')showProjects(true)},[area,nav.kind]);
 function item(id:string,rename?:string){
  const el=find(id);if(!el)return null;
  const on=modal?.type==='business'?id===(modal.contacts?'contacts':'business'):el.props.on;
  return React.cloneElement(el,{key:id,on,label:rename||el.props.label});
 }
 const group=(id:string,label:string,nodes:React.ReactNode,badge=0)=>{
  const visible=expanded===id;
  return <div className="ws-folder" key={id}>
    <button type="button" className="ws-toggle" data-testid={'section-'+id} aria-expanded={visible}
     onClick={()=>setExpanded(visible?'':id)}><span>{label}</span>{badge>0&&<small>{badge}</small>}<span aria-hidden="true">{visible?'⌄':'›'}</span></button>
    {visible&&<div className="side-group">{nodes}</div>}
  </div>
 };
 const files=['folders','categories','unfinished'].map(k=>section(k));
 return <nav className="sidebar ws-sidebar" aria-label={tr('主要导航','Main navigation')}>
  <div className="side-group ws-pinned">
   {item('workbench')}
   {item('business',tr('销售订单','Sales orders'))}
   {!privateMode&&React.cloneElement(primary,{key:'contacts',testid:'nav-contacts',icon:'phone',label:tr('客户跟进','Customers'),on:modal?.type==='business'&&modal.contacts,onClick:()=>go({type:'business',contacts:true})})}
   {item('overview')}
   {item('all')}
  </div>
  <div className="ws-project">
   <div className="ws-project-title">{item('projects',tr('项目看板','Project boards'))}{collab.props.action}</div>
   {projectList&&<>
    <button className="ws-toggle" aria-expanded={projectOpen} onClick={()=>showProjects(!projectOpen)}>{tr('项目列表','Projects')}<span aria-hidden="true">{projectOpen?'⌄':'›'}</span></button>
    {projectOpen&&projectList}
   </>}
  </div>
  <div className="ws-sections">
   {group('office',tr('人事、财务与行政','HR, finance & admin'),<>{item('attendance')}{item('payroll')}{work.filter(el=>!['nav-business','nav-attendance','nav-payroll'].includes(el.props.testid))}</>,office.props.badge?office.props.count:0)}
   {group('files',tr('文件夹与收件箱','Folders & inbox'),<>{item('inbox')}{item('home',tr('文件首页','File dashboard'))}{files}</>,find('inbox')?.props.count)}
   {group('notes',tr('知识库与日志','Knowledge & log'),<>{item('knowledge')}{item('worklog')}</>,find('knowledge')?.props.count)}
   {group('tools',tr('整理与工具','Rules & tools'),tools.props.children,tools.props.badge?tools.props.count:0)}
  </div>
 </nav>
}
