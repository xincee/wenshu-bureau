import {it,expect} from 'vitest';
import type {DecisionEntry} from '../src/core/decision-agenda';
import type {FollowUp} from '../src/core/trade-types';
import {deadlineLabel,workAgenda,followCurrent,type AgendaSale} from '../src/core/work-agenda';

const today='2028-02-28';
const order:AgendaSale={
 id:'o',number:'DD03',party:'客商',kind:'销售',currency:'USD',company:'工厂',owner:'小宁',
 lines:[{model:'RT-18',quantity:'32',price:'30',shipped:20,unit:'个'}],
 transfers:[{cents:3000,paymentKind:'首付款'}],
 paid:3000,total:96000,balance:93000,due:'2028-02-27',sale:{shipBy:'2028-03-02',deposit:'55'}
};
const follow:FollowUp={id:'r1',customer:order.party,orderId:'o',next:today,method:'电话',date:'2028-02-26',stage:'交付跟进',
 action:'确认到货时间',content:'先发一部分',owner:'业务一',phone:'',contact:'小禾'};
const card:DecisionEntry={kind:'order',title:'配件数量',due:today,id:'nf',projectId:1,project:'交接',state:'待决定',owner:'小远',why:'单据冲突'};
it('shows one reminder for both shipment and collection, naming separate deadlines and amounts',()=>{
 const rows=workAgenda([], [order],[],today);
 expect(rows).toHaveLength(1);
 const item=rows[0];
 expect(item.due).toBe('2028-02-27');
 expect(item.state).toBe('交付与回款');
 for(const phrase of ['交期 2028-03-02','回款 2028-02-27','待发 12个','首付差 USD 25.00','未收 USD 930.00'])
  expect(item.why).toContain(phrase);
 expect(deadlineLabel(item.due,today)).toBe('逾期 1 天');
 expect(deadlineLabel(order.sale!.shipBy!,today)).toBe('3 天后');
});
it('omits cancelled, fulfilled, undated and not-yet-due work without hiding imminent shipments',()=>{
 const future={...order,due:'2028-02-29'};
 expect(workAgenda([],[
  {...order,delivery:'已取消'}, {...order,lines:[{...order.lines[0],cancelled:'取消'}]},
  {...order,balance:0,lines:[{...order.lines[0],shipped:32}]}, {...order,due:'',sale:{}},
  {...future,sale:{shipBy:'2028-03-03'}}
 ],[],today)).toHaveLength(0);
 expect(workAgenda([],[future],[],today)[0].state).toBe('发货前核款');
});
it('the latest customer log supersedes earlier promises, including a completed or rescheduled promise',()=>{
 const later={...follow,id:'r2',date:'2028-02-27',next:'2028-03-10'};
 expect(followCurrent([later,follow],follow)).toBe(false);
 for(const fresh of [later,{...later,stage:'已结束' as const,next:''},{...later,next:''}]){
  expect(workAgenda([],[],[fresh,follow],today)).toHaveLength(0);
 }
 const rows=workAgenda([],[],[later,follow,{...follow,id:'r3',orderId:'o2'}],today);
 expect(rows.map(r=>r.follow?.id)).toEqual(['r3']);
});
it('surfaces changed evidence immediately even after follow-up and before due date',()=>{
 const cases=['已决定','已达标','已跟进','待复查','待决定'].map((state,index)=>({...card,id:'d'+index,state,due:'2028-04-10'}));
 const queue=workAgenda([...cases,card],[order],[follow],today);
 expect(queue.map(c=>c.state)).toEqual(['待复查','交付与回款','待决定','客户跟进']);
 expect(queue[0].action).toBe('核对变化');
});
