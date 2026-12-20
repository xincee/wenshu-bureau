import {desktopTest} from './desktop-fixture.mjs';
import {join} from 'node:path';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Document,Packer,Paragraph,TextRun} from 'docx';
import {zipSync,unzipSync} from 'fflate';
import ExcelJS from 'exceljs';
import assert from 'node:assert/strict';

const hash=data=>createHash('sha256').update(data).digest('hex');
const names=['01 销售明细.xlsx','02 客户确认.docx','03 回单节选.txt','04 发货记录.csv'];
const data=[
 ['DEMO-T621','青棠展具','L-208',74,12,'套','演练公司','CNY','2026-11-08',68.50,31.20,250,853.20],
 ['DEMO-L352','白榆纸业','E-36',17,25,'包','演练公司','CNY','2026-11-11',15.20,36.75,100,416.75],
];
async function sales(){
 const wb=new ExcelJS.Workbook();wb.creator='文枢演练';
 const s=wb.addWorksheet('演练销售',{views:[{state:'frozen',xSplit:1,ySplit:1}],
  pageSetup:{orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:1,paperSize:9}});
 s.headerFooter.oddHeader='&L文枢演练&R仅供演练 · 虚构数据';
 s.addRows([['单号','买方','型号','单价','数量','单位','公司','币种','订单日期','Unit Price','运费','定金','订单总额'],...data]);
 s.autoFilter='A1:M3';
 [18,16,11,10,8,8,14,9,15,14,10,10,14].forEach((w,i)=>{s.getColumn(i+1).width=w});
 s.eachRow((r,ri)=>{
  r.height=ri===1?30:26;
  r.eachCell((c,ci)=>{
   c.font={name:'Microsoft YaHei',size:10,bold:ri===1||ci===10,color:{argb:ri===1?'FFFFFFFF':'FF18322F'}};
   const color=ri===1?(ci===10?'FF147D66':'FF234554'):ci===10?'FFDCF1E9':ri===2?'FFF0F5F8':'FFFFFFFF';
   c.fill={type:'pattern',pattern:'solid',fgColor:{argb:color}};
   c.alignment={vertical:'middle',horizontal:ri===1?'center':typeof c.value==='number'?'right':'left',indent:ri===1?0:1};
   if(ri>1&&[4,10,11,12,13].includes(ci))c.numFmt='#,##0.00';
  });
 });
 s.getCell('D1').note='历史单价，仅供查看';
 s.getCell('J1').note='本次使用的销售单价';
 return Buffer.from(await wb.xlsx.writeBuffer());
}
async function confirmation(){
 const para=(text,size=23,bold=false,color='233C44',after=125)=>new Paragraph({
  spacing:{after,line:Math.ceil(size*16)},children:[new TextRun({text,font:'Microsoft YaHei',size,bold,color})]});
 return Packer.toBuffer(new Document({creator:'文枢演练',title:'客户确认 · 虚构单据',sections:[{children:[
  para('文枢演练    /    02     虚构资料',20,true,'16735E',270),para('客户确认',40,true,'152E38',320),
  para('订单号：DEMO-T621'),para('客户：青棠展具'),para('型号：L-208'),para('数量：12 套'),
  para('单价：CNY 69.80',26,true,'16735E'),para('运费：CNY 31.20'),para('合计：CNY 868.80',26,true),
  para('仅供本机核对演练。请与销售明细核实价格，不用于实际交易。',19,false,'587077'),
 ]}]}));
}
async function sampleZip(){
 const receipt='文枢演练（虚构资料）\n银行回单\n订单号：DEMO-T621\n客户：青棠展具\n银行流水号：DEMO-QT-9137\n到账金额：CNY 250.00\n到账日期：2026-11-09\n收支方向：收入\n交易状态：已入账\n';
 const shipment='\uFEFF订单号,客户,型号,物流单号,发货数量,单位,发货日期\r\nDEMO-T621,青棠展具,L-208,DEMO-PK-6380,5,套,2026-11-12\r\n';
 const bytes=[await sales(),await confirmation(),Buffer.from(receipt),Buffer.from(shipment)];
 return zipSync(Object.fromEntries(bytes.map((v,i)=>[names[i],v])),{level:5});
}
await desktopTest('walkthrough',async({page,root,call,button,output,snap})=>{
 const kit=join(output,'文枢演练单据.zip');
 const zip=process.env.WS_REPLAY_KIT==='1'?readFileSync(kit):await sampleZip();
 const sample=unzipSync(zip);
 assert.deepEqual(Object.keys(sample),names);
 const paths=names.map(name=>{
  const path=join(root,name);writeFileSync(path,sample[name]);return path;
 });
 const upload=i=>page.locator('.ws-auto input[type=file]').setInputFiles(paths[i]);
 const old=await call('tradeList');
 assert.deepEqual(old,[]);
 await upload(0);
 await page.getByRole('radio',{name:'演练销售 单价 J1'}).check();
 await button('按所选列重新识别').click();
 await page.getByTestId('batch-preview').click();
 const modal=page.locator('.bo-dialog'),ready=page.getByTestId('batch-ready');
 await button('确认新建 2 单').waitFor({timeout:4500});
 assert.equal(await ready.count(),2);
 for(const [no,amt] of [['DEMO-T621','853.20'],['DEMO-L352','416.75']]){
  const row=ready.filter({hasText:no});
  assert.ok((await row.innerText()).includes('CNY '+amt));
 }
 await modal.getByRole('button',{name:'取消'}).click();
 await upload(1);
 await page.locator('.ws-auto-list').getByText('单价不一致',{exact:true}).click();
 const panel=page.locator('.ws-compare');
 await panel.locator('blockquote').nth(1).waitFor();
 assert.match(await panel.innerText(),/69\.80/);assert.match(await panel.innerText(),/68\.5/);
 assert.match(await panel.innerText(),/J2/);assert.match(await panel.innerText(),/15\.60/);
 assert.equal(await page.locator('.ws-current h3').innerText(),'青棠展具');
 await snap('documents');
 await button('返回单据').click();
 await upload(2);
 const posting=page.getByTestId('posting-review');
 await posting.getByText('未找到这个订单号，请核对销售台账').waitFor();
 await button('流水号 DEMO-QT-9137').waitFor();
 await upload(3);
 await button('运单号 DEMO-PK-6380').waitFor();
 await posting.getByText('未找到这个订单号，请核对销售台账').waitFor();
 await page.getByLabel('搜索单据').fill('DEMO-QT-9137');
 await button('流水号 DEMO-QT-9137').waitFor();
 await button('更多').click();await button('清空本次文件').click();
 await button('清空本批').click();await page.locator('.ws-results').waitFor({state:'detached'});
 assert.deepEqual(await call('tradeList'),old);
 for(const i of names.keys())assert.equal(hash(readFileSync(paths[i])),hash(sample[names[i]]));
 if(process.env.WS_REPLAY_KIT!=='1')writeFileSync(kit,zip);
 console.log('KIT SHA256',hash(zip));
 console.log('PASS exact offline kit, Excel column choice, 2 rows, preview and cancel, original Word price, receipt and shipment lookup, clear batch, no ledger writes');
});
