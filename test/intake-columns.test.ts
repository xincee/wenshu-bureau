import {it,expect} from 'vitest';
import {chooseColumns,intakeHeader,documentIssue,rowIssue,tableHeading,type IntakeMap} from '../src/core/intake-columns';
import {planBatch,type BatchSource} from '../src/core/order-batch';

const native=(columns:string[]):IntakeMap=>{
 const index=columns.findIndex(s=>s==='单价');
 return index<0?{}:{price:index};
};
const match=(value:string)=>intakeHeader(value,native);
const text=(v:unknown)=>String(v??'');
const headers=['Customer','Order No.','单价','Unit Price','Model','Qty'];
const rows=[['Annual order file'],headers,['Buyer 1','A-100','32','85.5','APS','7'],['Buyer 2','A-200','32','86','APQ','8']];
const base={sheet:'Annual',sheetIndex:0,header:1,headers,rows,match,text,address:(i:number,n:number)=>String.fromCharCode(65+i)+n,
 mapped:{price:2},remembered:false,selections:[]};

it('does not silently pick a competing translated header and remembers the chosen column only for this sheet',()=>{
 const result=chooseColumns(base),problem=result.conflicts[0];
 expect(result.mapping.price).toBeUndefined();
 expect(result.mapping).toMatchObject({number:1,party:0,products:4,quantity:5});
 expect(problem.choices).toEqual([{index:2,address:'C2',label:'单价',examples:['32']},
  {index:3,address:'D2',label:'Unit Price',examples:['85.5','86']}]);
 const selections=[{id:problem.id,index:3}];
 expect(chooseColumns({...base,selections}).mapping.price).toBe(3);
 expect(chooseColumns({...base,sheetIndex:2,selections}).mapping.price).toBeUndefined();
 expect(()=>chooseColumns({...base,selections:[{id:problem.id,index:4}]})).toThrow();
 expect(chooseColumns({...base,remembered:true,mapped:{price:3}}).mapping.price).toBe(3);
 expect(chooseColumns(base)).toEqual(result);
});
it('finds supported English headers even below a heading, ignores other sheets and keeps current references',()=>{
 expect(tableHeading(rows,0,text,match)).toBe(1);
 expect(tableHeading([['Quarterly costs'],['Unit Price','QTY']],4,text,match)).toBe(4);
 for(const [label,field] of [['Order #','number'],['Customer PO','customerPO'],['结算币种','currency'],['Closed At','closedAt'],
  ['尾款','tail'],['Sales Rep','owner'],['Total','amount'],['Invoice No',''],['Subtotal',''],['单价','price'],['Ｕｎｉｔ　Ｐｒｉｃｅ','price']])
  expect(match(label)).toBe(field);
});
it('retains quotation, refund and fee warnings that would have disappeared during table normalization',()=>{
 for(const title of ['客户报价单.xls','Quotation','credit-note','Q3_Invoice','五月采购订单','财务对账单','packing list'])expect(documentIssue(title)).toContain('非明确销售订单');
 expect(documentIssue('销售明细 2027.08')).toBe('');
 expect(rowIssue(['客户','优惠金额'],['买家',''],text)).toBe('');
 expect(rowIssue(['客户','折扣金额'],['买家','27'],text)).toContain('费用');
 expect(rowIssue(['单据类型','单价'],['报价单','32'],text)).toContain('非明确销售订单');
 expect(rowIssue(['交期','VAT'],['明天','19%'],text)).toContain('费用');
 const source:BatchSource={name:'主题.xls',hash:'d'.repeat(64),table:true,partial:false,ocr:false,multi:false,
  raw:'订单号：PQ-429\n客户：芦湾商行\n型号：H2\n单价：1.3\n数量：30'};
 const plan=(change:Partial<BatchSource>)=>planBatch([{key:'a',linked:false,sources:[{...source,...change}]}],
  {date:'2028-05-04',company:'青冈',currency:'EUR',unit:'套'},[])[0];
 expect(plan({}).total).toBe(3900);
 for(const patch of [{sheet:'询价单'},{name:'订单报价.pdf'},{intakeIssue:'含折扣'}])expect(plan(patch).candidate).toBeUndefined();
});
