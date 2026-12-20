import {it,expect} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {Store} from '../src/core/store';
import {tmpDir,WASM} from './helpers';
import {cents,emptySale,type OrderInput} from '../src/core/trade-types';
import {saveOrder,readOrder,tradeList,postTransfer,voidTransfer,createRequest,returnRequest,inspectTradeFile} from '../src/core/trade';
import {signPayment} from '../src/core/form-archive';
import {archiveInvoice,correctInvoice,detectInvoice,invoiceList} from '../src/core/invoices';
import {extractSaleText} from '../src/core/trade-ai';
const base:OrderInput={kind:'销售',company:'A公司',party:'B公司',number:'',date:'2026-12-10',due:'',owner:'张',products:'型号X',delivery:'生产中',currency:'USD',amount:'',note:'',sale:{...emptySale,platform:'003298012345678901234567',quantity:'4',price:'192',freight:'30',deposit:'100'}};
it('numbers per month and company and keeps instalments separate from agreed deposits',async()=>{
  const db=await Store.open(null,WASM);
  try{
    const id=saveOrder(db,base),second=saveOrder(db,base),newMonth=saveOrder(db,{...base,date:'2027-01-01'});
    expect(readOrder(db,id).number).toBe('HZ-2612-01Z');
    expect(readOrder(db,second).number).toBe('HZ-2612-02Z');
    expect(readOrder(db,newMonth).number).toBe('HZ-2701-01Z');
    const input={token:'tx',date:base.date,amount:'100.25',reference:'流水1',fileId:'',note:''};
    postTransfer(db,id,input);postTransfer(db,id,input);
    const v=tradeList(db).find(v=>v.id===id)!;
    expect([v.total,v.paid,v.balance,v.sale?.platform]).toEqual([79800,10025,69775,base.sale!.platform]);
    expect(()=>postTransfer(db,id,{...input,token:'2',reference:'流水2',amount:'700'})).toThrow();
    voidTransfer(db,id,'tx','错单');expect(tradeList(db).find(x=>x.id===id)?.paid).toBe(0);
    expect(()=>cents('1.001')).toThrow();
  }finally{db.close();}
});
it('reserves supplier balance and requires the company signature before actual payment',async()=>{
  const db=await Store.open(null,WASM),root=tmpDir(),company={name:'A公司',logo:'',roles:['会计' as const]};
  try{
    const id=saveOrder(db,{...base,kind:'采购',sale:undefined,number:'PO-1',amount:'50000'});
    const key=await createRequest(db,root,id,{amount:'20000',reason:'首款',token:'one'},company);
    const tx={token:'p',amount:'20000',reference:'回单1',requestId:'one',date:base.date,note:'',fileId:''};
    expect(()=>postTransfer(db,id,tx)).toThrow();
    await signPayment(db,root,key,'会计','测试','data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==');
    postTransfer(db,id,tx);
    await createRequest(db,root,id,{amount:'10000',reason:'第二期',token:'two'},company);
    await expect(createRequest(db,root,id,{amount:'25000',reason:'第三期',token:'three'},company)).rejects.toThrow();
    expect(tradeList(db)[0].available).toBe(2000000);
    returnRequest(db,id,'two','付款事由待补');expect(tradeList(db)[0].available).toBe(3000000);
  }finally{db.close();}
});
it('archives an invoice, deduplicates its bytes, safely refiles an incomplete copy and keeps alternate originals',async()=>{
  const db=await Store.open(null,WASM),root=tmpDir();
  try{
    const source=path.join(root,'发票.txt');fs.writeFileSync(source,'source');
    const meta={company:'甲公司',direction:'收票' as const};
    const p=await archiveInvoice(db,root,source,'发票.txt','',meta);
    expect(p.file).toContain('待核对');expect(p.ready).toBe(false);
    const fields=detectInvoice('开票日期：2026年12月8日\n发票号码：00012345678\n销售方名称：乙公司\n价税合计（小写）：￥1,050.20',meta);
    expect(fields).toMatchObject({party:'乙公司',number:'00012345678',date:'2026-12-08',amount:'1050.20'});
    const r=correctInvoice(db,p.id,fields,p.revision);
    expect(r.file).toContain(path.join('甲公司','收票','2026年','12月','乙公司','00012345678'));expect(fs.existsSync(p.file)).toBe(false);
    expect((await archiveInvoice(db,root,source,'发票.txt','',meta,'order')).id).toBe(p.id);
    fs.writeFileSync(source,'second original');await archiveInvoice(db,root,source,'发票.txt','',{...meta,party:'乙公司'});
    expect(invoiceList(db)).toHaveLength(2);
    expect(fs.readFileSync(r.file,'utf8')).toBe('source');expect(fs.readFileSync(source,'utf8')).toBe('second original');
    expect(detectInvoice('<SellerName>乙公司</SellerName><InvoiceNumber>0000311</InvoiceNumber><IssueDate>2026-12-01</IssueDate>',meta).number).toBe('0000311');
  }finally{db.close();}
});
it('accepts grounded AI suggestions without inventing identifiers, or promoting receipts to deposits',async()=>{
  const source='客户乙公司，已收到 200 美元，阿里编码 0012345678901234567890';
  const r=await extractSaleText(source,async()=>JSON.stringify({party:{value:'乙公司',quote:'客户乙公司'},received:{value:'200',quote:'已收到 200 美元'},platform:{value:'1234567890000000000000',quote:'阿里编码 0012345678901234567890'},owner:{value:'李',quote:'假的原文'}}));
  expect(r.fields).toEqual({party:'乙公司',received:'200'});
  expect(inspectTradeFile('入库单.txt','产品型号：R01\n数量：80').quantity).toBe('80');
});

