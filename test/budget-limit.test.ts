import {expect,it} from 'vitest';
import {Store} from '../src/core/store';
import {createProject,deleteProject} from '../src/core/projects';
import {budgetLimit,limitScope,budgetStatus,validLimit} from '../src/core/budget-limit';
import {noteMetricChange} from '../src/core/analysis-metrics';
import {WASM} from './helpers';

function change(subject='甲',unit='万元',from='15',to='16.25'){
  const quote=subject+'预算'+from+unit;
  return noteMetricChange({text:'[便签]\n'+quote},subject+'预算'+to+unit,quote)!;
}
it('区分跨越、持续、等于上限和回落，保留十进制精度',()=>{
  expect(budgetStatus(change(),'16')).toEqual({label:'本次超出上限',over:true,excess:'0.25万元'});
  expect(budgetStatus(change(),'15')?.label).toBe('本次超出上限');
  expect(budgetStatus(change(),'14')?.label).toBe('仍超出上限');
  expect(budgetStatus(change(),'16.25')?.label).toBe('已达上限');
  expect(budgetStatus(change(),'17')?.label).toBe('上限内');
  expect(budgetStatus(change('甲','元','5','3'),'3')?.label).toBe('已回到上限内');
  expect(budgetStatus(change('甲','元','0','0.0001'),'0')?.excess).toBe('0.0001元');
  expect(budgetStatus(change('甲','元','9007199254740992','9007199254740993'),'9007199254740992')?.excess).toBe('1元');
});
it('限制输入和提醒范围',()=>{
  for(const value of ['','-1','1e3','1.','NaN','1,000','1'.repeat(25)]) expect(validLimit(value)).toBe(false);
  const key=limitScope('a',change());
  expect(limitScope('b',change())).not.toBe(key);
  expect(limitScope('a',change('乙'))).not.toBe(key);
  expect(limitScope('a',change('甲','元'))).not.toBe(key);
  expect(limitScope('a',change('甲港币'))).not.toBe(key);
  expect(limitScope('a',change('甲','件'))).toBeUndefined();
  expect(limitScope('a',change('今年'))).toBeUndefined();
});
it('按项目持久化规则，移除及删除项目时清除',async()=>{
  const db=await Store.open(null,WASM);
  const a=createProject(db,'甲').id,b=createProject(db,'乙').id;
  const scope=limitScope('c',change())!;
  budgetLimit(db,a,scope,{limit:'16'});
  expect(budgetLimit(db,a,scope).limit).toBe('16');
  expect(budgetLimit(db,b,scope).limit).toBeNull();
  expect(()=>budgetLimit(db,a,scope,{limit:'-1'})).toThrow();
  budgetLimit(db,a,scope,{limit:null});
  expect(budgetLimit(db,a,scope).limit).toBeNull();
  budgetLimit(db,a,scope,{limit:'0'});
  deleteProject(db,a);
  expect(db.getKv('budget.limit.'+a+'.'+scope)).toBeUndefined();
});

import {planLimitScope,planBudgetStatus} from '../src/core/budget-limit';
it('跨文件上限沿用相同口径，单份预算不推断变化方向',()=>{
  const plan={unit:'万元',amount:'16.25',subject:'甲'};
  expect(planLimitScope('c',plan)).toBe(limitScope('c',change()));
  expect(planLimitScope('c',{...plan,subject:'甲含税'})).toBe(limitScope('c',change('甲含税')));
  expect(planLimitScope('c',{...plan,unit:'元'})).not.toBe(planLimitScope('c',plan));
  expect(planBudgetStatus(plan,'16')).toEqual({over:true,label:'预算超出上限',excess:'0.25万元'});
  expect(planBudgetStatus(plan,'16.25')?.label).toBe('预算已达上限');
  expect(planBudgetStatus(plan,'17')?.label).toBe('预算在上限内');
});
