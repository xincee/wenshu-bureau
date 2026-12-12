import {daysBetween} from './calendar';
import {validDeadline} from './date-change';
import type {BoardItem} from './projects';

export function pendingDeadlines(items:BoardItem[],stale:ReadonlyMap<string,boolean>) {
  return items.flatMap(item=>{
    const m=item.meta;
    if (!m?.taskSource || m.taskDone || !m.risk?.deadlines?.length || stale.get(m.taskSource)!==false) return [];
    return [{id:item.id,scopes:m.risk.deadlines}];
  });
}

export function deadlineNotice(today:string,limits:(string|null)[]) {
  const date=limits.filter((v):v is string=>!!v && validDeadline(v)).sort()[0];
  if (!date) return;
  const days=daysBetween(today,date);
  if (days>3) return;
  const label=days<0?'已过最晚日期 '+(-days)+' 天':days===0?'今天是最晚日期':'距最晚日期 '+days+' 天';
  return {date,days,label};
}