import ExcelJS from 'exceljs';
import {customerLog} from '../src/core/trade';
import {exportTrade} from '../src/core/trade-export';
import {followState,type FollowUp} from '../src/core/trade-types';
it('业务员自编订单号、型号、成交与发货时间同步至销售台账，导出保持约定与实收独立',async()=>{
  const db=await Store.open(null,WASM);
  const sale={...base.sale!,model:'RX-88',customerPO:'PO-09',closedAt:'2026-12-10T08:59',shippedAt:'2026-12-11T17:03',tracking:'0000123'};
  const input={...base,number:'MY-01',sale};
  saveOrder(db,input);
  expect(()=>saveOrder(db,{...input,number:'my-01'})).toThrow('相同单号');
  expect(()=>saveOrder(db,{...input,sale:{...sale,closedAt:'2026-02-30T01:00'}})).toThrow('日期');
  expect(()=>saveOrder(db,{...input,sale:{...sale,shippedAt:'2026-12-10T08:58'}})).toThrow('早于');
  const book=new ExcelJS.Workbook();
  const bytes=await exportTrade(tradeList(db),'销售');
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  const sheet=book.worksheets[0];
  const values=sheet.getRow(1).values as string[];
  const cell=(name:string)=>sheet.getCell(2,values.indexOf(name)).value;
  expect(cell('产品型号')).toBe('RX-88');
  expect(cell('成交时间')).toBe(sale.closedAt);
  expect(cell('实际发货时间')).toBe(sale.shippedAt);
  expect(cell('物流单号')).toBe('0000123');
  expect(cell('约定尾款')).toMatchObject({result:698});
  expect(cell('未收款')).toMatchObject({result:798});
});
it('跟进在成交前可独立登记，关联后校验客户、行动及重复保存',async()=>{
  const db=await Store.open(null,WASM);
  const id=saveOrder(db,base);
  const input:FollowUp={id:crypto.randomUUID(),customer:base.party,contact:'甲',owner:'业务员',phone:'',orderId:'',
    method:'电话',stage:'已报价',date:'2026-01-01',content:'已发报价',next:'2026-01-02',action:'确认规格'};
  expect(customerLog(db,input)).toEqual([input]);
  expect(()=>customerLog(db,input)).toThrow('重复');
  expect(followState(input,'2026-01-03')).toBe('已逾期');
  const linked={...input,id:crypto.randomUUID(),orderId:id};
  expect(()=>customerLog(db,{...linked,customer:'不同客户'})).toThrow('不一致');
  expect(()=>customerLog(db,{...linked,action:''})).toThrow('行动');
  expect(customerLog(db,linked)).toHaveLength(2);
});

import {saleAmounts} from '../src/core/trade-types';
import {saleContractDraft} from '../src/core/sale-contract';
it('一单多型号按行计价，混合单位不相加，合同和 Excel 保持首尾款一致',async()=>{
  const db=await Store.open(null,WASM);
  const line={model:'B-02',spec:'黑色',unit:'箱',quantity:'2',price:'5.05'};
  const sale={...base.sale!,model:'A-01',unit:'件',additional:[line]};
  const id=saveOrder(db,{...base,sale});
  const order=readOrder(db,id);
  expect(saleAmounts(order.sale!)).toMatchObject({goods:77810,total:80810,deposit:10000,tail:70810,mixedUnits:true});
  expect(()=>saleAmounts({...sale,additional:[{...line,quantity:'0'}]})).toThrow();
  expect(()=>saleAmounts({...sale,additional:[{...line,model:' '}]})).toThrow();
  const fields=saleContractDraft(order).fields;
  expect(fields['标的']).toContain('B-02 黑色 × 2箱');
  expect(fields['付款方式']).toContain('708.10');
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(Uint8Array.from(await exportTrade(tradeList(db),'销售')).buffer);
  const summary=book.getWorksheet('销售台账')!;
  expect(summary.getCell('K2').value).toBe(778.1);
  expect(summary.getCell('O2').value).toMatchObject({result:708.1});
  expect(book.getWorksheet('产品明细')!.getCell('J3').value).toMatchObject({result:10.1});
  expect(book.getWorksheet('币种汇总')!.getCell('B2').value).toBe('分单位查看产品明细');
});
