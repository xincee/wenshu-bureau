import {datedSources} from './lattice-evidence';
import type {Material} from './lattice';

function schedule(text:string) {
  // The timeline is chronological. Match revisions by source order instead.
  const dates=datedSources([{id:'note',layer:'选中',sensitive:false,text}])
    .sort((a,b)=>a.start-b.start);
  return dates.map(event=>{
    const end=event.start+event.date.length;
    const left=text.slice(0,event.start).split(/[。；;\n]/u).pop()!.trimStart();
    const right=text.slice(end).split(/[。；;\n]/u)[0].trimEnd();
    const named=left.match(/^(.+?)(?:计划|预计)?(交付日期|交付日|交货日期|交货日|交期|发货日期|发货日|截止日期|截止日|截止时间|截止)\s*(?:为|是|[:：])?\s*$/u);
    const planned=left.match(/^(.+?)(?:(?:计划|预计|预定)于?|定于)\s*$/u);
    const subject=(named?.[1] ?? planned?.[1] ?? '').trim();
    const kind=named?.[2] ?? right.trim();
    if (!event.year || !/^[\p{L}\d _-]{1,60}$/u.test(subject) ||
        !/\p{L}/u.test(subject) || /未|已|实际|不|无|否|非|取消|作废|撤销|拟|可能|预计会|暂定|待定|如果|建议|原定|延期|推迟|提前|调整|变更|改为|最迟|计划$|预计$/u.test(subject) ||
        (named ? !!right : !planned || !/^(交付|交货|发货)$/u.test(kind))) return;
    const day=Date.UTC(event.year,event.month-1,event.day)/86400000;
    return {subject,kind,day,date:event.date,start:event.start-left.length,end:end+right.length};
  });
}

export function hasScheduleQuote(body:string,quote:string) {
  const at=body.indexOf(quote);
  if (at<0 || at!==body.lastIndexOf(quote)) return false;
  const events=schedule(body);
  const matches=events.filter(e=>e && e.start>=at && e.end<=at+quote.length);
  const first=matches[0];
  return !!first && matches.length===1 &&
    events.filter(e=>e?.subject===first.subject && e.kind===first.kind).length===1;
}

export function noteDateChange(source:Pick<Material,'text'|'truncated'>,current:string,quote:string) {
  const header=source.text.match(/^\[(?:便签|文字)\]\n/);
  if (!header || source.truncated || !quote || /\[(?:凭据|密钥|邮箱|号码)\]|…|【中间省略】/.test(source.text)) return;
  const old=source.text.slice(header[0].length);
  const now=current.replace(/\r\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
  if (now.length>2400) return;
  const at=old.indexOf(quote);
  if (at<0 || at!==old.lastIndexOf(quote) || now.includes(quote)) return;
  const before=schedule(old),after=schedule(now);
  if (before.length!==after.length) return;
  const candidates=before.filter(e=>e && e.start>=at && e.end<=at+quote.length);
  const a=candidates[0];
  if (!a || candidates.length!==1) return;
  const b=after[before.indexOf(a)];
  if (!b || a.subject!==b.subject || a.kind!==b.kind || b.day===a.day) return;
  for (const snapshot of [before,after]) {
    if (snapshot.filter(e=>e?.subject===a.subject && e.kind===a.kind).length!==1) return;
  }
  // Require all surrounding text to stay fixed; independent deadlines may change together.
  const skeleton=(text:string,events:typeof before)=>{
    let result=text;
    for (const e of [...events].reverse()) if (e) {
      const chunk=text.slice(e.start,e.end);
      result=result.slice(0,e.start)+chunk.replace(e.date,'#')+result.slice(e.end);
    }
    return result;
  };
  if (skeleton(old,before)!==skeleton(now,after)) return;
  return {before:a.date,after:b.date,days:b.day-a.day};
}

export type DateChange = NonNullable<ReturnType<typeof noteDateChange>>;

export function scheduleIdentity(quote:string) {
  const events=schedule(quote).filter(e=>!!e);
  if (events.length===1) return [events[0].subject,events[0].kind];
}

function calendarDay(text:string) {
  const match=/^(\d{4})(?:年|[-./])(\d{1,2})(?:月|[-./])(\d{1,2})日?$/.exec(text);
  if (!match) return;
  const [,year,month,day]=match.map(Number);
  const ms=Date.UTC(year,month-1,day);
  if (new Date(ms).toISOString().slice(0,10)!==[year,String(month).padStart(2,'0'),String(day).padStart(2,'0')].join('-')) return;
  return ms/86400000;
}

export function validDeadline(text:string) {
  return typeof text==='string' && /^\d{4}-\d{2}-\d{2}$/.test(text) && calendarDay(text)!==undefined;
}

export function deadlineStatus(change:DateChange,limit:string) {
  const day=calendarDay(limit), after=calendarDay(change.after);
  if (day===undefined || after===undefined) return;
  const diff=after-day,wasOver=diff>change.days;
  return {over:diff>0,excess:diff+' 个自然日',label:diff>0 ?
    (wasOver?'计划仍晚于期限':'计划本次超期') :
    wasOver?'计划已回到期限内':diff===0?'计划正好到期':'计划在期限内'};
}

// A project heading applies only when the entire indexed body has one explicit identifier.
export function scheduleClauses(body:string) {
  const ids=[...body.matchAll(/项目编号/g)];
  if (ids.length!==1) return [];
  const header=/(?:^|[。；;\n])\s*项目编号\s*[:：]\s*([A-Za-z0-9][A-Za-z0-9_-]{0,39})\s*[，,。；;\n]/u.exec(body);
  if (!header || !/\d/.test(header[1])) return [];
  const offset=header.index+header[0].length;
  return schedule(body.slice(offset)).flatMap(e=>e ? [{
    project:header[1],subject:e.subject,kind:e.kind,date:e.date,day:e.day,
    start:offset+e.start,text:body.slice(offset+e.start,offset+e.end)
  }] : []);
}

// A single plan has no prior date. Never infer a transition or actual delivery.
export function planStatus(date:string,limit:string) {
  const day=calendarDay(date),deadline=calendarDay(limit);
  if (day===undefined || deadline===undefined) return;
  const gap=day-deadline;
  return {over:gap>0,excess:gap>0 ? gap+' 个自然日' : '',
    label:gap>0?'计划晚于期限':gap===0?'计划与期限同日':'计划在期限内'};
}
