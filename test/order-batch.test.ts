import {it,expect} from 'vitest';
import {planBatch,batchSignature,type BatchGroup,type BatchSource} from '../src/core/order-batch';
import {batchOrders} from '../scripts/merge090/commit-batch';
import {Store} from '../src/core/store';
import {WASM} from './helpers';
const defaults={company:'捷路',unit:'箱',currency:'CNY',date:'2027-06-29'};
const raw=(number='WZ-81',price='10.70')=>'订单编号：'+number+'\n客户：天成商店\n型号：W99\n数量：10\n单价：'+price;
const source=(text:string,params:Partial<BatchSource>={}):BatchSource=>({name:'文档',hash:'a'.repeat(64),raw:text,table:false,ocr:false,partial:false,multi:false,...params});
const group=(...sources:BatchSource[]):BatchGroup=>({key:'batch-A',linked:false,sources});
const preview=(...inputs:BatchSource[])=>planBatch([group(...inputs)],defaults,[])[0];
it('uses the labelled terms, fills only omitted fields, retains sources and checks totals in cents',()=>{
 const row=preview(source(raw()+'\n我方公司：仁义\n下单日期：2027/2/5\n单位：个\n币种：EUR\n运费：10\n预付款：25\n合计：117.00\n尾款：92'));
 expect(row.issues).toEqual([]);
 expect(row.total).toBe(11700);
 expect(row.candidate).toMatchObject({company:'仁义',date:'2027-02-05',currency:'EUR',sale:{deposit:'25.00',freight:'10.00'}});
 expect(row.candidate?.sourceText).toContain('第 5 行　单价：10.70');
 expect(row.candidate?.lines[0].unit).toBe('个');
 expect(preview(source(raw(),{ocr:true})).confirmIndividually).toBe(true);
 const eng=preview(source('Order No.: KY-778\nCustomer: Global Retail\nSKU: R12\nQty: 10 pcs\nUnit price: USD 5.29\nShip by: 2027-12-18'));
 expect(eng.candidate?.currency).toBe('USD');
 expect(eng.total).toBe(5290);
});
it('refuses fractional values, ambiguous currencies, duplicates, non-orders and mismatched totals',()=>{
 for(const data of [raw().replace('数量：10','数量：2.7'),raw('WZ-82','17,5'),raw('WZ-83','15%'),raw()+'\n定金：180',
  raw()+'\n尾款：10',raw('WZ-84','USD 15')+'\n币种：CNY',raw()+'\n下单日期：2027-02-30',raw()+'\n运费：到付',
  '发票\n'+raw(),raw()+'\n客户：他人','报价单\n'+raw(),raw()+'\n单价：200',raw()+'\n订单号：UT-98']){
  expect(preview(source(data)).candidate,data).toBeUndefined();
 }
 const known=[{number:'wz-81',party:'他人',company:'异地',kind:'销售'}];
 expect(planBatch([group(source(raw()))],defaults,known)[0].existing).toBe(true);
 expect(preview(source(raw(),{partial:true})).candidate).toBeUndefined();
 expect(preview(source(raw()),source(raw('WZ-81','79'))).candidate).toBeUndefined();
 expect(preview(source(raw()),source(raw())).total).toBe(10700);
 expect(preview(source(raw()),source(raw())).confirmIndividually).toBe(true);
});
it('multiline orders keep different models but never sum ambiguous or repeated spreadsheet rows',()=>{
 const a=source(raw(),{table:true});
 const b={...a,raw:raw().replace('W99','Y08')};
 expect(preview(a,b).total).toBe(21400);
 expect(preview(a,b).confirmIndividually).toBe(true);
 expect(preview(a,a).candidate).toBeUndefined();
 expect(preview(a,{...b,hash:'f'.repeat(64)}).candidate).toBeUndefined();
});
it('rolls back the first insert if a later order fails and rejects changes between preview and confirmation',async()=>{
 const store=await Store.open(null,WASM);
 const groups=[group(source(raw())),{...group(source(raw('WZ-82'))),key:'batch-B'}];
 const signature=batchSignature(planBatch(groups,defaults,[]));
 const payload={groups,defaults,selected:groups.map(g=>g.key),signature};
 const api={store,hooks:{},tradeList:()=>[]};
 expect(()=>batchOrders(api,'commit',payload,(_,input)=>{
  if(input.number==='WZ-82')throw Error('第二笔失败');
  store.setKv('atomic-test',input.number);return input.number;
 })).toThrow('第二笔失败');
 expect(store.getKv('atomic-test')).toBeFalsy();
 expect(()=>batchOrders(api,'commit',{...payload,defaults:{...defaults,currency:'SGD'}},()=>'')).toThrow(/变化/);
 expect(()=>batchOrders(api,'commit',{...payload,selected:['batch-B','batch-B']},()=>'')).toThrow();
 expect(batchOrders(api,'inspect',undefined,()=>'')).toBeNull();
 store.close();
});
it('keeps buyer headers, customer reference numbers and order ids separate in a new English document',()=>{
 const body='Customer Confirmation\nBuyer PO: PO-812\nOrder No.: SV-541\nCustomer Name: Juniper Studio\nModel: C-119\nQty: 2\nUnit Price: EUR 31.50';
 const row=preview(source(body));
 expect(row.candidate?.party).toBe('Juniper Studio');
 expect(row.candidate?.number).toBe('SV-541');
 expect(row.candidate?.sale.customerPO).toBe('PO-812');
 expect(preview(source(body.replace('Customer Name: Juniper Studio\n',''))).candidate).toBeUndefined();
 expect(preview(source(body+'\n买方：枫叶工作室')).candidate).toBeUndefined();
});
