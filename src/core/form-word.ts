import ExcelJS from 'exceljs';
import { AlignmentType, BorderStyle, Document, HeightRule, ImageRun, Packer, PageOrientation, Paragraph, Table, TableCell, TableLayoutType, TableRow, TextRun, VerticalAlign, WidthType } from 'docx';
import type { FormDraft } from './company-form';

const edge = {style:BorderStyle.SINGLE,size:5,color:'595959'};
const none = {style:BorderStyle.NIL,size:0,color:'FFFFFF'};
function borders(line:typeof edge | typeof none) {
  return {top:line,bottom:line,left:line,right:line,insideHorizontal:line,insideVertical:line};
}
const para=(text:string,size=21,bold=false,alignment:typeof AlignmentType[keyof typeof AlignmentType]=AlignmentType.LEFT) =>
  new Paragraph({alignment,spacing:{before:0,after:0},children:[new TextRun({text,font:'宋体',size,bold,color:'191919'})]});
function picture(data:Buffer,width:number,height:number) {
  return new Paragraph({alignment:AlignmentType.CENTER,spacing:{after:0},children:[new ImageRun({type:'png',data,transformation:{width:Math.round(width),height:Math.round(height)}})]});
}
function display(cell:ExcelJS.Cell) {
  const v=cell.value;
  const raw=(v && typeof v==='object' && ('formula' in v || 'sharedFormula' in v))?cell.result:v;
  if(raw===undefined||raw===null || (typeof raw==='object' && !(raw instanceof Date))) return '';
  if(typeof raw==='number' && cell.numFmt?.includes('0.00')) return raw.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
  return String(raw);
}
export async function formWord(bytes:Buffer,form:FormDraft) {
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  const sheet=book.worksheets[0], landscape=sheet.pageSetup.orientation==='landscape';
  const width=landscape?15118:10384, margin=760, count=sheet.columnCount;
  const weights=Array.from({length:count},(_,i)=>sheet.getColumn(i+1).width||12);
  const total=weights.reduce((a,b)=>a+b,0);
  const widths=weights.map(v=>Math.floor(width*v/total));
  widths[count-1]+=width-widths.reduce((a,b)=>a+b,0);
  const headerText=[para(form.company.name||'公司名称',29,true,AlignmentType.CENTER),para(form.title,27,true,AlignmentType.CENTER)];
  const header=form.company.logo?new Table({width:{size:width,type:WidthType.DXA},layout:TableLayoutType.FIXED,columnWidths:[1600,width-3200,1600],borders:borders(none),rows:[
    new TableRow({children:[[picture(Buffer.from(form.company.logo.split(',')[1],'base64'),92,31)],headerText,[para('')]].map((children,i)=>new TableCell({width:{size:i===1?width-3200:1600,type:WidthType.DXA},verticalAlign:VerticalAlign.CENTER,children}))})
  ]}):undefined;

  const merges=new Map<string,{bottom:number;right:number}>();
  const covered=new Set<string>();
  for(const range of sheet.model.merges||[]) {
    const [a,b]=range.split(':').map(address=>sheet.getCell(address));
    const top=Number(a.row),left=Number(a.col),bottom=Number(b.row),right=Number(b.col);
    merges.set(a.address,{bottom,right});
    for(let r=top;r<=bottom;r++) for(let col=left;col<=right;col++) if(r!==top||col!==left) covered.add(sheet.getCell(r,col).address);
  }
  const images=new Map<string,Buffer>();
  for(const image of sheet.getImages()) {
    const tl=image.range.tl;
    if(tl.nativeRow<2) continue;
    const media=book.getImage(Number(image.imageId));
    if(media.buffer) images.set(sheet.getCell(tl.nativeRow+1,tl.nativeCol+1).master.address,Buffer.from(media.buffer));
  }
  const rows:TableRow[]=[];
  for(let r=3;r<=sheet.rowCount;r++) {
    const cells:TableCell[]=[];
    for(let col=1;col<=count;col++) {
      const cell=sheet.getCell(r,col);
      if(covered.has(cell.address)) continue;
      const m=merges.get(cell.address),right=m?.right??col,span=m?m.bottom-r+1:1;
      const w=widths.slice(col-1,right).reduce((a,b)=>a+b,0);
      const text=display(cell), buf=images.get(cell.address);
      const align=cell.alignment?.horizontal==='center'?AlignmentType.CENTER:cell.alignment?.horizontal==='right'?AlignmentType.RIGHT:AlignmentType.LEFT;
      const block=text.split('\n').map(line=>para(line,(cell.font?.size||10.5)*2,!!cell.font?.bold,align));
      const imageWidth=Math.min(130,(w-160)/15);
      cells.push(new TableCell({width:{size:w,type:WidthType.DXA},columnSpan:right-col+1,rowSpan:span,verticalAlign:VerticalAlign.CENTER,
        children:buf?[picture(buf,imageWidth,imageWidth/3),...(text?block:[])]:block}));
    }
    rows.push(new TableRow({cantSplit:true,height:{value:Math.round((sheet.getRow(r).height||25)*18),rule:HeightRule.ATLEAST},children:cells}));
  }
  const body=new Table({width:{size:width,type:WidthType.DXA},columnWidths:widths,layout:TableLayoutType.FIXED,borders:borders(edge),
    margins:{top:36,bottom:36,left:66,right:66},rows});
  const doc=new Document({creator:'Vektor',title:form.title,sections:[{properties:{page:{size:{width:11906,height:16838,orientation:landscape?PageOrientation.LANDSCAPE:PageOrientation.PORTRAIT},margin:{top:margin,bottom:margin,left:margin,right:margin}}},children:[
    ...(header?[header]:headerText),new Paragraph({spacing:{before:0,after:0,line:100},text:''}),body,
  ]}]});
  return Packer.toBuffer(doc);
}
