import ExcelJS from 'exceljs';
import {isYuan, numberValue, paymentNote, companyRoles, roleWidth, type FormDraft} from './company-form';
import {writeUpper} from './rmb-workbook';
export async function paymentWorkbook(f:FormDraft,blank:boolean) {
  const book=new ExcelJS.Workbook();
  book.calcProperties.fullCalcOnLoad=true;
  const sheet=book.addWorksheet('付款申请单',{views:[{showGridLines:false}],pageSetup:{paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:1,horizontalCentered:true,margins:{left:.45,right:.45,top:.42,bottom:.42,header:.15,footer:.15},printArea:'A1:L14'}});
  for(let i=1;i<=12;i++)sheet.getColumn(i).width=10.8;
  const heights=[34,30,34,28,28,28,46,40,52,27,38,20,22,36];
  heights.forEach((h,i)=>sheet.getRow(i+1).height=h);
  const edge={style:'thin' as const,color:{argb:'FF777777'}};
  const cell=(r:number,a:number,b:number,text:string,label=false,last=r)=>{
    if(a!==b||last!==r) sheet.mergeCells(r,a,last,b);
    const c=sheet.getCell(r,a); c.value=text;
    c.font={name:'微软雅黑',size:11,bold:label,color:{argb:'FF191919'}};
    c.alignment={vertical:'middle',horizontal:label?'center':'left',indent:label?0:1,wrapText:true};
    c.border={top:edge,bottom:edge,left:edge,right:edge};

    const units=Array.from(text).reduce((n,ch)=>n+(ch.charCodeAt(0)>255?2:1),0);
    if(last===r && text) sheet.getRow(r).height=Math.max(sheet.getRow(r).height||0,Math.min(406,Math.ceil(units/Math.max(5,(b-a+1)*10-3))*16+8));
    return c;
  };
  const value=(label:string)=>blank?'':f.values[f.fields.indexOf(label)]||'';
  const amount=(r:number,a:number,b:number,str:string)=>{
    const c=cell(r,a,b,str),n=numberValue(str);
    if(n!==undefined)c.value=n;
    c.numFmt='#,##0.00';c.alignment={vertical:'middle',horizontal:'right',indent:1};
    return c;
  };
  const title=(r:number,s:string,size:number)=>{
    const c=cell(r,f.company.logo?3:1,f.company.logo?10:12,s); c.border={};c.font={name:'微软雅黑',bold:true,size,color:{argb:'FF191919'}};
    c.alignment={vertical:'middle',horizontal:'center',wrapText:true};
  };
  title(1,f.company.name||'公司名称',17);title(2,'付款申请单',15);
  if(f.company.logo)sheet.addImage(book.addImage({base64:f.company.logo,extension:'png'}),{tl:{col:.12,row:.36},ext:{width:128,height:43},editAs:'oneCell'});
  cell(3,1,2,'申请部门',true);cell(3,3,4,value('申请部门'));cell(3,5,6,'币别',true);
  const currency=cell(3,7,8,value('币别'));cell(3,9,10,'申请日期',true);cell(3,11,12,value('申请日期'));
  cell(4,1,2,'收款单位\n（个人）',true,6);
  for(const [i,label] of ['收款单位','开户行','银行账号'].entries()){
    cell(4+i,3,4,i===0?'名称':label,true);cell(4+i,5,12,value(label));
  }
  cell(7,1,2,'付款事由',true);cell(7,3,8,value('付款事由'));cell(7,9,10,'货款所属期',true);cell(7,11,12,value('货款所属期'));
  cell(8,1,2,'应付总金额',true);amount(8,3,8,value('应付总金额'));cell(8,9,10,'前期累计\n已付金额',true);amount(8,11,12,value('前期累计已付金额'));
  cell(9,1,2,'本次付款金额\n（大写）',true);
  const upper=cell(9,3,8,'');cell(9,9,10,'本次付款金额\n（小写）',true);
  const raw=blank?'':f.rows[0]?.[0]||'';
  const lower=amount(9,11,12,raw);
  if(blank || !value('币别') || isYuan(value('币别'))) writeUpper(book,upper,lower,isYuan(value('币别'))?numberValue(raw):undefined,currency);
  else upper.value=value('外币金额大写');
  const roles=companyRoles(f.company);
  roles.forEach((role,i)=>{
    const a=Math.floor(i*12/roles.length)+1,b=a+roleWidth(i,roles.length)-1;
    cell(10,a,b,role,true);
    const approval=blank?undefined:f.approvals?.find(s=>s.role===role);
    cell(11,a,b,'',false,12);
    const name=cell(13,a,b,approval?approval.name+'  '+approval.date.slice(0,10):'');
    name.font={name:'微软雅黑',size:9};name.alignment={vertical:'middle',horizontal:'center',wrapText:true};
    if(approval)sheet.addImage(book.addImage({base64:approval.image,extension:'png'}),{tl:{col:a-1+.1,row:10.13},ext:{width:126,height:42},editAs:'oneCell'});
  });
  cell(14,1,12,'备注　'+(f.company.paymentNote||paymentNote));
  return Buffer.from(await book.xlsx.writeBuffer());
}
