import type {Material} from './lattice';
import {indexedMetricBody} from './analysis-metrics';
import {scheduleClauses} from './date-change';

type Evidence=ReturnType<typeof scheduleClauses>[number] & {ref:string;card?:string;file:number;revision:number};

export function scheduleConflicts(sources:Material[]) {
  const groups=new Map<string,Map<number,Evidence[]>>();
  const seen=new Set<number>();
  for (const source of sources) {
    if (source.layer==='问题' || !source.fileVersion) continue;
    const body=indexedMetricBody(source);
    const id=source.fileVersion.id;
    if (!body || seen.has(id)) continue;
    seen.add(id);
    for (const event of scheduleClauses(body)) {
      const kind=event.kind.replace(/^(交付|交货|发货)(?:日期|日)$/u,'$1').replace(/^截止(?:日期|日|时间)$/u,'截止');
      const key=JSON.stringify([event.project,event.subject,kind]);
      const files=groups.get(key) ?? new Map<number,Evidence[]>();
      const rows=files.get(id) ?? [];
      rows.push({...event,file:id,revision:source.fileVersion.revision,card:source.card,ref:source.id,start:source.text.length-body.length+event.start});
      files.set(id,rows);
      groups.set(key,files);
    }
  }
  return [...groups].flatMap(([key,files])=>{
    const evidence=[...files.values()].filter(rows=>rows.length===1).flat().sort((a,b)=>a.day-b.day);
    if (evidence.length<2) return [];
    const gap=evidence[evidence.length-1].day-evidence[0].day;
    return gap ? [{key,gap,evidence}] : [];
  });
}
