import {expect,it} from 'vitest';
import {rmbUpper} from '../src/core/rmb';
import {isPayment,localForm,paymentRoles} from '../src/core/company-form';
import {archiveForm,signPayment} from '../src/core/form-archive';
import {Store} from '../src/core/store';
import {tmpDir,WASM} from './helpers';
import ExcelJS from 'exceljs';
import fs from 'node:fs';
import {unzipSync,strFromU8} from 'fflate';
const company={name:'样例公司',logo:''};
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
it.each([
  [0,'零元整'],[10,'壹拾元整'],[10.075,'壹拾元零捌分'],[110.5,'壹佰壹拾元伍角整'],[1001.05,'壹仟零壹元零伍分'],
  [100010001,'壹亿零壹万零壹元整'],[100001000,'壹亿零壹仟元整'],[10001000,'壹仟万壹仟元整'],[-.01,'负零元壹分'],
])('converts %s to %s',(n,s)=>{expect(rmbUpper(Number(n))).toBe('人民币'+s);});
it('keeps current, previous, and payable amounts separate, and merges concurrent role signatures',async()=>{
  const form=localForm('付款申请单，币别：人民币，应付总金额：12,305.56，前期累计已付金额：3000，本次付款金额：5100.05，银行账号：00110',company,'doc');
  expect(isPayment(form)).toBe(true);
  expect(form.rows).toEqual([['5100.05']]);
  expect(form.values[form.fields.indexOf('应付总金额')]).toBe('12305.56');
  expect(form.values[form.fields.indexOf('银行账号')]).toBe('00110');
  const store=await Store.open(null,WASM),root=tmpDir();
  try{
    const draft=await archiveForm(store,root,form,'草稿');
    const [,signed]=await Promise.all(['经办人','会计'].map(role=>signPayment(store,root,draft.entry.key,role as typeof paymentRoles[number],role,image)));
    expect(signed.form.approvals).toHaveLength(2);
    const parts=unzipSync(fs.readFileSync(signed.entry.wordFile!));
    const xml=strFromU8(parts['word/document.xml']);
    expect(xml).toContain('人民币伍仟壹佰元零伍分');
    expect(xml).toContain('00110');
    for(const role of paymentRoles)expect(xml).toContain(role);
    expect(xml).toContain('w:vMerge');
    expect(xml.match(/<w:drawing>/g)).toHaveLength(2);
    await expect(signPayment(store,root,draft.entry.key,'经办人','重复',image)).rejects.toThrow();
    const book=new ExcelJS.Workbook();await book.xlsx.readFile(signed.entry.file);
    const ws=book.worksheets[0];
    expect(ws.getCell('K9').value).toBe(5100.05);
    expect(ws.getCell('C9').result).toBe('人民币伍仟壹佰元零伍分');
    expect(ws.getImages()).toHaveLength(2);
    expect(ws.getCell('E6').value).toBe('00110');
    expect(ws.pageSetup.printArea).toBe('A1:L14');
    const blank=await archiveForm(store,root,signed.form,'手写空表');
    await book.xlsx.readFile(blank.entry.file);
    expect(book.worksheets[0].getImages()).toHaveLength(0);
  }finally{store.close();}
});
