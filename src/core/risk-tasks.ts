import {reportPosition} from './lattice';
import type {RiskCheck} from './risk-facts';
import {MAX_ITEMS,sha256Hex,type Board} from './projects';

type Snapshot=Pick<Board,'items'|'edges'>;

// Apply in the same undo step as the report. A rule edit alone never reopens a task.
export function followRisks(board:Snapshot,source:string,checks:RiskCheck[],newId:()=>string) {
  const items=board.items.slice(),edges=board.edges.slice();
  let created=0,changed=0;
  for (const check of checks) {
    const matches=items.filter(i=>i.meta?.risk?.issue===check.issue);
    const active=matches.find(i=>!i.meta?.taskDone);
    const last=active ?? matches.at(-1);
    const old=last?.meta?.risk;
    const material=old?.facts!==check.facts;
    const risk={...(check.kind==='schedule' && {deadlines:check.rows.flatMap(row=>row.scope?[row.scope]:[])}),
      issue:check.issue,facts:check.facts,breach:check.breach,over:check.over};
    const perspective=check.kind==='budget'?'预算核实':'排期核实';
    let target:string;
    if (active && old) {
      if (material && (old.over!==risk.over || old.breach!==risk.breach)) changed++;
      target=active.id;
      items[items.indexOf(active)]={...active,meta:{...active.meta,risk,taskSource:source}};
    } else {
      if (!check.over || !material || old?.breach===risk.breach) continue;
      if (items.length>=MAX_ITEMS) throw Error('没有足够空间创建核实任务，请先整理看板');
      target='risk_'+sha256Hex(JSON.stringify([check.issue,source])).slice(0,24);
      if (items.some(i=>i.id===target)) throw Error('已存在同一轮核实任务');
      items.push({id:target,type:'note',text:'核实'+(check.kind==='budget'?'预算差异及适用上限':'排期差异及有效版本'),
        color:'green',z:items.length+1,...reportPosition(items,[source],290,190),w:290,h:190,
        fileId:null,fileName:'',filePath:'',kbId:null,
        meta:{taskSource:source,taskDone:false,perspective,risk}});
      if (last) edges.push({id:newId(),from:last.id,to:target,label:'再次跟进',kind:'normal',arrow:'end',color:''});
      created++;
    }
    edges.push({id:newId(),from:source,to:target,label:active?'更新依据':'核实',kind:'normal',arrow:'end',color:''});
  }
  return {board:{items,edges},created,changed};
}
