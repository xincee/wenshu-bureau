import {indexedMetricBody, fileMetricChange, noteMetricChange} from './analysis-metrics';
import {noteDateChange} from './date-change';
import type {Material} from './lattice';

// Match independent sentences without sending unrelated revised values across IPC.
// Leave every other edit intact so the full-body comparison can reject context drift.
export function fileChanges(source:Material,indexed:string) {
  const old=indexedMetricBody(source);
  if (!old || !indexed.trim() || indexed.length>2400) return;
  const split=(text:string)=>text.split(/([。；;\n])/u);
  const before=split(old);
  const now=split(indexed);
  if (before.length!==now.length) return;
  const forDates=[...now],forValues=[...now];
  for (let i=0;i<before.length;i+=2) {
    if (!before[i] || before[i]===now[i]) continue;
    const fragment={text:'[便签]\n'+before[i].trim()};
    const quote=before[i].trim();
    if (noteMetricChange(fragment,now[i],quote)) forDates[i]=before[i];
    if (noteDateChange(fragment,now[i],quote)) forValues[i]=before[i];
  }
  const previous={text:'[便签]\n'+old};
  const dates=forDates.join(''), values=forValues.join('');
  return {
    date:(quote:string)=>noteDateChange(previous,dates,quote),
    value:(quote:string)=>fileMetricChange(source,values,quote),
  };
}
