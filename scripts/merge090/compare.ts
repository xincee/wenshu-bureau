import {cents,money} from '../../src/core/trade-types';
export const norm=(v:string='')=>v.normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase();
export function findOrders(orders:any[],input:any){
 const {sourceText,company,number,party,lines}=input;
 const body=norm(sourceText);
 if(!body)return {matches:[],similar:[],other:[]};
 const tokens=new Set(body.split(/[\s,:。;]+/));
 const matches=[],similar=[],other=[];
 for(const o of orders){
  const exact=norm(o.sourceText)===body;
  const same=number&&norm(number)===norm(o.number);
  const mentioned=o.number.length>=5&&tokens.has(norm(o.number));
  if(exact||same||mentioned){
   if(company&&norm(company)!==norm(o.company))other.push(o);
   else matches.push(o);
  }else if(!number&&party&&norm(o.party)===norm(party)&&(!company||norm(company)===norm(o.company))&&lines.some((l:any)=>l.model&&o.lines.some((old:any)=>norm(old.model)===norm(l.model))))similar.push(o);
 }
 return {matches,similar,other};
}
export function differences(o:any,d:any){
 const fields=new Map<string,string>(d.values);
 const out:string[]=[];
 const check=(key:string,prev:string,amount=false)=>{
  const v=fields.get(key);
  if(!v||!prev)return;
  try{
   if(amount?cents(v,true)!==cents(prev,true):norm(v)!==norm(prev))out.push(key+' '+prev+' → '+v);
  }catch{out.push(key+'格式待核对')}
 };
 check('客户',o.party);check('币种',o.currency);
 if(!['订单','报价','其他资料'].includes(d.type))return out;
 check('合计',money(o.total),true);
 check('运费',o.sale?.freight||'0',true);check('约定首付',o.sale?.deposit||'0',true);
 check('交期',o.sale?.shipBy);
 const model=fields.get('型号');
 const lines=model?o.lines.filter((l:any)=>norm(l.model)===norm(model)):o.lines;
 if(!lines.length&&model)out.push('台账未找到型号 '+model);
 else if(lines.length===1){
  check('数量',lines[0].quantity);check('单价',lines[0].price,true);
 }else if(fields.has('数量')||fields.has('单价'))out.push('多行产品待核对');
 return out;
}
