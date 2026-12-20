import {createHash} from 'node:crypto';
import type {Company} from './company-form';
import {contractDraft,type ContractDraft} from './contract-draft';
import {listContracts,saveContract} from './contract-archive';
import {saleLines,lineGoods,cents,money,saleAmounts,type TradeOrder} from './trade-types';

export function saleContractDraft(order:TradeOrder) {
  if(order.kind!=='销售') throw Error('请选择销售订单');
  const draft=contractDraft('','销售合同');
  const {sale}=order;
  const price=(n:number)=>order.currency+' '+money(n);
  // Use the saved ledger total, including for older orders without line details.
  const fields:Record<string,string>={
    '甲方':order.company,'甲方角色':'卖方','乙方':order.party,'乙方角色':'买方',
    '来源订单号':order.number,'标的':order.products,'合同总额':price(cents(order.amount,true)),
  };
  draft.groups=draft.groups.map(group=>[...group]);
  const goods=draft.groups[0];
  goods.splice(1,0,'来源订单号');
  if(sale) {
    const amounts=saleAmounts(sale);
    Object.assign(fields,{'数量':sale.quantity,'单价':price(cents(sale.price,true)),
      '货款小计':price(amounts.goods),'运费':price(cents(sale.freight||'0',true)),
      '规格':[sale.process,sale.renderNo&&'渲染图号 '+sale.renderNo].filter(Boolean).join('；'),
      '交付期限':sale.shipBy?'预计发货日 '+sale.shipBy:'',
    });
    if(sale.additional?.length){
      const lines=saleLines(sale);
      fields['标的']=[order.products,...lines.map((line,i)=>
        (i+1)+'. '+line.model+' '+line.spec+' × '+line.quantity+line.unit+' · 单价 '+price(cents(line.price,true))+' · 小计 '+price(lineGoods(line)))].filter(Boolean).join('\n');
      fields['数量']=amounts.mixedUnits?'分单位列于标的':String(amounts.quantity);
      fields['单价']='分项列于标的';
    }else if(sale.model){
      fields['标的']=[...new Set([order.products,sale.model].filter(Boolean))].join(' · ');
      fields['规格']=[fields['规格'],sale.spec,sale.unit].filter(Boolean).join('；');
    }
    goods.splice(goods.indexOf('合同总额'),0,'货款小计','运费');
    if(amounts.deposit>0) fields['付款方式']='约定预付款 '+price(amounts.deposit)+'；约定尾款 '+price(amounts.tail);
  }
  draft.fields=fields;
  draft.missing=draft.missing.filter(label=>!fields[label]);
  return draft;
}

export function purchaseContractDraft(order:TradeOrder) {
  if(order.kind!=='采购') throw Error('请选择采购合同记录');
  const draft=contractDraft('','采购合同');
  draft.fields={
    '甲方':order.company,'甲方角色':'买方','乙方':order.party,'乙方角色':'卖方',
    '合同编号':order.number,'签订日期':order.date,'标的':order.products,
    '合同总额':order.currency+' '+money(cents(order.amount,true)),
  };
  draft.missing=draft.missing.filter(label=>!draft.fields[label]);
  return draft;
}

const digest=(value:string)=>createHash('sha256').update(value).digest('hex').slice(0,24);
const orderTag=(id:string)=>'ord-'+digest(id);
export async function tradeContractHistory(data:string,id:string) {
  const marker=new RegExp('_'+orderTag(id)+'-[a-f0-9]{24}\\.docx$');
  return (await listContracts(data)).filter(r=>marker.test(r.name));
}
type ArchiveResult={file:string;created:boolean};
const pending=new Map<string,Promise<ArchiveResult>>();
export async function archiveTradeContract(data:string,order:TradeOrder,draft:ContractDraft,profile?:Company):Promise<ArchiveResult> {
  const company={name:order.company,logo:profile?.name===order.company?profile.logo:''};
  const tag=orderTag(order.id)+'-'+digest(JSON.stringify([draft.fields,company]));
  const key=JSON.stringify([data,tag]);
  const running=pending.get(key);
  if(running)return running;
  const job=(async()=>{
    const prior=(await tradeContractHistory(data,order.id)).find(r=>r.name.endsWith('_'+tag+'.docx'));
    if(prior)return {file:prior.file,created:false};
    const file=await saveContract(data,draft,company,{number:order.number,tag});
    return {file,created:true};
  })();
  pending.set(key,job);
  try{return await job;}finally{pending.delete(key);}
}
