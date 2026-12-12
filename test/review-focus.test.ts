import {expect,it} from 'vitest';
import {Store} from '../src/core/store';
import {createProject,deleteProject} from '../src/core/projects';
import {projectReviewFocus} from '../src/core/review-focus';
import {compareReview,reviewPriority,budgetPriority} from '../src/core/schedule-priority';
import {WASM} from './helpers';

it('偏好只影响同级事项，越线仍然优先',()=>{
  const late={kind:'schedule' as const,...reviewPriority(true,'selected')};
  const over={kind:'budget' as const,...budgetPriority(['over'])};
  const plan={kind:'schedule' as const,...reviewPriority(false,'selected')};
  const budget={kind:'budget' as const,...budgetPriority(['within'])};
  expect(compareReview(late,over,'balanced')).toBeLessThan(0);
  expect(compareReview(late,over,'budget')).toBeGreaterThan(0);
  expect(compareReview(late,over,'schedule')).toBeLessThan(0);
  expect(compareReview(plan,over,'schedule')).toBeGreaterThan(0);
  expect(compareReview(late,budget,'budget')).toBeLessThan(0);
});
it('读写隔离、恢复默认值、归档只读和删除清理',async()=>{
  const db=await Store.open(null,WASM);
  const a=createProject(db,'甲').id,b=createProject(db,'乙').id;
  projectReviewFocus(db,a,'budget');
  expect(projectReviewFocus(db,a).focus).toBe('budget');
  expect(projectReviewFocus(db,b).focus).toBe('balanced');
  expect(()=>projectReviewFocus(db,a,'invalid' as never)).toThrow();
  projectReviewFocus(db,a,'balanced');
  expect(db.getKv('review.focus.'+a)).toBeUndefined();
  projectReviewFocus(db,a,'schedule');
  db.run("UPDATE projects SET status='archived' WHERE id=?",[a]);
  expect(projectReviewFocus(db,a)).toEqual({focus:'schedule',editable:false});
  expect(()=>projectReviewFocus(db,a,'budget')).toThrow();
  deleteProject(db,a);
  expect(db.getKv('review.focus.'+a)).toBeUndefined();
});
