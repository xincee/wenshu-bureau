import ExcelJS from 'exceljs';
import {saleLines,lineGoods,cents,orderFields,saleAmounts,type TradeKind,type TradeView} from './trade-types';
export async function exportTrade(rows:TradeView[],kind:TradeKind) {
  const b=new ExcelJS.Workbook(),sales=kind==='销售';
  const ledger=b.addWorksheet(sales?'销售台账':'供应商付款台账',{views:[{state:'frozen',xSplit:1,ySplit:1}],pageSetup:{orientation:'landscape',paperSize:9,fitToPage:true,fitToWidth:1,fitToHeight:0}});
  const headers=sales?['订单号','阿里编码','状态','确认日期','渲染图编号','预计发货日期','下单日期','业务员','数量','单价','货款总额','订单总额','运费','约定预付款','约定尾款','已收款','未收款','币种','公司','客户','渠道','工艺','产品名称 / 明细','回款到期日','备注',...orderFields.map(f=>f[1])]:['合同号','公司','供应商','币种','合同额','实际已付','审批及待付占用','未付','可申请','合同日期','到期日','经办人','备注'];
  ledger.addRow(headers);
  const flow=b.addWorksheet('收付款流水',{views:[{state:'frozen',ySplit:1}]});
  flow.addRow(['单号','公司','往来单位','日期','币种','实际金额','回单号','回单附件','备注','状态','冲销原因']);
  const products=sales?b.addWorksheet('产品明细',{views:[{state:'frozen',xSplit:1,ySplit:1}]}):undefined;
  products?.addRow(['订单号','公司','客户','序号','产品型号','规格','单位','数量','单价','货款小计','币种']);
  for(const v of rows){
    const s=v.sale,a=s?saleAmounts(s):null;
    const multiple=!!s?.additional?.length;
    if(products&&s)for(const [i,line] of saleLines(s).entries()){
      const r=products.rowCount+1;
      products.addRow([v.number,v.company,v.party,i+1,line.model,line.spec,line.unit,Number(line.quantity),cents(line.price,true)/100,
        {formula:'ROUND(H'+r+'*I'+r+',2)',result:lineGoods(line)/100},v.currency]);
    }
    ledger.addRow(sales?[v.number,s?.platform||'',v.delivery,s?.confirmed||'',s?.renderNo||'',s?.shipBy||'',v.date,v.owner,a?.mixedUnits?null:a?.quantity??0,multiple?null:s?cents(s.price,true)/100:0,(a?.goods||0)/100,v.total/100,cents(s?.freight||'0',true)/100,(a?.deposit||0)/100,(a?.tail||0)/100,v.paid/100,v.balance/100,v.currency,v.company,v.party,s?.channel||'',s?.process||'',v.products,v.due,v.note,...orderFields.map(([k])=>multiple && k==='model'?saleLines(s!).map(line=>line.model).join(' / '):s?.[k]??'')]:[v.number,v.company,v.party,v.currency,v.total/100,v.paid/100,v.pending/100,v.balance/100,v.available/100,v.date,v.due,v.owner,v.note]);
    if(sales && s && a){
      const r=ledger.rowCount;
      function calculated(col:number,formula:string,result:number){ledger.getCell(r,col).value={formula,result};}
      if(!multiple) calculated(11,'ROUND(I'+r+'*J'+r+',2)',a.goods/100);
      calculated(12,'ROUND(K'+r+'+M'+r+',2)',v.total/100);
      calculated(15,'ROUND(L'+r+'-N'+r+',2)',a.tail/100);
      calculated(16,"SUMIFS('收付款流水'!F:F,'收付款流水'!A:A,A"+r+",'收付款流水'!B:B,S"+r+",'收付款流水'!E:E,R"+r+",'收付款流水'!J:J,\"有效\")",v.paid/100);
      calculated(17,'ROUND(L'+r+'-P'+r+',2)',v.balance/100);
    }
    for(const t of v.transfers)flow.addRow([v.number,v.company,v.party,t.date,v.currency,t.cents/100,t.reference,v.files.find(f=>f.id===t.fileId)?.name||'',t.note,t.voidReason?'已冲销':'有效',t.voidReason||'']);
  }
  for(const sheet of [ledger,flow,...(products?[products]:[])]){
    sheet.columns.forEach((col,i)=>{col.width=i===0?22:18;});
    sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:sheet.columnCount}};
    sheet.getRow(1).font={name:'微软雅黑',bold:true};sheet.getRow(1).height=28;
  }
  if(products){
    products.getColumn(9).numFmt='#,##0.00';
    products.getColumn(10).numFmt='#,##0.00';
  }
  if(sales)ledger.getColumn(2).width=24;
  for(const index of sales?[10,11,12,13,14,15,16,17]:[5,6,7,8,9])ledger.getColumn(index).numFmt='#,##0.00';
  flow.getColumn(6).numFmt='#,##0.00';
  if(sales) {
    const totals=b.addWorksheet('币种汇总');
    totals.addRow(['币种','数量','货款总额','订单总额','实际回款','未收款']);
    for(const cur of new Set(rows.map(o=>o.currency))){
      const subset=rows.filter(o=>o.currency===cur);
      const units=new Set(subset.flatMap(o=>o.sale?saleLines(o.sale).map(line=>line.unit.trim()):[]));
      const sum=subset.reduce((a,o)=>[a[0]+(o.sale&&!saleAmounts(o.sale).mixedUnits?saleAmounts(o.sale).quantity:0),a[1]+(o.sale?saleAmounts(o.sale).goods:0),a[2]+o.total,a[3]+o.paid,a[4]+o.balance],[0,0,0,0,0]);
      const r=totals.addRow([cur]).number;
      for(const [i,col] of ['I','K','L','P','Q'].entries())totals.getCell(r,i+2).value=i===0&&units.size>1?'分单位查看产品明细':{formula:"SUMIF('销售台账'!R:R,A"+r+",'销售台账'!"+col+":"+col+")",result:i===0?sum[i]:sum[i]/100};
    }
    totals.columns.forEach((col,i)=>{col.width=18;if(i>1)col.numFmt='#,##0.00';});totals.getRow(1).font={bold:true};
  }
  b.calcProperties.fullCalcOnLoad=true;
  return Buffer.from(await b.xlsx.writeBuffer());
}
