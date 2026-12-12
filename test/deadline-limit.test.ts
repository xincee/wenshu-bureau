import {expect,it} from 'vitest';
import {Store} from '../src/core/store';
import {createProject,deleteProject} from '../src/core/projects';
import {deadlineLimit,deadlineScope,budgetLimit} from '../src/core/budget-limit';
import {deadlineStatus,validDeadline} from '../src/core/date-change';
import {WASM} from './helpers';

const change={before:'2026年12月30日',after:'2027年1月2日',days:3};
it('区分计划跨线、持续、当天和回落',()=>{
  expect(deadlineStatus(change,'2026-12-30')?.excess).toBe('3 个自然日');
  expect(deadlineStatus(change,'2026-12-29')?.label).toBe('计划仍晚于期限');
  expect(deadlineStatus(change,'2027-01-02')?.over).toBe(false);
  expect(deadlineStatus(change,'2027-01-03')?.label).toBe('计划在期限内');
  expect(deadlineStatus({...change,after:change.before,before:change.after,days:-3},'2027-01-01')?.label).toBe('计划已回到期限内');
  expect(validDeadline('2028-02-29')).toBe(true);
  expect(validDeadline('2027-02-29')).toBe(false);
});
it('按卡片与事项识别，不随日期变化',()=>{
  const key=deadlineScope('a','甲交付日2026-12-30');
  expect(key).toBeTruthy();
  expect(deadlineScope('a','甲交付日2027-01-02')).toBe(key);
  expect(deadlineScope('a','甲发货日2027-01-02')).not.toBe(key);
  expect(deadlineScope('b','甲交付日2027-01-02')).not.toBe(key);
});
it('隔离项目和金额规则，删除时清除',async()=>{
  const db=await Store.open(null,WASM);
  const a=createProject(db,'甲').id,b=createProject(db,'乙').id;
  const key=deadlineScope('a','甲交付日2026-12-30')!;
  deadlineLimit(db,a,key,{limit:'2027-01-01'});
  expect(deadlineLimit(db,a,key).limit).toBe('2027-01-01');
  expect(deadlineLimit(db,b,key).limit).toBeNull();
  expect(budgetLimit(db,a,key).limit).toBeNull();
  expect(()=>deadlineLimit(db,a,key,{limit:'2027-02-29'})).toThrow();
  deleteProject(db,a);
  expect(db.getKv('deadline.limit.'+a+'.'+key)).toBeUndefined();
});
