import {it,expect} from 'vitest';
import {saleContractDraft,purchaseContractDraft} from '../src/core/sale-contract';
import {emptySale,type TradeOrder} from '../src/core/trade-types';
const order:TradeOrder={id:'example',revision:1,kind:'销售',company:'甲公司',party:'乙客户',number:'HZ-01',amount:'798.00',currency:'USD',date:'2026-12-10',due:'2027-01-01',owner:'A',products:'RX20',delivery:'生产中',note:'内部备注',files:[],requests:[],transfers:[],sale:{...emptySale,quantity:'4',price:'192',freight:'30',deposit:'100',shipBy:'2026-12-28'}};
it('uses ledger totals and expected shipment without inferring signing or arrival',()=>{
  const {fields}=saleContractDraft(order);
  expect(fields).toMatchObject({'甲方':'甲公司','乙方':'乙客户','标的':'RX20','合同总额':'USD 798.00','货款小计':'USD 768.00','运费':'USD 30.00','交付期限':'预计发货日 2026-12-28','付款方式':'约定预付款 USD 100.00；约定尾款 USD 698.00'});
  expect(fields['签订日期']).toBeUndefined();expect(fields['合同编号']).toBeUndefined();
});
it('uses the supplier contract total and its signing date independently of payments and payment requests',()=>{
  const draft=purchaseContractDraft({...order,kind:'采购',sale:undefined,transfers:[
    {id:'paid',cents:30000,reference:'银行流水',date:order.date,note:'',fileId:'',requestId:'request'},
  ]});
  expect(draft.type).toBe('采购合同');
  expect(draft.fields).toMatchObject({'甲方':'甲公司','甲方角色':'买方','乙方':'乙客户','乙方角色':'卖方','标的':'RX20','合同总额':'USD 798.00','合同编号':'HZ-01','签订日期':'2026-12-10'});
  expect(draft.missing).toContain('交付期限');
  expect(()=>purchaseContractDraft(order)).toThrow('采购合同');
});
it('supports legacy totals, leaves unknown shipment dates open and rejects purchases',()=>{
  const old=saleContractDraft({...order,sale:undefined});expect(old.fields['合同总额']).toBe('USD 798.00');expect(old.missing).toContain('交付期限');
  expect(()=>saleContractDraft({...order,kind:'采购'})).toThrow('销售订单');
});
