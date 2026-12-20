import {it,expect} from 'vitest';
import {summarizeDocument as read,groupDocuments,orderEvidence} from '../src/core/order-summary';
it('keeps OCR guesses separate from original and checks totals in cents',()=>{
 const d=read('订单号：XS-7654\n客户：华星科技\nA=: RX-20\n效量：12\n单价：150\n运费：20\n合计：1820 |');
 expect(d.guesses).toEqual({products:'RX-20',quantity:'12'});
 expect(d.check).toBe('金额相符');
 expect(read(d.text.replace('1820','1821')).check).toContain('不符');
});
it('groups only by number and flags conflicting parties, amounts and currencies',()=>{
 const docs=['订单号:AB12\n客户:甲\n合计:100 USD','订单号:ab12\n客户:乙\n合计:900 CNY','发货单','银行回单'].map(read);
 const groups=groupDocuments(docs);
 expect(groups).toHaveLength(3);expect(groups[0].conflicts).toEqual(['客户','合计','币种']);
});
it('distinguishes quoted deposit from actual receipt evidence',()=>{
 expect(read('报价单\n定金:200').type).toBe('报价');
 expect(read('到账金额:200').type).toBe('回款凭证');
 expect(read('物流单号:SF111').type).toBe('发货资料');
});
it('locates by label and refuses partial, stale, and ambiguous values',()=>{
 const t='Unit price: 78.25\nFreight: 78.25\nTotal: 978.25';
 expect(orderEvidence(t,'单价','78.25')).toEqual([{line:1,quote:'Unit price: 78.25'}]);
 expect(orderEvidence(t,'合计','78.25')).toEqual([]);
 expect(orderEvidence(t+'\nTotal: 978.25','合计','978.25')).toHaveLength(2);
});
import {reviewLabels} from '../src/core/order-summary';
import {randomInt} from 'node:crypto';
it('checks unseen amounts and permutations without relying on example order numbers',()=>{
 const seed=randomInt(1000000);
 console.log('case seed',seed);
 for(let i=0;i<60;i++){
  const k=seed+7919*i,n=k%91+2,price=11+k%1200,fee=k%23,id='PO-'+k;
  const fields=['订单号：'+id,'客户：单位'+i,'数量：'+n,'单价：'+price,'运费：'+fee,'合计：'+(price*n+fee+(i%2))];
  const content=fields.slice(k%6).concat(fields.slice(0,k%6)).join('\n');
  const d=read(content);
  expect(d.number).toBe(id);
  expect(d.check).toBe(i%2?'合计与明细不符':'金额相符');
  expect(reviewLabels([d],[])).toHaveLength(i%2);
  expect(orderEvidence(content,'数量',String(n))).toHaveLength(1);
 }
});
it('keeps a model near an OCR border tentative and rejects a second value',()=>{
 const s='订单号:ZP-990\nX: KF-801 |';
 expect(read(s).guesses.products).toBe('KF-801');
 expect(read(s+' KG-100').guesses.products).toBeUndefined();
});
it('normalizes face amounts and dates without confusing payments and split shipments',()=>{
 const docs=['合计：1,200.00\n交期：2027/2/8\n数量：20','合计：1200\n交期：2027年02月08日\n数量：020','发货单\n数量：2\n合计：120','银行回单\n到账金额：100\n合计：100'].map(t=>read('订单号：M-673\n'+t));
 expect(groupDocuments(docs)[0].differences).toEqual([]);
});
it('keeps values tied to the right model and file index',()=>{
 const ds=['K2\n单价：12\n数量：5','V1\n单价：22\n数量：3','K2\n单价：14\n数量：4'].map(t=>read('订单号：AB012\n型号：'+t));
 const g=groupDocuments(ds)[0];
 expect(g.conflicts).toEqual(['数量','单价']);
 expect(g.differences[1]).toMatchObject({model:'K2',values:[{index:0,value:'12'},{index:2,value:'14'}]});
});
it('warns about mismatched currencies and unrelated customers',()=>{
 const docs=['100 美元','720 人民币'].map(t=>read('订单号：CN557\n合计：'+t));
 expect(groupDocuments(docs)[0].differences[0].warning).toContain('币种');
 const mixed=docs.map((d,i)=>read(d.text+'\n客户：商户'+i));
 expect(groupDocuments(mixed)[0].differences.find(d=>d.label==='合计')?.warning).toContain('客户');
});
it('extracts the actual buyer and order labels even when headings or customer references come first',()=>{
 const examples=[
  '客户确认\n客户采购单号：555-23\n订单号：SO-321\n客户：西林设计',
  '客户信息表\n订单编号 SO-321\n客户名称：西林设计\n买方：西林设计',
  '买方需求\n客 户 名 称 : 西林设计\n合同号：SO-321',
  'Customer confirmation\nBuyer PO: CO-90\nOrder Notification\nOrder No. SO-321 | Customer Name: 西林设计',
  'Customer PO: 387-B\nOrder ID: SO-321\nBuyer\t西林设计',
  '客户采购订单号：NO-221\nCustomer order no: TT-32\nOrder ID: SO-321\n客户：西林设计',
  '订单号：SO-321 客户：西林设计 型号：AB-306',
 ];
 for(const raw of examples)expect(read(raw),raw).toMatchObject({number:'SO-321',party:'西林设计',multi:false});
 for(const header of ['客户确认','客户备注','买方要求','客户采购单号：PO-283','Customer confirmation','Customer PO: A-12','Buyer PO: B-33']){
  expect(read(header).party,header).toBe('');
 }
 const raw='客户确认\n订单号：AB-694\n客户：西林设计';
 expect(orderEvidence(raw,'客户','西林设计')).toEqual([{line:3,quote:'客户：西林设计'}]);
 expect(read(raw+'\nBuyer: 森沐').multi).toBe(true);
 expect(read(raw+'\n合同号：AB-693').multi).toBe(true);
 expect(read(raw+'\n订单编号：ab-694').multi).toBe(false);
 expect(read('订单号：SO-904\n客户 华星科技').party).toBe('华星科技');
});
