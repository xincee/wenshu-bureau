import type ExcelJS from 'exceljs';
import { financialDigits, placeUnits, rmbLimitMessage, rmbUpper } from './rmb';

// Use ordinary arithmetic and text functions so recalculation does not depend on Excel's locale.
function excelGroup(cell:string) {
  return [3,2,1,0].map(p=>{
    const d='MOD(INT('+cell+'/'+10**p+'),10)';
    const zero='IF(AND('+cell+'>='+10**(p+1)+',MOD(INT('+cell+'/'+10**(p+1)+'),10)=0),"零","")';
    return 'IF('+d+'=0,"",'+zero+'&MID("'+financialDigits+'",'+d+'+1,1)&"'+placeUnits[p]+'")';
  }).join('&');
}
export function writeUpper(book:ExcelJS.Workbook, target:ExcelJS.Cell, amount:ExcelJS.Cell, cached:number|undefined, currency?:ExcelJS.Cell) {
  const helper=book.getWorksheet('金额换算') || book.addWorksheet('金额换算',{state:'veryHidden'});
  const row=helper.rowCount+1;
  const ref=(col:string)=>col+row;
  const source="'"+amount.worksheet.name+"'!"+amount.address;
  const formula=(col:string,value:string)=>{helper.getCell(ref(col)).value={formula:value};};
  formula('A','IF(ISNUMBER('+source+'),'+source+',"")');
  const a=ref('A'),b=ref('B'),c=ref('C'),d=ref('D'),e=ref('E'),j=ref('I'),f=ref('J');
  formula('B','IF(ISNUMBER('+a+'),ROUND(ABS('+a+')*100,0),0)');
  formula('C','INT('+b+'/10000000000)'); formula('D','MOD(INT('+b+'/1000000),10000)'); formula('E','MOD(INT('+b+'/100),10000)');
  formula('F',excelGroup(c));formula('G',excelGroup(d));formula('H',excelGroup(e));
  formula('I','MOD(INT('+b+'/10),10)');formula('J','MOD('+b+',10)');
  const groups='IF('+c+'>0,'+ref('F')+'&"亿","")&IF('+d+'>0,IF(AND('+c+'>0,'+d+'<1000),"零","")&'+ref('G')+'&"万","")&IF('+e+'>0,IF(AND('+b+'>=1000000,OR('+e+'<1000,'+d+'=0)),"零","")&'+ref('H')+',"")';
  const fraction='IF('+j+'>0,MID("'+financialDigits+'",'+j+'+1,1)&"角",IF(AND('+f+'>0,'+b+'>=100),"零",""))&IF('+f+'>0,MID("'+financialDigits+'",'+f+'+1,1)&"分","整")';
  formula('K','IF(NOT(ISNUMBER('+a+')),"",IF('+b+'>=1E14,"'+rmbLimitMessage+'","人民币"&IF(AND('+a+'<0,'+b+'>0),"负","")&IF('+b+'<100,"零",'+groups+')&"元"&'+fraction+'))');
  let value="'金额换算'!"+ref('K');
  if(currency) {
    const cur='UPPER(TRIM('+currency.address+'))';
    value='IF(OR('+['人民币','人民币元','CNY','RMB','元','¥','￥'].map(v=>cur+'="'+v+'"').join(',')+'),'+value+',"")';
  }
  target.value={formula:value,result:cached===undefined?'':rmbUpper(cached)};
}
