export type ReviewSignal='late'|'selected'|'other'|'unknown'|'same'|'decided'|'open';
const reasons:Record<ReviewSignal,string>={
  late:'计划超过最晚日期',selected:'上次选用的文件已改期',other:'对照文件已改期',
  unknown:'复核依据不足',same:'文件更新，日期未变',open:'尚未选定版本',decided:'已选暂用版本'
};
const order:ReviewSignal[]=['late','selected','other','unknown','open','same','decided'];

export function reviewSignal({stale,record,dates}:{
  stale:boolean;record:{file:number}|null;dates:Record<number,'changed'|'same'|'unknown'>;
}):ReviewSignal {
  if (!record) return 'open';
  if (!stale) return 'decided';
  if (dates[record.file]==='changed') return 'selected';
  const values=Object.values(dates);
  if (values.includes('changed')) return 'other';
  return !values.length || values.includes('unknown')?'unknown':'same';
}

export function reviewPriority(late:boolean,decision:ReviewSignal) {
  const primary=late?'late':decision;
  const reason=late && ['selected','other','unknown'].includes(decision)?
    reasons.late+' · '+reasons[decision]:reasons[primary];
  return {reason,rank:order.indexOf(primary)*order.length+order.indexOf(decision)};
}

export type LimitSignal='over'|'within'|'unknown';
export function budgetPriority(signals:LimitSignal[]) {
  if (signals.includes('over')) return {rank:reviewPriority(true,'decided').rank,reason:'预算超过上限'};
  if (signals.includes('unknown')) return {rank:reviewPriority(false,'unknown').rank,reason:'预算上限需核对'};
  return {rank:reviewPriority(false,'open').rank,reason:'预算金额不一致'};
}

export type ReviewFocus='balanced'|'budget'|'schedule';
type Ranked={rank:number;kind:Exclude<ReviewFocus,'balanced'>};
export function compareReview(a:Ranked,b:Ranked,focus:ReviewFocus) {
  // Preserve risk tiers. A preference can break ties within one tier only.
  const tier=Math.floor(a.rank/order.length)-Math.floor(b.rank/order.length);
  return tier || Number(b.kind===focus)-Number(a.kind===focus) || a.rank-b.rank;
}
