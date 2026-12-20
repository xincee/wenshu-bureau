import {describe,it,expect} from 'vitest';
import {shipmentCheck,dispatchInfo,deadlineText,fulfillmentAlert,fulfillmentReader,type LedgerSale} from '../src/core/shipping-simulation';
import {caseEvidence,recordChoice,startCase,type OrderFacts} from '../src/core/order-decision';
import {groupDocuments,summarizeDocument} from '../src/core/order-summary';

const party='麦田商业';
const number='RS-162';
const line={model:'R-9',quantity:'32',price:'10.21',unit:'套',shipped:14};
const order:LedgerSale={kind:'销售',party,number,id:'order1',company:'青石有限公司',currency:'EUR',owner:'跟单',
 lines:[line,{...line,model:'R-10',quantity:'1',shipped:1,price:'50'}],
 sale:{shipBy:'2028-03-01',deposit:'120.65'},total:38672,paid:12602,
 transfers:[{cents:6602,paymentKind:'首付款'},{cents:6000,paymentKind:'尾款'},{cents:6000,paymentKind:'首付款',voidReason:'作废'}]};
function documents(label='数量'):OrderFacts{
 const raw=['11','26','39'].map(q=>'订单号：RS-162\n客户：麦田商业\n型号：R-9\n数量：'+(label==='数量'?q:'32')+' 套\n单价：EUR '+(label==='数量'?'10.21':q+'.07'));
 const field=groupDocuments(raw.map(summarizeDocument))[0].differences.find(k=>k.label===label)!;
 return {order:number,label,model:field.model,ownership:false,sources:raw.map((s,i)=>caseEvidence(s,field,i,{name:'材料'+i,version:String(i).repeat(64)}))};
}
const facts=documents();
describe('shipment scenarios never mutate the ledger',()=>{
 it('uses net shipped and settled deposits, keeping unrelated lines, fees and invoices independent',()=>{
  const before=JSON.stringify(order);
  const {check}=shipmentCheck(facts,[order],'2028-02-28');
  expect(check?.info).toMatchObject({confirmed:6602,shortfall:5463,days:2});
  expect(check?.scenarios.map(s=>[s.remaining,s.total,s.balance])).toEqual([[-3,17231,4629],[12,32546,19944],[25,45819,33217]]);
  expect(check?.scenarios[0].warning).toContain('已超出 3套');
  expect(JSON.stringify(order)).toEqual(before);
 });
 it('prices the original quantity, reports overcollection, and treats unclassified receipts as unconfirmed',()=>{
  const trial=shipmentCheck(documents('单价'),[order]).check!;
  expect(trial.scenarios[0].unitPrice).toBe(1107);
  expect(trial.scenarios[0].total).toBe(6000+32*1107);
  expect(trial.scenarios[0].remaining).toBe(18);
  const unknown={...order,paid:30000,transfers:[{cents:30000}]};
  const result=shipmentCheck(facts,[unknown]).check!;
  expect(result.info.funds).toContain('未分类');
  expect(result.scenarios[0].warning).toContain('已收高于');
  expect(deadlineText(dispatchInfo(order,'2028-03-02'))).toContain('已过 1 天');
  expect(dispatchInfo({...order,sale:{}}).funds).toContain('缺少');
  expect(dispatchInfo({...order,paid:0}).funds).toContain('不一致');
 });
 it('rechecks only accepted values against a uniquely matching sale and never counts cancelled rows',()=>{
  const pending=startCase(facts,'跟单','2028-02-29',10);
  const choice={kind:'采用' as const,owner:'跟单',due:'2028-02-29',source:0,reason:'核对回签',at:11};
  const lower=recordChoice(pending,choice);
  const upper=recordChoice(pending,{...choice,source:2});
  const paid={...order,paid:18623,transfers:[{cents:18623,paymentKind:'尾款'}]};
  const warning='已发比所选数量多 3套 · 已收比试算总额多 EUR 13.92';
  expect(fulfillmentAlert(lower,[paid])).toBe(warning);
  expect(fulfillmentAlert(lower,[order])).toBe('已发比所选数量多 3套');
  expect(fulfillmentAlert(lower,[paid,order])).toBe('');
  expect(fulfillmentAlert(lower,[{...paid,lines:[{...line,cancelled:'作废'}]}])).toBe('');
  expect(fulfillmentAlert(lower,[{...order,lines:[{...line,shipped:11}]}])).toBe('');
  expect(fulfillmentAlert(upper,[paid])).toBe('');
  let reads=0;
  const read=fulfillmentReader(()=>{reads++;return [{...paid,kind:'采购'},paid]});
  expect(read(pending)).toBe('');
  expect(read(recordChoice(pending,{...choice,kind:'核实'}))).toBe('');
  expect(read(recordChoice(pending,{...choice,kind:'排除'}))).toBe('');
  expect(reads).toBe(0);
  expect(read(lower)).toBe(warning);
  expect(read(upper)).toBe('');
  expect(reads).toBe(1);
 });
 it('rejects ambiguous customers, units, models, stale or cancelled rows and unsafe totals',()=>{
  const mismatch=(patch:Partial<LedgerSale>)=>shipmentCheck(facts,[{...order,...patch}]);
  expect(shipmentCheck(facts,[]).reason).toContain('未匹配');
  expect(shipmentCheck(facts,[order,order]).reason).toContain('多家');
  expect(mismatch({party:'另一个客户'}).check).toBeUndefined();
  expect(mismatch({lines:[line,line]}).check).toBeUndefined();
  for(const change of [{unit:'件'},{cancelled:'取消'},{shipped:-1},{shipped:200}])
   expect(mismatch({lines:[{...line,...change}]}).check).toBeUndefined();
  expect(mismatch({currency:'USD'}).check?.scenarios[0].total).toBeUndefined();
  expect(mismatch({total:20}).check?.scenarios[0].total).toBeUndefined();
  expect(shipmentCheck({...facts,ownership:true},[order]).check).toBeUndefined();
 });
 it('does not turn fractional or ranged quantities into whole pieces',()=>{
  for(const value of ['23.8','7-10','1,250','13 至 15','4/7']){
   expect(summarizeDocument('数量：'+value+' 件').values.some(([k])=>k==='数量')).toBe(false);
  }
 });
});
