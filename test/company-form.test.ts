import path from 'node:path';
import fs from 'node:fs';
import ExcelJS from 'exceljs';
import {it,expect} from 'vitest';
import {Store} from '../src/core/store';
import {formCatalog,localForm,modelForm,newForm} from '../src/core/company-form';
import {archiveForm,listFormEntries} from '../src/core/form-archive';
import {tmpDir,WASM} from './helpers';
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const company={name:'测试公司',logo:png};
it('fills expense rows from the source and respects an explicit template',()=>{
  const f=localForm('费用报销，申请人：林青，出租车费 86 元，快递费 24 元。',company,'example');
  expect(f.values[0]).toBe('林青');
  expect(f.rows.map(row=>[row[0],row.at(-1)])).toEqual([['出租车费','86'],['快递费','24']]);
  expect(localForm('采购合同',company,'test','付款申请单').title).toBe('付款申请单');
});
it('accepts a new model-designed template and preserves account numbers as text',()=>{
  const form=modelForm(JSON.stringify({title:'机房巡检记录', fields:['工号'],values:['0017'],columns:['检查项','结果'],rows:[['温度','正常']]}),company,'id');
  expect(form.values[0]).toBe('0017');
  expect(form.rows[0][1]).toBe('正常');
});
it('archives signed, draft and handwriting copies independently; retries preserve the same snapshot',async()=>{
  const root=tmpDir(),store=await Store.open(path.join(root,'forms.db'),WASM);
  try {
    const f=newForm(formCatalog[0],company,'req-1');
    f.rows=[['螺丝','M6','10','2.50','']];
    const draft=await archiveForm(store,root,f,'草稿');
    const signed=await archiveForm(store,root,{...f,signature:png,signer:'签字测试'},'已签字');
    expect((await archiveForm(store,root,signed.form,'已签字')).entry.key).toBe(signed.entry.key);
    const blank=await archiveForm(store,root,signed.form,'手写空表');
    expect(listFormEntries(store)).toHaveLength(3);
    for (const [rec,count] of [[draft,1],[signed,2],[blank,1]] as const) {
      expect(fs.existsSync(rec.entry.file)).toBe(true);
      const book=new ExcelJS.Workbook(); await book.xlsx.readFile(rec.entry.file);
      const sheet=book.worksheets[0];
      expect(sheet.pageSetup.fitToWidth).toBe(1);
      expect(sheet.getImages()).toHaveLength(count);
      const cells:string[]=[];
      sheet.eachRow(row=>row.eachCell(c=>cells.push(c.formula||c.text)));
      expect(cells.some(x=>x.includes('SUM('))).toBe(true);
      expect(cells.includes('螺丝')).toBe(rec!==blank);
      expect(cells.includes('审批人　签字测试')).toBe(rec===signed);
    }
  } finally {store.close();}
});
