import {Attendance as RosterTools} from './RosterAttendance';
import {PayReconciliation} from './PayReconciliation';
import {applyVariable,previewVariable,suggestVariable,variableFields} from '../core/variable-import';
import {attendanceReviewReason,money,payKinds,type VariablePay} from '../core/payroll';
import {payrollSummary,comparePayroll,payColumns,suggestPayroll} from '../core/payroll-review';
import {PayrollPanel} from './PayrollPanel';
import React,{useState} from 'react';
import {api} from './api';
import {Modal,confirmDialog} from './ui';
import {attendanceRows,blankPunch,marks,modes,monday,validCode,validateMonth,type Month,type Punch,type SavedMonth} from '../core/attendance';
import {applyAttendance,canQueueAbsence,columns,previewAttendance,suggestColumns,type Table} from '../core/attendance-import';

type FileOption={fileId:number|null;fileName:string};
function localDay(){
  const now=new Date();
  return new Date(+now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
function ImportAttendance({project,files,data,apply,review,variable,inspect}:{inspect?:(code:string)=>void;variable?:boolean;review?:ReturnType<typeof payrollSummary>;project:number|null;files:FileOption[];data:Month;apply:(data:Month)=>void}){
  const [kind,setKind]=useState<VariablePay['kind']>('计件');
  const [yuan,setYuan]=useState(false);
  const [localFile,setLocalFile]=useState('');
  const [tables,setTables]=useState<Table[]>([]);
  const [index,setIndex]=useState(0);
  const [header,setHeader]=useState(0);
  const [map,setMap]=useState<number[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [limit,setLimit]=useState(10);
  const table=tables[index];
  const preview=React.useMemo(()=>table&&!review&&!variable?previewAttendance(data,table,header,map):undefined,[data,table,header,map,review,variable]);
  const checks=React.useMemo(()=>table&&review?comparePayroll(data.month,review,table,header,map,yuan):undefined,[table,review,header,map,yuan,data.month]);
  const batch=React.useMemo(()=>table&&variable?previewVariable(data,table,header,map,yuan,kind):undefined,[data,table,variable,header,map,yuan,kind]);
  const count=batch?.rows.filter(r=>!r.issue).length??0;
  const absences=preview?.rows.filter(canQueueAbsence).length??0;
  const ready=preview?.rows.filter(r=>!r.issue).length??0;
  function select(t:Table,i:number,h=0){
    setYuan(false);setHeader(h);setIndex(i);setMap(variable?suggestVariable(t.rows[h],kind):(review?suggestPayroll:suggestColumns)(t.rows[h]));setLimit(10);
  }
  const options=files.filter(f=>f.fileId && /\.(xlsx|xlsm|csv|tsv)$/i.test(f.fileName));
  return <section className="att-import">
    {variable?<><label>计薪类型<select value={kind} onChange={e=>{
      const next=e.target.value as VariablePay['kind'];
      setKind(next);setYuan(false);setLimit(10);
      if(table)setMap(suggestVariable(table.rows[header],next));
    }}>{payKinds.map(k=><option key={k}>{k}</option>)}</select></label>
    <p>每次选择一种计薪类型。每行一个业务单号，按员工和月份核对。{kind!=='计件'?'比例按百分数填写，2.5 和 2.5% 均按 2.5% 计算。':''}请核对已有手填明细，避免重复计入。</p></>:review?<p>仅核对本月实发清单，使用员工代号和工资月份匹配。差额为清单金额减预计实发。不会写回工资或触发付款。</p>:<p>仅在本机读取。请用每人每天一行的表格。第一列可用工号，日期用 YYYY-MM-DD，时间用 HH:mm。隐藏的工作表和行不读取。</p>}
    <button className="btn btn-sm" disabled={busy} onClick={async()=>{
      setBusy(true);setError('');
      try{
        const picked=await api.chooseOfficeSheet();
        if(!picked)return;
        setTables([]);setLocalFile('');
        if(!picked.sheets[0]?.rows.length)throw Error('没有可用工作表');
        setLocalFile(picked.name);setTables(picked.sheets);select(picked.sheets[0],0);
      }catch(err){setTables([]);setLocalFile('');setError(String(err));}finally{setBusy(false);}
    }}>选择本机表格</button> {localFile||'支持 Excel、CSV、TSV'}
    {project!==null && options.length>0 && <label>看板表格 <select key={localFile} disabled={busy} defaultValue="" onChange={async e=>{
      const id=Number(e.target.value);
      setTables([]);setLocalFile('');setError('');
      if(!id)return;
      setBusy(true);
      try{
        const books=await api.officeSheets(project,id);
        if(!books.length||!books[0].rows.length)throw Error('没有可用工作表');
        setTables(books);select(books[0],0);
      }catch(err){setError(String(err));}finally{setBusy(false);}
    }}><option value="">选择文件</option>{options.map(f=><option key={f.fileId} value={f.fileId!}>{f.fileName} · #{f.fileId}</option>)}</select></label>}
    {busy && <p role="status">正在读取表格…</p>}
    {error && <p role="alert">{error}</p>}
    {table && <><div className="att-fields">
      <label>工作表<select value={index} onChange={e=>select(tables[+e.target.value],+e.target.value)}>{tables.map((t,i)=><option key={i} value={i}>{t.name}</option>)}</select></label>
      <label>表头行<select value={header} onChange={e=>select(table,index,+e.target.value)}>{table.rows.slice(0,30).map((r,i)=><option key={i} value={i}>第 {r.line} 行</option>)}</select></label>
      {(variable?variableFields(kind).map(f=>f[0]):review?payColumns:columns).map((name,i)=><label key={name}>{name}<select value={map[i]} onChange={e=>{setYuan(false);setMap(map.map((n,j)=>i===j?+e.target.value:n));}}>
        <option value={-1}>未选</option>{table.rows[header].values.map((v,j)=><option key={j} value={j} disabled={!v}>{j+1} · {v?.slice(0,22)}</option>)}
      </select></label>)}
    </div>
    {batch && <>
      {map[5]<0 && <label><input type="checkbox" checked={yuan} onChange={e=>setYuan(e.target.checked)}/>确认本表金额均为人民币元</label>}
      <p role="status">{batch.warning||('可导入 '+count+' 条 · 跳过 '+(batch.rows.length-count)+' 条 · 新增'+kind+' '+batch.total+' 元')}</p>
      <div className="att-preview">{batch.rows.slice(0,limit).map(r=><div key={r.entry.source!.line}>
        第 {r.entry.source!.line} 行 · {r.code} · 单号 {r.entry.source!.order} · {r.entry.label} {r.issue||
          (r.entry.base+' × '+r.entry.rate+(kind==='计件'?'':'%')+' = '+money(r.amount!)+' 元')}
      </div>)}</div>
      {batch.rows.length>limit && <button className="btn btn-sm" onClick={()=>setLimit(limit+50)}>查看更多</button>}
      <button className="btn btn-sm" disabled={!count} onClick={()=>apply(applyVariable(data,batch))}>确认将 {count} 条{kind}加入草稿</button>
    </>}
    {checks && <>
      {map[3]<0 && <label><input type="checkbox" checked={yuan} onChange={e=>setYuan(e.target.checked)}/>确认本表金额均为人民币元</label>}
      <p role="status">{checks.warning||('核对一致 '+checks.rows.filter(r=>!r.issue).length+' 条 · 待核实 '+checks.rows.filter(r=>r.issue).length+' 条')}</p>
      {!checks.warning && review && inspect && <PayReconciliation key={[localFile,index,header,...map].join(':')} data={data} summary={review} rows={checks.rows} inspect={inspect}/>}
    </>}
    {preview && <><p role="status">{preview.warning||('可导入 '+ready+' 条 · 跳过 '+(preview.rows.length-ready)+' 条。只补空白日期，不覆盖已有记录。')}</p>
    <div className="att-preview">{preview.rows.slice(0,limit).map(r=><div key={r.line}>第 {r.line} 行 · {r.code} · {r.date} · {r.punch.start} {r.punch.end} {r.punch.mark} <b>{r.issue}</b></div>)}</div>
    {preview.rows.length>limit && <button className="btn btn-sm" onClick={()=>setLimit(limit+50)}>查看更多</button>}
    <button className="btn btn-sm" disabled={!ready} onClick={()=>apply(applyAttendance(data,preview))}>将 {ready} 条加入草稿</button>
    {absences>0 && <div className="att-summary">
      <span>另有 {absences} 条无薪缺勤。可保留为待核实记录，逐日确认前不扣款。</span>
      <button className="btn btn-sm" onClick={()=>apply(applyAttendance(data,preview,true))}>
        {ready?'导入 '+ready+' 条并':''}保留 {absences} 条缺勤待核实
      </button>
    </div>}</>}</>}
  </section>;
}

export function Attendance({project:initial,files,onClose,workspace,projects=[]}:{project:number|null;files:FileOption[];onClose:()=>void;
  workspace?:'attendance'|'payroll';projects?:{id:number;name:string}[]}){
  const [project,setProject]=useState(initial);
  const [view,setView]=useState(workspace);
  const finance=view==='payroll';
  const today=localDay();
  const [month,setMonth]=useState(today.slice(0,7));
  const [saved,setSaved]=useState<SavedMonth>();
  const [draft,setDraft]=useState<Month>();
  const [code,setCode]=useState('');
  const [name,setName]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [upload,setUpload]=useState<false|'attendance'|'pay'>(false);
  const [overview,setOverview]=useState(false);
  const [reviewOnly,setReviewOnly]=useState(false);
  const [returnToPayroll,setReturnToPayroll]=useState(false);
  const pendingHeading=React.useRef<HTMLDivElement>(null);
  const reviewHeading=React.useRef<HTMLDivElement>(null);
  const [jump,setJump]=useState<'days'|'summary'|'pay'>();
  React.useEffect(()=>{
    if(!jump) return;
    if(jump==='pay'){
      const details=document.querySelector<HTMLDetailsElement>('.att-modal [data-testid="payroll"]');
      if(details){details.open=true;details.querySelector('summary')?.focus();}
      setJump(undefined);return;
    }
    const target=jump==='days'?pendingHeading.current:reviewHeading.current;
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'center'});
    setJump(undefined);
  },[jump]);
  const totals=React.useMemo(()=>overview&&draft?payrollSummary(draft,today):undefined,[overview,draft,today]);
  const [filter,setFilter]=useState(false);
  const dirty=saved?.data!==draft;
  const person=draft?.people.find(p=>p.code===code);
  const rows=draft?attendanceRows(draft,person??{code:'',days:{}},today):[];
  React.useEffect(()=>{
    let live=true;
    setReviewOnly(false);setReturnToPayroll(false);
    setSaved(undefined);setDraft(undefined);setMessage('读取中…');setUpload(false);setOverview(finance);setName('');setFilter(false);
    api.attendanceMonth(project,month).then(result=>{
      if(!live)return;
      setSaved(result);setDraft(result.data);setCode(result.data.people[0]?.code??'');
      setMessage(result.revision?'':result.data.people.length?'沿用上月员工和排班，请核对后保存。':'首次使用请核对基准周。');
    }).catch(e=>{if(live)setMessage(String(e));});
    return ()=>{live=false;};
  },[project,month]);
  async function canLeave(){return !busy && (!dirty||await confirmDialog('放弃未保存的考勤？','当前月份的修改将丢失。','放弃修改',true));}
  async function close(){if(await canLeave())onClose();}
  function update(next:Month){
    try{validateMonth(next);setDraft(next);setMessage('尚未保存');return true;}
    catch(e){setMessage(String(e));return false;}
  }
  function edit(date:string,patch:Partial<Punch>){
    if(!draft||!person)return;
    const days={...person.days,[date]:{...blankPunch(),...person.days[date],...patch}};
    if(!Object.values(days[date]).some(Boolean))delete days[date];
    update({...draft,people:draft.people.map(p=>p===person?{...p,days}:p)});
  }
  async function save(){
    if(!draft||!saved)return;
    setBusy(true);
    try{
      validateMonth(draft);
      const result=await api.attendanceMonth(project,month,{revision:saved.revision,data:draft});
      setSaved(result);setDraft(result.data);setMessage('本月考勤已保存到本机');
    }catch(e){setMessage(String(e));}finally{setBusy(false);}
  }
  const [tools,showTools]=useState(false);
  if(tools)return <RosterTools key={month} project={project} files={files} workspace={view} projects={projects} initialMonth={month} onClose={()=>{showTools(false);api.attendanceMonth(project,month).then(s=>{setSaved(s);setDraft(s.data)}).catch(e=>setMessage(String(e)))}}/>;
  return <Modal title={workspace?(finance?'财务薪资':'人事考勤'):'考勤与工资'} className={'att-modal '+(finance?'att-finance':'att-schedule')} width={1140} onClose={close} footer={<>
    <span role="status">{message}</span><button className="btn" disabled={dirty||busy||!draft} title="请先保存当前修改" onClick={()=>showTools(true)}>同步花名册与工资条</button><button className="btn" onClick={close}>关闭</button>
    <button className="btn btn-primary" disabled={busy||!draft||(!dirty && !!saved?.revision)} onClick={save}>保存本月</button>
  </>}>
    <fieldset disabled={busy} className="att-body">
      <div className="att-fields att-switch">{workspace && <>
        <button className={'btn '+(!finance?'btn-primary':'')} aria-pressed={!finance} onClick={()=>{setReturnToPayroll(false);setView('attendance');setOverview(false);setUpload(false);}}>人事考勤</button>
        <button className={'btn '+(finance?'btn-primary':'')} aria-pressed={finance} onClick={()=>{setReturnToPayroll(false);setView('payroll');setOverview(true);setUpload(false);}}>财务薪资</button>
        </>}
          {!finance && <button className="btn" aria-expanded={upload==='attendance'} onClick={()=>{setOverview(false);setUpload(upload==='attendance'?false:'attendance');}}>{upload==='attendance'?'收起导入':'导入考勤表'}</button>}
        {workspace&&<label>记录范围<select value={project??''} onChange={async e=>{
          const next=e.target.value?Number(e.target.value):null;
          if(await canLeave())setProject(next);
        }}><option value="">工作台 · 独立台账</option>
          {projects.map(p=><option value={p.id} key={p.id}>项目 · {p.name}</option>)}
        </select></label>}
      </div>
      <div className="att-layout"><aside className="att-controls">
      <h3>{finance?'工资月份':'排班设置'}</h3>
      <div className="att-fields"><label>考勤月份<input type="month" value={month} min="1900-01" max="2199-12" onChange={async e=>{
        const next=e.target.value;if(next && await canLeave())setMonth(next);
      }}/></label>
      {draft && !finance && <>
        <label>班制<select value={draft.mode} onChange={e=>update({...draft,mode:e.target.value as Month['mode']})}>{modes.map(m=><option key={m}>{m}</option>)}</select></label>
        {draft.mode==='大小周' && <>
          <label>基准周内任一天<input type="date" value={draft.anchor} onChange={e=>{if(e.target.value)update({...draft,anchor:e.target.value});}}/></label>
          <label>该周安排<select value={String(draft.single)} onChange={e=>update({...draft,single:e.target.value==='true'})}>
            <option value="true">周六上班 · 单休</option><option value="false">周六休息 · 双休</option></select></label>
        </>}
      </>}</div>
      {draft && <>
        {finance?<p className="muted">按当前台账的考勤记录试算。切换到人事考勤可核对排班和缺勤。</p>:<p className="muted">{draft.mode==='大小周'?monday(draft.anchor)+' 起每周交替，跨月延续。':''}调班对全员生效，节假日可单独调整。</p>}
        <h3>员工 <small>{draft.people.length} 人</small></h3>
        <div className="att-fields att-staff">
          <label>当前员工<select value={code} disabled={!draft.people.length} onChange={e=>{setCode(e.target.value);setFilter(false);}}>
            {!draft.people.length && <option value="">未添加</option>}{draft.people.map(p=><option key={p.code}>{p.code}</option>)}</select></label>
          <label>新员工代号<input onKeyDown={e=>{if(e.key==="Enter")(e.currentTarget.parentElement?.nextElementSibling as HTMLButtonElement)?.click()}} maxLength={32} value={name} placeholder="例如 A012" onChange={e=>setName(e.target.value)}/></label>
          <button className="btn" disabled={!name.trim()} onClick={()=>{
            const id=name.trim();
            if(!validCode(id)||draft.people.some(p=>p.code===id))return setMessage('请使用不重复的字母、数字、中文、短横线或下划线');
            if(update({...draft,people:[...draft.people,{code:id,days:{}}]})){setCode(id);setName('');setFilter(false);}
          }}>添加员工</button>
          {person && <button className="btn btn-sm" onClick={async()=>{
            if(await confirmDialog('从本月移除 '+person.code+'？','该员工本月的考勤和工资将在保存后移除，其他月份保留。','移除',true)){
              const people=draft.people.filter(p=>p!==person);
              if(update({...draft,people})){setCode(people[0]?.code??'');setFilter(false);}
            }
          }}>移出本月</button>}
          {view!=='attendance' && <button className="btn" disabled={!draft.people.length} aria-expanded={upload==='pay'} onClick={()=>{setOverview(false);setUpload(upload==='pay'?false:'pay');}}>{upload==='pay'?'收起计薪导入':'导入计件、绩效、提成'}</button>}
          {view!=='attendance' && <button className="btn" disabled={!draft.people.length} aria-expanded={overview} onClick={()=>{setUpload(false);setOverview(!overview);}}>{overview?'收起工资表':'全员工资表'}</button>}
        </div>
      </>}</aside>
      {draft && <div className="att-main">
        <div className="att-caption"><h3>{Number(month.slice(0,4))} 年 {Number(month.slice(5))} 月</h3><span>{finance?'薪资核对':person?code+' · 出勤明细':'全员排班'}</span></div>
        {totals && draft.people.length>0 && <section className="att-pay" data-testid="payroll-summary">
          <div className="pay-headline"><div><span>本月预计实发</span><strong>¥ {totals.net}</strong></div><span>已计入 {totals.count} / {totals.entries.length} 人</span></div>
          <div className="pay-metrics">{[['应发',totals.gross],['个人五险一金',totals.personal],['单位五险一金',totals.company],['单位成本',totals.cost]].map(([k,v])=><div key={k}><span>{k}</span><b>{v} 元</b></div>)}</div>
          <p className="pay-variable">计件 {totals.piece} 元　·　绩效 {totals.performance} 元　·　提成 {totals.commission} 元（已冲回 {totals.reversal} 元）</p>
          <p className="pay-note">缺卡和假别未定不扣款。未填或无效工资不计入，空白个税与缴费暂按零计算。</p>
          <div className="att-fields" ref={reviewHeading} tabIndex={-1}>
            <button className="btn btn-sm" aria-pressed={reviewOnly} onClick={()=>setReviewOnly(!reviewOnly)}>
              {reviewOnly?'显示全员':'只看待复核'} · {totals.reviews.length} 人
            </button>
            <span>实发为负 {totals.entries.filter(e=>e.result.negative).length} 人 · 未计入 {totals.entries.length-totals.count} 人 · 考勤待核实 {totals.reviewDays} 人天</span>
          </div>
          {reviewOnly && !totals.reviews.length && <p role="status">当前没有待复核的工资或考勤。</p>}
          <div className="att-preview pay-people">{(reviewOnly?totals.reviews:totals.entries).map(({code:id,result,issues})=><div key={id}>
            <button className="lg-link" onClick={()=>{setCode(id);setFilter(false);setOverview(false);}}>{id}</button> · {result.error||('预计实发 '+result.net+' 元 · 无薪缺勤 '+result.unpaid?.length+' 天')}
            {result.negative && <strong className="warn-text"> · 实发为负，请核对扣款</strong>}
            {!!issues.length && <button className="lg-link" aria-label={'核实 '+id+' 的考勤'} onClick={()=>{
              setCode(id);setFilter(true);setOverview(false);setUpload(false);setReturnToPayroll(true);
              if(workspace)setView('attendance');
              setJump('days');
            }}>核实考勤 {issues.length} 天 · {issues[0].date.slice(5)} {issues[0].reason}</button>}
          </div>)}</div>
          <details><summary>与实发清单对账</summary><ImportAttendance project={project} files={files} data={draft} review={totals} inspect={id=>{setCode(id);setJump("pay");}} apply={()=>{}}/></details>
        </section>}
        {upload && <ImportAttendance key={upload} variable={upload==='pay'} project={project} files={files} data={draft} apply={next=>{
          if(update(next)){setCode(code||next.people[0].code);setUpload(false);setMessage('已导入草稿，核对后保存本月');}
        }}/>}
        <div className="att-summary" ref={pendingHeading} tabIndex={-1}>
          {returnToPayroll && <button className="btn btn-sm" onClick={()=>{
            setReturnToPayroll(false);setOverview(true);setFilter(false);setUpload(false);
            if(workspace)setView('payroll');
            setJump('summary');
          }}>返回工资表</button>}
          <div className="att-stat"><span>应出勤</span><b>{rows.filter(r=>r.expected).length}</b> 天</div>
          {person?<><div className="att-stat"><span>工作日出勤</span><b>{rows.filter(r=>r.expected&&r.attended).length}</b> 天</div>
          <div className="att-stat"><span>请假</span><b>{rows.filter(r=>r.expected&&['请假','带薪假','无薪缺勤'].includes(r.status)).length}</b> 天</div>
          {!finance && <label className="att-stat att-alert"><span><input type="checkbox" checked={filter} onChange={e=>setFilter(e.target.checked)}/>只看待核实</span><b>{rows.filter(r=>attendanceReviewReason(r,today)).length}</b> 天</label>}</>:
          <><div className="att-stat"><span>休息日</span><b>{rows.filter(r=>!r.work).length}</b> 天</div><div className="att-stat"><span>手动调班</span><b>{Object.keys(draft.overrides).length}</b> 天</div></>}
        </div>
        {totals && person && <button className="lg-link pay-check-back" onClick={()=>{const target=document.querySelector<HTMLElement>('.att-modal .pay-check select'); if(target){target.closest('details')!.open=true;target.focus();}}}>返回对账筛选</button>}
        {view!=='attendance' && person && <PayrollPanel expanded={finance} key={code} data={draft} person={person} today={today} change={pay=>{
          setDraft({...draft,people:draft.people.map(p=>p===person?{...p,pay}:p)});setMessage('尚未保存');
        }}/>}
        {!person && <p className="att-hint">{finance?'请先添加员工，或切换至人事考勤导入考勤表。':'选择日期下的班次即可调班。导入考勤表后自动汇总员工出勤。'}</p>}
        {!finance && <div className={person?'att-ledger':'att-calendar'}>
          {person?<div className="att-columns">{['日期','全员排班','上班','下班','考勤状态','核对结果','备注'].map(k=><span key={k}>{k}</span>)}</div>:
          Array.from('一二三四五六日',w=><span className="att-weekday" key={w}>周{w}</span>)}
          {person&&filter&&!rows.some(r=>attendanceReviewReason(r,today))&&<p className="att-hint">本月没有待核实的记录</p>}
        {rows.filter(r=>!person||!filter||attendanceReviewReason(r,today)).map(r=>{
          const reason=attendanceReviewReason(r,today);
          const prefix=r.date+' ';
          return <div className="att-day" key={r.date} data-rest={!r.work} data-today={r.date===today} data-adjusted={!!r.override} style={!person&&r.date.endsWith('-01')?{gridColumnStart:r.weekday||7}:undefined}>
            <b>{person?r.date.slice(5)+' 周'+'日一二三四五六'[r.weekday]:Number(r.date.slice(-2))}</b>
            <select aria-label={prefix+'全员排班'} value={r.override??''} onChange={e=>{
              const overrides={...draft.overrides};
              if(!e.target.value)delete overrides[r.date];else overrides[r.date]=e.target.value as '上班'|'休息';
              update({...draft,overrides});
            }}><option value="">{person?"默认 · ":""}{r.weekday===0||r.weekday===6&&!r.single?'休息':'上班'}</option><option>上班</option><option>休息</option></select>
            {person && <>
              <input type="time" aria-label={prefix+'上班'} value={r.punch.start} onChange={e=>edit(r.date,{start:e.target.value})}/>
              <input type="time" aria-label={prefix+'下班'} value={r.punch.end} onChange={e=>edit(r.date,{end:e.target.value})}/>
              <select aria-label={prefix+'考勤状态'} value={r.punch.mark} onChange={e=>edit(r.date,{mark:e.target.value as Punch['mark']})}>
                {marks.map(m=><option value={m} key={m}>{m||'自动判断'}</option>)}</select>
              <span className={reason?'att-result att-review':'att-result'}>{reason||r.status}</span>
              <input aria-label={prefix+'备注'} placeholder="备注" maxLength={100} value={r.punch.note} onChange={e=>edit(r.date,{note:e.target.value})}/>
            </>}
          </div>;
        })}</div>}
      </div>}
      </div>
    </fieldset>
  </Modal>;
}
