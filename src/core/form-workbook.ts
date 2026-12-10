import ExcelJS from 'exceljs';
import {paymentWorkbook} from './payment-workbook';
import {writeUpper} from './rmb-workbook';
import {isRmbAmount,roundMoney} from './rmb';
import { isPayment, amountColumn, numberValue, purchaseMath, type FormDraft } from './company-form';

const ink = 'FF191919', muted = 'FF383838', pale = 'FFFFFFFF', line = 'FF8A8A8A';
function measure(s: string) { return Array.from(s).reduce((n,c) => n + (c.charCodeAt(0) > 255 ? 2 : 1),0); }
function lines(s: string, width: number) { return s.split('\n').reduce((n,t) => n + Math.max(1,Math.ceil(measure(t)/width)),0); }

export async function formWorkbook(f: FormDraft, blank = false) {
  if(isPayment(f)) return paymentWorkbook(f,blank);
  const book = new ExcelJS.Workbook();
  const count = Math.max(4, f.columns.length);
  const sheet = book.addWorksheet('行政表单', {views:[{showGridLines:false}],pageSetup:{
    paperSize:9, orientation:count > 5 ? 'landscape':'portrait', fitToPage:true,fitToWidth:1,fitToHeight:0,
    margins:{left:.4,right:.4,top:.5,bottom:.5,header:.2,footer:.25}, horizontalCentered:true,
  }});
  book.calcProperties.fullCalcOnLoad = true;
  sheet.headerFooter.oddFooter = '&R第 &P 页 / 共 &N 页';
  const rows = blank ? [] : f.rows;
  const weights = Array.from({length:count},(_,i) => {
    const title = f.columns[i] || '';
    if (!title) return 12;
    return Math.min(34,Math.max(12,measure(title)+2,...rows.map(row=> Math.min(34,measure(row[i] || '')+3))));
  });
  const totalWeight = weights.reduce((a,b)=>a+b,0);
  const widths = weights.map(w => w / totalWeight * (count > 5 ? 135 : 96));
  widths.forEach((w,i) => { sheet.getColumn(i+1).width = w; });
  const box = (r:number,a:number,b:number,value:string,mode:'title'|'label'|'value'|'section' = 'value') => {
    if (a < b) sheet.mergeCells(r,a,r,b);
    const cell = sheet.getCell(r,a);
    cell.value = value;
    cell.font = {name:'微软雅黑',size:mode==='title'?19:10,bold:mode!=='value',color:{argb:mode==='label'?muted:ink}};
    cell.alignment = {vertical:'middle',wrapText:true,indent:1};
    cell.border = {bottom:{style:'thin',color:{argb:line}}};
    if (mode==='section'||mode==='label') cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:pale}};
    const row = sheet.getRow(r);
    row.height = Math.max(row.height || 0, mode==='title'?44:26, Math.min(409,lines(value,widths.slice(a-1,b).reduce((x,y)=>x+y,0)-3)*16+8));
    return cell;
  };
  const image = (data:string,col:number,row:number,w:number,h:number) => {
    if (!data) return;
    const id = book.addImage({base64:data,extension:'png'});
    sheet.addImage(id,{tl:{col,row},ext:{width:w,height:h},editAs:'oneCell'});
  };
  const stampCol = f.company.logo ? 2 : 1;
  box(1,stampCol,count,f.company.name || '公司名称','label');
  sheet.getRow(1).height = Math.max(43,sheet.getRow(1).height || 0);
  if (f.company.logo) {
    const w = Math.min(118,widths[0]*7-8);
    image(f.company.logo,0.04,0.12,w,w/3);
  }
  box(2,1,count,f.title,'title');
  let r = 3;
  const mid = Math.floor(count/2);
  for (let i=0;i<f.fields.length;i+=2) {
    for(let j=0;j<2 && i+j<f.fields.length;j++) {
      const a = j?mid+1:1, b = j || i+1===f.fields.length?count:mid;
      box(r,a,b,f.fields[i+j],'label');
      box(r+1,a,b,blank?'':f.values[i+j]||'');
    }
    if (blank) sheet.getRow(r+1).height = 34;
    r+=2;
  }
  const end = (i:number) => i===f.columns.length-1?count:i+1;
  f.columns.forEach((c,i)=>box(r,i+1,end(i),c,'section'));
  sheet.pageSetup.printTitlesRow = r+':'+r;
  const first = ++r;
  const totals = new Map<number,number>();
  const math = purchaseMath(f.columns);
  const hasCalc = math.quantity>=0 && math.price>=0 && math.amount>=0;
  const reference = (row:number,col:number) => sheet.getCell(row,col+1).address;
  for(let i=0;i<Math.max(blank?5:2, rows.length);i++,r++) {
    const row = rows[i] || [];
    f.columns.forEach((c,j)=>{
      const value = row[j] || '';
      const cell = box(r,j+1,end(j),value);
      if (amountColumn(c) || /数量|单价|人数/.test(c)) {
        const n = numberValue(value);
        if (n!==undefined) cell.value = n;
        cell.alignment = {...cell.alignment,horizontal:'right'};
        if (amountColumn(c)||/单价/.test(c)) cell.numFmt='#,##0.00';
      }
      let amount = numberValue(value);
      if (hasCalc && j === math.amount && (!value || (row[math.quantity] && row[math.price]))) {
        const q=reference(r,math.quantity), p=reference(r,math.price);
        const qty=numberValue(row[math.quantity]||''), price=numberValue(row[math.price]||'');
        amount=qty===undefined||price===undefined?undefined:roundMoney(qty*price);
        cell.value={formula:'IF(COUNT('+q+','+p+')=2,ROUND('+q+'*'+p+',2),"")',result:amount};
      }
      if (amountColumn(c) && amount!==undefined) {
        totals.set(j,(totals.get(j)||0)+amount);
      }
    });
    if(blank) sheet.getRow(r).height=34;
  }
  const stop=r-1;
  const amounts = f.columns.map((c,i)=>amountColumn(c)?i:-1).filter(i=>i>=0);
  for (const j of amounts) {
    const range=reference(first,j)+':'+reference(stop,j);
    if (count>1) box(r,1,count-1,amounts.length>1?f.columns[j]+'合计':'合计','section');
    const cell=box(r,count,count,'','section');
    cell.value={formula:'IF(COUNT('+range+')>0,ROUND(SUM('+range+'),2),"")',result:totals.has(j)?roundMoney(totals.get(j)!):undefined}; cell.numFmt='#,##0.00'; r++;
    if(isRmbAmount(f.columns[j])) {
      box(r,1,1,'金额大写','label');
      writeUpper(book,box(r,2,count,''),cell,totals.get(j));
      r++;
    }
  }
  box(r,1,mid,'审批人签字','label'); box(r,mid+1,count,'签署时间','label'); r++;
  box(r,1,mid,''); box(r,mid+1,count,blank?'':f.signedAt);
  sheet.getRow(r).height=52;
  if(!blank && f.signature) image(f.signature,0.06,r-1+.06,150,50);
  if(!blank && f.signer) box(++r,1,count,'审批人　'+f.signer);
  sheet.pageSetup.printArea='A1:'+sheet.getCell(r,count).address;
  return Buffer.from(await book.xlsx.writeBuffer());
}
