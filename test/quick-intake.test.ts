import {expect,it} from 'vitest';
import {parseOrder} from '../scripts/merge090/intake';
import {summarizeDocument} from '../src/core/order-summary';
import {planBatch} from '../src/core/order-batch';
const sample='订单号：RZ-700\n客户：青云材料\n型号：QF-98\n数量：31 件\n单价：12.75';
const read=(text:string)=>parseOrder(text,'三河');
it('keeps conversational shortcuts and multi-line tabs while checking the total',()=>{
 const chat=read('赵工订了8台KC-511，每台480元，运费36，定金500');
 expect(chat.issues).toEqual([]);
 expect(chat.input.lines[0]).toMatchObject({quantity:'8',model:'KC-511',price:'480',unit:'台'});
 expect(chat.summary).toContain('3,876.00');
 expect(chat.summary).toContain('尾款 3,376.00');
 const rows='客户：路遥，合计230\n型号\t数量\t单价\t单位\nQLT\t2\t40\t件\nK34\t5\t30\t件';
 expect(read(rows).issues).toEqual([]);
 expect(read(rows.replace('230','255')).issues).toContain('总价或尾款不符');
});
it('reuses explicit bilingual document terms ahead of suggestions and keeps cents, freight and due date aligned',()=>{
 const raw='Order No.: LF-339\nCustomer: Orion Tools\nModel: B3-7\nQty: 12 pcs\nUnit price: EUR 1,000.29\nFreight: 20.90\nDeposit: 55\nOrder date: 2027/03/01\nShip by: 2027.4.1\n回款到期日：2027-04-02\nTotal: 12024.38';
 const direct=parseOrder(raw,'九江贸易',{party:'爱华',quantity:'5',currency:'JPY',price:'44',number:'R-123',products:'PK-002'});
 expect(direct.issues).toEqual([]);
 const batch=planBatch([{key:'x',sources:[{name:'name',raw,hash:'a'.repeat(64),partial:false,table:false,ocr:false,multi:false}],linked:false}],
  {company:'九江贸易',currency:'',date:'',unit:''},[])[0];
 expect(batch.issues).toEqual([]);
 expect(direct.input).toEqual({...batch.candidate,sourceText:raw});
 expect(direct.summary).toContain('12,024.38');
 expect(direct.input.due).toBe('2027-04-02');
});
it('does not turn an interval, percentage, misshapen price or unlabelled currency symbol into a sale',()=>{
 for(const q of ['2.5','2,5','5-7','15 至 18','10—14','7/12','1.000','1.2-3']){
  expect(read(sample.replace('31 件',q+' 件')).issues.length,q).toBeGreaterThan(0);
  expect(read('周总要了'+q+'件P9，每件92元').issues.length,q).toBeGreaterThan(0);
 }
 for(const price of ['60至70','20-40','12%','1,98','12.3400','USD 15 EUR','-75','$15','¥48']){
  const p=read(sample.replace('12.75',price));
  expect(p.issues.length,price).toBeGreaterThan(0);
  expect(p.summary,price).toBe('');
 }
 for(const text of ['单价：2~5','价格：12/13','单价：13.876','数量：2.5','数量：5-7','单价：30%'])
  expect(summarizeDocument(text).values,text).toEqual([]);
 expect(summarizeDocument('客户订单号：PO-69').number).toBe('');
});
it('separates non-orders, avoids silent truncation and preserves the company and PO number',()=>{
 for(const header of ['采购订单','发票','报价单','银行回单','发货单','退货退款','已取消','转账凭证','询价单','送货单','洽谈记录\n折扣：50%','到账金额：26'])
  expect(read(header+'\n'+sample).issues.length,header).toBeGreaterThan(0);
 for(const extra of ['客户：西林','数量：42','单价：15','订单号：E-85','尾款：41','合计：1,010','定金：600','下单日期：2027-02-29'])
  expect(read(sample+'\n'+extra).issues.length,extra).toBeGreaterThan(0);
 const good=read('客户订单号：CL-8003\n'+sample+'\n我方公司：运河实业\n成交时间：2027年8月1日 09:01');
 expect(good.issues).toEqual([]);
 expect(good.input).toMatchObject({number:'RZ-700',party:'青云材料',company:'运河实业',sale:{customerPO:'CL-8003',closedAt:'2027-08-01T09:01'}});
});
