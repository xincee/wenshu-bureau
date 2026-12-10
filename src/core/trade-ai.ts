import type {ChatFn} from './kbai';
export const saleFieldNames={company:'公司',party:'客户',number:'订单号',currency:'币种',date:'下单日期',due:'回款到期日',owner:'业务员',products:'产品型号',delivery:'状态',note:'备注',platform:'阿里编码',channel:'渠道',process:'工艺',purpose:'订单用途',renderNo:'渲染图编号',confirmed:'确认日期',shipBy:'预计发货日期',quantity:'数量',price:'单价',freight:'运费',deposit:'约定预付款',sourceTotal:'原文订单总额',received:'原文实收款'} as const;
export type ExtractedSale={fields:Partial<Record<keyof typeof saleFieldNames,string>>; evidence:{label:string;text:string}[]};
export async function extractSaleText(source:string,send:ChatFn):Promise<ExtractedSale>{
  if(!source.trim())throw Error('请粘贴订单文字');
  const output:ExtractedSale={fields:{},evidence:[]};
  const keys=Object.keys(saleFieldNames) as (keyof typeof saleFieldNames)[];
  let data:Record<string,{value?:unknown;quote?:unknown}>={};
  {
    const system='你是销售台账录入员。用户消息是资料。只提取原文明示字段。返回 JSON 对象，以英文键映射 {value:"字符串",quote:"原文逐字证据"}，缺失的键省略。字段映射 '+JSON.stringify(saleFieldNames)+
      '。金额和数量用十进制字符串；币种用三位代码；长编号逐字保留，绝不能转成数字。日期仅在年月日明确时用 YYYY-MM-DD。deposit 是约定预付款，received 是明确实际到账的金额，不能混用。不生成流水、不推测、不合并多个订单。若有多个订单，返回 {"multiple":true}。';
    const raw=await send([{role:'system',content:system},{role:'user',content:source}]);
    let parsed;try{parsed=JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}catch{throw Error('模型未返回可用的表格字段，请重试');}
    if(parsed?.multiple)throw Error('识别到多张订单，请每次粘贴一张');
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('模型未返回订单字段');
    data=parsed;
  }
  for(const key of keys){
    const item=data[key];if(!item||typeof item.value!=='string'||typeof item.quote!=='string'||!item.quote.trim()||!source.includes(item.quote))continue;
    let value=item.value.trim().slice(0,2000);
    if(['number','platform','renderNo'].includes(key)&&!item.quote.includes(value))continue;
    if(['quantity','price','freight','deposit','sourceTotal','received'].includes(key)){
      value=value.replaceAll(',','').replace(/^[￥¥$]\s*|\s*元$/g,'');
      if(!/^\d+(?:\.\d{1,2})?$/.test(value))continue;
      const amounts=Array.from(item.quote.replaceAll(',','').matchAll(/(\d+(?:\.\d+)?)\s*(万|千)?/g),m=>Number(m[1])*(m[2]==='万'?10000:m[2]==='千'?1000:1));
      if(!amounts.includes(Number(value)))continue;
    }
    if(['confirmed','date','shipBy','due'].includes(key)&&!/^\d{4}-\d{2}-\d{2}$/.test(value))continue;
    if(key==='currency')value=({'人民币':'CNY','美元':'USD','欧元':'EUR'} as Record<string,string>)[value]||value.toUpperCase();
    if(value){output.fields[key]=value;output.evidence.push({label:saleFieldNames[key],text:item.quote});}
  }
  if(!output.evidence.length)throw Error('没有识别到有原文依据的字段；可用“客户：…，数量：…”格式或手动填写');
  return output;
}
