import {expect,it} from 'vitest';
import {checkPosting,postingIndex,type PostingOrder} from '../src/core/posting-check';
import {orderEvidence,summarizeDocument} from '../src/core/order-summary';
import {reviewItems} from '../src/core/order-review';

const payable={id:'bank',reference:'HK-062/3',cents:123456,date:'2025-10-07'};
const parcel={id:'waybill',tracking:'FW.882-1',date:'2025-10-09',items:[{line:'s1',quantity:2}]};
const sale:PostingOrder={
 id:'order1',kind:'销售',company:'空山',party:'Linden Hill',currency:'EUR',number:'LY220',
 transfers:[payable,{...payable,reference:'HK-062/2',id:'bank-2'}],
 shipments:[parcel,{...parcel,tracking:'FW.882-2',id:'waybill-2',items:[{line:'s1',quantity:6}]}],
 lines:[{id:'s1',unit:'箱',model:'YX-7'}],
};
const base='订单编号：LY220\n客户：Linden Hill\n我方公司：空山\n';
const bank=base+'银行流水号：HK-062/3\n到账金额：EUR 1,234.56\n到账日期：2025年10月7日';
const bill=base+'运单号：FW.882-1\n型号：YX-7\n发货数量：2 箱\n发货日期：2025-10-9';
function match(raw:string,orders=[sale],more:string[]=[]){
 const d=summarizeDocument(raw);
 return checkPosting(d,postingIndex(orders,[d,...more.map(summarizeDocument)]));
}

it('uses a single traced ledger entry, explicitly excludes equal amounts with other references',()=>{
 expect(match(bank)).toMatchObject({state:'match',record:'bank',source:'EUR 1,234.56',ledger:'EUR 1,234.56'});
 expect(match(bank.replace('1,234.56','1234.54'))).toMatchObject({state:'different',record:'bank',delta:'原件比登记少 EUR 0.02'});
 expect(match(bank.replace('HK-062/3','HK-062/4'))).toMatchObject({state:'pending',title:'未找到对应流水号'});
 expect(orderEvidence(bank,'流水号','HK-062/3')).toEqual([{line:4,quote:'银行流水号：HK-062/3'}]);
 expect(match(bank.replace('10月7日','10月17日'))).toMatchObject({title:'到账日期不一致'});
 expect(match('Order No.: LY220 | Customer Name: Linden Hill | Transaction ID: HK-062/3 | Amount Received: 1234.56 EUR')).toMatchObject({state:'match'});
});
it('treats duplicate originals, ambiguous orders and cross-order references as pending without leaking values',()=>{
 expect(match(bank,[sale],[bank])).toMatchObject({state:'pending',duplicate:2});
 for(const orders of [
  [sale,{...sale,id:'order2',company:'东州'}],
  [sale,{...sale,id:'order2',number:'LY221'}],
  [{...sale,transfers:[]},{...sale,id:'order2',number:'LY221'}],
  [{...sale,delivery:'已取消'}], [{...sale,party:'Other'}], [{...sale,company:'Other'}],
 ]){
  const r=match(bank,orders);
  expect(r?.state).toBe('pending');expect(r?.ledger).toBeUndefined();
 }
 expect(match(bank,[sale,{...sale,kind:'采购'}])?.state).toBe('match');
});
it('protects a receipt from misleading input, truncation and implied currency',()=>{
 for(const s of [
  bank.replace('EUR',''),bank.replace('EUR','$'),bank.replace('EUR','CNY'),bank+'\n币种：USD',
  bank.replace('10月7','2月30'),bank.replace('1,234.56','1,234.567'),bank.replace('1,234.56','-1234.56'),
  bank.replace('1,234.56','1234.56 - 1500'),bank+'\n到账金额：1234.56',bank+'\n流水号：HK-062/3',
  bank.replace('HK-062/3','HK-062/3#12'),bank.replace('银行流水号：HK-062/3',''),bank+'\n退款',
  bank+'\n物流单号：FW.882-1',bank+'\n订单号：LY221',bank+'\n客户：Other',bank+' '.repeat(21000),
  bank+'\n收支方向：支出',bank+'\n借贷标志：借',bank+'\n交易状态：处理中',bank+'\nTransaction Direction: Outgoing',
  bank+'\n付款金额：1234.56',bank+'\n到账状态：未到账',bank+'\n收支方向：收入\n收支方向：支出',
 ])expect(match(s)?.state,s.slice(0,160)).toBe('pending');
 const d=summarizeDocument(bank);
 for(const flag of [{multi:true},{partial:true},{name:'已作废的回单.xlsx'}])expect(checkPosting({...d,...flag},postingIndex([sale],[d]))?.state).toBe('pending');
 expect(match(bank+'\n收支方向：收入\n交易状态：已入账')?.state).toBe('match');
});
it('compares one parcel, never all shipments or the total ordered',()=>{
 expect(match(bill)).toMatchObject({state:'match',record:'waybill',source:'2箱',ledger:'2箱'});
 expect(match(bill.replace('2 箱','8 箱'))).toMatchObject({state:'different',delta:'原件比登记多 6箱'});
 expect(match(bill.replace('YX-7','YX-8'))).toMatchObject({state:'different',title:'本批型号不一致'});
 expect(match(bill.replace('发货数量：2 箱','数量：2\n单位：箱'))?.state).toBe('match');
 for(const s of ['2 件','2.5箱','2至4箱','2','2 箱\n单位：件','2 箱\n数量：2箱','2 箱\n型号：YX-8'])
  expect(match(bill.replace('2 箱',s))?.state).toBe('pending');
 expect(match(bill,[{...sale,shipments:[{...parcel,items:[...parcel.items,...parcel.items]}]}])?.state).toBe('pending');
 expect(match(bill,[{...sale,shipments:[{...parcel,voidReason:'退回'}]}])?.title).toBe('仅找到已作废记录');
});
it('reopens an already-viewed receipt after a void, accepts a valid re-entry',()=>{
 const voided={...payable,voidReason:'人工更正'};
 const d={...summarizeDocument(bank),name:'银行回执'};
 const review=(orders:PostingOrder[])=>{
  const reconciliation=checkPosting(d,postingIndex(orders,[d]));
  return reviewItems('id',[{...d,reconciliation}],[],[[]],'')[0];
 };
 const old=review([sale]);
 const next=review([{...sale,transfers:[voided]}]);
 expect(next.label).toBe('仅找到已作废记录');expect(old.stamp).not.toEqual(next.stamp);
 expect(match(bank,[{...sale,transfers:[voided,{...payable,id:'bank-3'}]}])).toMatchObject({state:'match',record:'bank-3'});
});
