import {expect,it} from 'vitest';
import {groupDocuments,summarizeDocument} from '../src/core/order-summary';
import {reviewItems,nextReview,sourceId} from '../src/core/order-review';

function doc(model:string,quantity:number,id:number,version='1'){
 return {...summarizeDocument('订单号：RQ-791\n客户：秋桐\n型号：'+model+'\n数量：'+quantity),id,version,name:'订单.txt'};
}
const docs=[doc('Q9',3,1),doc('Q9',6,2),doc('T3',1,3),doc('T3',4,4)];
const items=(ds=docs)=>reviewItems('G1',ds,groupDocuments(ds)[0].differences,[],'');
it('distinguishes models with the same label and keeps marks on reorder only for unchanged evidence',()=>{
 const [q,t]=items();
 expect(q.label).toBe('数量 · Q9');
 expect(q.stamp).not.toBe(t.stamp);
 expect(items([...docs].reverse()).map(i=>i.stamp)).toEqual([t.stamp,q.stamp]);
 const updated=items([doc('Q9',3,1,'2'),...docs.slice(1)]);
 expect(updated[0].stamp).not.toBe(q.stamp);
 expect(updated[1].stamp).toBe(t.stamp);
 expect(items([doc('Q9',4,1),...docs.slice(1)])[0].stamp).not.toBe(q.stamp);
});
it('combines warnings per source without losing ledger changes or mixing same-name documents',()=>{
 const a={...docs[0],partial:true,multi:true},b={...docs[1],partial:true};
 const first=reviewItems('G1',[a,b],[],[['数量 8 → 3'],[]],'');
 expect(first).toHaveLength(2);
 expect(first[0]).toMatchObject({kind:'source',source:sourceId(a),reasons:['部分图片待核对','包含多单','台账差异']});
 expect(first[1]).toMatchObject({source:sourceId(b)});
 const second=reviewItems('G1',[a,b],[],[['数量 9 → 3'],[]],'');
 expect(second[0].stamp).not.toBe(first[0].stamp);
 expect(second[1].stamp).toBe(first[1].stamp);
 expect(reviewItems('G1',[docs[0]],[],[],'')).toHaveLength(0);
});
it('cycles only through visible, unseen tasks and never counts the current task twice',()=>{
 const [q,t]=items();
 const [s]=reviewItems('G2',[{...docs[0],partial:true}],[],[],'');
 const all=[q,t,s],viewed=new Set([t.stamp]);
 expect(nextReview(all,viewed,undefined,'G2')).toBe(s);
 expect(nextReview(all,viewed,q,'G1')).toBe(s);
 expect(nextReview(all,viewed,s,'G2')).toBe(q);
 expect(nextReview([q,t],viewed,q,'G1')).toBeUndefined();
 expect(nextReview([],viewed,undefined,'G1')).toBeUndefined();
 expect([...viewed]).toEqual([t.stamp]);
});
