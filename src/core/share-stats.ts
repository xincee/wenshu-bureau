import {sumYuan} from './budget-ledger';
import type {SharePart} from './project-share';

export function shareStats(parts:SharePart[]){
  const lines=parts.filter(p=>p.budget);
  if(!lines.length) return;
  const keys=new Set(lines.map(p=>p.budget?.key));
  const projects=new Set(lines.map(p=>p.budget?.project));
  if(lines.some(p=>!p.budget?.yuan)||keys.size!==lines.length||projects.size!==1)
    return {warning:'预算统计已隐藏。所选明细有重复、项目不同或金额无法可靠拆分。'};
  const total=sumYuan(lines.map(p=>p.budget!.yuan!));
  const pending=lines.filter(p=>p.pending).length;
  const heading='已选预算 '+lines.length+' 项小计 '+total+' 元'+(pending?'（含 '+pending+' 项待复查）':'');
  const bars=lines.map(p=>{
    const yuan=p.budget!.yuan!;
    const ratio=Number(yuan)/Number(total);
    return p.label+' · '+yuan+' 元'+(total==='0'?'':' · '+Number((100*ratio).toFixed(2))+'% '+ '▰'.repeat(Math.round(20*ratio)));
  });
  return {heading,bars};
}
