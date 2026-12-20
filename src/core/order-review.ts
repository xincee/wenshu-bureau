import type {FieldDifference} from './order-differences';
import {reviewLabels, type summarizeDocument} from './order-summary';

type Document = Omit<ReturnType<typeof summarizeDocument>, 'text'> & {
  id?:number; version?:string; name:string; digest?:string; uploadId?:string;
  partial?:boolean; multi?:boolean;reconciliation?:import('./posting-check').PostingResult;
};

export type ReviewItem = {
  group:string;
  // Stable across sorting, but different if the evidence or ledger comparison changes.
  stamp:string;
  label:string;
} & ({kind:'field'; field:FieldDifference} | {kind:'source'; source:string; reasons:string[]});

export function sourceId(d:Pick<Document,'id'|'digest'|'name'|'uploadId'>) {
  return JSON.stringify([d.id,d.digest,d.name,d.uploadId]);
}

export function reviewItems(group:string,docs:Document[],fields:FieldDifference[],changes:string[][],ownership:string) {
  const items:ReviewItem[]=[];
  for (const field of fields) {
    const {label,model,warning}=field;
    const evidence=field.values.map(({index,value,currency})=>{
      const doc=docs[index];
      return JSON.stringify([sourceId(doc),doc.version,value,currency]);
    }).sort();
    const stamp=JSON.stringify([group,'field',label,model,warning,evidence]);
    items.push({group,stamp,kind:'field',field,label:model?label+' · '+model:label});
  }
  docs.forEach((doc,index)=>{
    const reasons=reviewLabels([doc],[]);
    if(doc.partial)reasons.push('部分图片待核对');
    if(doc.multi)reasons.push('包含多单');
    if(changes[index]?.length)reasons.push('台账差异');
    if(ownership)reasons.push('台账归属待核对');
    if(!reasons.length)return;
    const source=sourceId(doc);
    const stamp=JSON.stringify([group,'source',source,doc.version,doc.values,reasons,changes[index],ownership,doc.reconciliation]);
    items.push({group,stamp,kind:'source',source,label:reasons[0],reasons});
  });
  return items;
}

// Only use the currently visible queue. Skipping never modifies the viewed set.
export function nextReview(items:ReviewItem[], viewed:ReadonlySet<string>, current:ReviewItem|undefined, group:string) {
  const at=current?items.findIndex(item=>item.stamp===current.stamp):-1;
  const first=at<0?Math.max(0,items.findIndex(item=>item.group===group)):at+1;
  for(let i=0;i<items.length;i++) {
    const item=items[(first+i)%items.length];
    if(item.stamp!==current?.stamp&&!viewed.has(item.stamp))return item;
  }
}
