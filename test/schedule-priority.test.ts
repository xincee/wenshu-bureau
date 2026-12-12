import {expect,it} from 'vitest';
import {reviewPriority,reviewSignal} from '../src/core/schedule-priority';

it('用户期限优先，同为超期时先复核选用文件改期',()=>{
  const rank=(late:boolean,selected:boolean)=>reviewPriority(late,selected?'selected':'other').rank;
  expect(rank(true,false)).toBeLessThan(rank(false,true));
  expect(rank(true,true)).toBeLessThan(rank(true,false));
  expect(reviewPriority(true,'selected').reason).toContain('上次选用');
  expect(reviewPriority(false,'same').rank).toBeLessThan(reviewPriority(false,'decided').rank);
});
it('按选用文件的身份区分变动和依据不足',()=>{
  const state={record:{file:1},stale:true};
  expect(reviewSignal({...state,dates:{}})).toBe('unknown');
  expect(reviewSignal({...state,dates:{1:'unknown',2:'same'}})).toBe('unknown');
  expect(reviewSignal({...state,dates:{1:'same',2:'changed'}})).toBe('other');
  expect(reviewSignal({...state,dates:{1:'changed',2:'changed'}})).toBe('selected');
  expect(reviewSignal({...state,dates:{1:'same'}})).toBe('same');
  expect(reviewSignal({...state,dates:{},record:null})).toBe('open');
});

import {budgetPriority} from '../src/core/schedule-priority';
it('两类自定义阈值均先于一般分歧，越线且改期排在单纯超限之前',()=>{
  const over=budgetPriority(['within','over']);
  expect(over.reason).toBe('预算超过上限');
  expect(over.rank).toBeLessThan(reviewPriority(false,'selected').rank);
  expect(reviewPriority(true,'other').rank).toBeLessThan(over.rank);
  expect(budgetPriority(['unknown','over'])).toEqual(over);
  expect(budgetPriority(['unknown']).rank).toBeLessThan(budgetPriority(['within']).rank);
});
