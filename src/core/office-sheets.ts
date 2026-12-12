import ExcelJS from 'exceljs';
import {readFile,stat} from 'node:fs/promises';
import {parseSpreadsheetPreview} from './content';
import {getBoard} from './projects';
import type {Store} from './store';
import type {Table} from './attendance-import';

export async function readTables(bytes:Uint8Array,ext:string):Promise<Table[]>{
  const limit='请精简表格，每表最多 5000 行、64 列，工作簿最多 20000 行';
  if(bytes.length>8*1024*1024) throw Error('请选用 8 MB 以内的表格');
  if(ext==='csv'||ext==='tsv'){
    const result=parseSpreadsheetPreview(bytes,ext,5001,64,true);
    if(result.truncated||result.sheets[0].rows.length>5000) throw Error(limit);
    return result.sheets.map(s=>({name:s.name,rows:s.rows.map((values,i)=>({line:i+1,values}))}));
  }
  if(!['xlsx','xlsm'].includes(ext)) throw Error('仅支持 xlsx、xlsm、csv 和 tsv');
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  let count=0;
  return book.worksheets.filter(sheet=>sheet.state==='visible').map(sheet=>{
    if(sheet.rowCount>5000||sheet.columnCount>64||(count+=sheet.rowCount)>20000) throw Error(limit);
    const rows:Table['rows']=[];
    sheet.eachRow((row,line)=>{
      if(row.hidden) return;
      const values=Array.from({length:row.cellCount},(_,index)=>{
        const cell=row.getCell(index+1);
        const v=cell.value;
        if(sheet.getColumn(index+1).hidden || cell.isMerged || cell.formula) return null;
        if(v===null || v===undefined) return '';
        if(typeof v==='string') return v;
        if(v instanceof Date) return v.toISOString().slice(0,19);
        if(typeof v==='number' && Math.abs(v)<1e15){
          if(cell.numFmt?.includes('%')){
            const rate=Number((v*100).toFixed(4));
            return Math.abs(rate-v*100)<1e-9?String(rate)+'%':null;
          }
          if(/^0{2,32}$/.test(cell.numFmt) && Number.isInteger(v)) return String(v).padStart(cell.numFmt.length,'0');
          if(/(?:h+:m|m+:s)/i.test(cell.numFmt) && v>=0 && v<1){
            const mins=Math.floor(v*1440+1e-7);
            return String(Math.floor(mins/60)).padStart(2,'0')+':'+String(mins%60).padStart(2,'0');
          }
          return String(v);
        }
        return null;
      });
      rows.push({line,values});
    });
    return {name:sheet.name,rows};
  }).filter(t=>t.rows.length);
}
export async function officeSheets(store:Store,project:number,fileId:number){
  if(!Number.isSafeInteger(project)||!Number.isSafeInteger(fileId)||
    !getBoard(store,project).items.some(i=>i.type==='file' && i.fileId===fileId)) throw Error('请先将表格加入当前看板');
  const file=store.getFile(fileId);
  if(!file || !['xlsx','xlsm','tsv','csv'].includes(file.ext)) throw Error('请选择可用的表格文件');
  if((await stat(file.path)).size>8*1024*1024) throw Error('请选用 8 MB 以内的表格');
  return readTables(await readFile(file.path),file.ext);
}
