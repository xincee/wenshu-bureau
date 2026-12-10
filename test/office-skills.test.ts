import {expect,it,vi} from 'vitest';
import {localForm} from '../src/core/company-form';
import {decisionReport,localSkill,type SkillInput} from '../src/core/office-skills';
import {callOfficeSkill} from '../src/core/office-tool-call';
const base:SkillInput={skill:'auto',instruction:'制作采购请购单',source:'',company:'',direction:'收票',projectId:0,files:[]};
const response=(message:unknown)=>new Response(JSON.stringify({choices:[{message}]}));

it('makes a purchase table locally across two tables and retains long text IDs in custom forms',()=>{
  const source='采购请购单\n物品名称\t数量\t单价\n轮盖\t2\t20\n\n物品名称\t数量\t单价\n螺丝\t16\t3';
  expect(localForm(source,{name:'',logo:''},'id').rows).toEqual([['轮盖','','2','20',''],['螺丝','','16','3','']]);
  const custom=localForm('样品登记表\n样品编号\t客户\n000123450012345678\t远航',{name:'',logo:''},'id');
  expect(custom.columns).toEqual(['样品编号','客户']);expect(custom.rows[0][0]).toBe('000123450012345678');
});
it('orders explicit assumptions, keeps unknown levels visible, and separates missing decision data',()=>{
  const report=decisionReport('问题：选择交付方案\n方案甲：报价200，交期15天\n假设：需求平稳\n假设：产能足够，影响高，风险高');
  expect(report).toContain('质量 待补');expect(report.indexOf('产能足够')).toBeLessThan(report.indexOf('需求平稳'));
  expect(report).toContain('风险：待评估');expect(report).toContain('排产承诺');
  expect(localSkill({...base,instruction:'发票归档'})).toBe('archive_invoices');
});
it('dispatches a native model tool once, acknowledges the actual outcome, and excludes raw source and paths',async()=>{
  const requests:any[]=[];
  const cb=vi.fn(async()=>({title:'表单已生成',summary:'已归档',formKey:'secret-key'}));
  const fetchImpl=async(_u:string,o:{body:string})=>{requests.push(JSON.parse(o.body));return requests.length===1?
    response({role:'assistant',tool_calls:[{id:'call1',type:'function',function:{name:'create_form',arguments:'{}'}}]}):new Response('error',{status:500});};
  const result=await callOfficeSkill({...base,source:'secret body',files:[{path:'secret-path',ocr:'private OCR'}]}, {baseUrl:'http://localhost',model:'test',fetchImpl},3000,cb);
  expect(cb).toHaveBeenCalledTimes(1);expect(result.formKey).toBe('secret-key');expect(requests[1].messages.at(-1)).toMatchObject({role:'tool',tool_call_id:'call1'});
  expect(JSON.stringify(requests)).not.toMatch(/secret|private OCR/);
});
it('rejects invented file arguments before writing anything',async()=>{
  const run=vi.fn();
  const fetchImpl=async()=>response({role:'assistant',tool_calls:[{id:'1',type:'function',function:{name:'archive_invoices',arguments:'{"path":"other"}'}}]});
  await expect(callOfficeSkill({...base,files:[{path:'ok',ocr:''}]},{baseUrl:'x',model:'x',fetchImpl},3000,run)).rejects.toThrow();
  expect(run).not.toHaveBeenCalled();
});
