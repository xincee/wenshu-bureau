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
