import {cents} from './trade-types';

type Source={values:string[][];type?:string;multi?:boolean};
export type FieldSource={index:number;value:string;currency:string};
export type FieldDifference={label:string;model:string;values:FieldSource[];warning:string};
const amounts=new Set(['合计','单价','运费','约定首付']);
function normalized(label:string,value:string){
 if(amounts.has(label)){
  try{return String(cents(value,true))}catch{return 'invalid:'+value}
 }
 if(label==='交期'){
  const match=value.match(/^(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})日?$/);
  if(match)return [match[1],match[2].padStart(2,'0'),match[3].padStart(2,'0')].join('-');
 }
 if(label==='数量')return value.replace(/^0+(?=\d)/,'');
 return value.normalize('NFKC').trim().toUpperCase();
}

export function orderDifferences(items:Source[]):FieldDifference[]{
 if(items.length<2)return [];
 const groups=new Map<string,FieldDifference>();
 const fields=['客户','合计','币种','交期','数量','单价','运费','约定首付'];
 items.forEach((doc,index)=>{
  if(doc.multi)return;
  const data=new Map(doc.values.map(([k,v])=>[k,v]));
  const currency=data.get('币种')||'';
  for(const label of fields){
   const value=data.get(label);
   if(!value)continue;
   if(label!=='客户'&&doc.type&&!['订单','报价'].includes(doc.type))continue;
   const model=['单价','数量'].includes(label)?(data.get('型号')||'').toUpperCase():'';
   const key=JSON.stringify([label,model]);
   if(!groups.has(key))groups.set(key,{label,model,values:[],warning:''});
   groups.get(key)!.values.push({index,value,currency});
  }
 });
 const differences=[...groups.values()].filter(group=>{
  if(new Set(group.values.map(v=>normalized(group.label,v.value))).size<2)return false;
  if(amounts.has(group.label)){
   const currencies=new Set(group.values.map(v=>v.currency));
   if(currencies.size>1)group.warning='币种不同或缺失，请先核对币种';
  }
  if(!group.model&&['数量','单价'].includes(group.label))group.warning='缺少型号，请确认是否为同一产品';
  return true;
 }).sort((a,b)=>fields.indexOf(a.label)-fields.indexOf(b.label));
 if(differences.some(d=>d.label==='客户')){
  for(const d of differences)if(d.label!=='客户')d.warning='同一单号出现不同客户，请先核对归属';
 }
 return differences;
}
