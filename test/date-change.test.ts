import {expect,it} from 'vitest';
import {noteDateChange} from '../src/core/date-change';

const change=(old:string,current:string,quote=old,truncated=false)=>
  noteDateChange({text:'[便签]\n'+old,truncated},current,quote);

it.each([
  ['甲交付日为2026年6月12日','甲交付日为2026年6月19日',7],
  ['甲发货日：2026-12-30','甲发货日：2027-01-02',3],
  ['项目A截止日期2024年3月1日','项目A截止日期2024年2月28日',-2],
  ['乙计划于2026-03-07交货','乙计划于2026-03-09交货',2],
  ['订单1交期为2026年11月1日','订单1交期为2026-10-31',-1],
  ['材料提交截止日2028年2月29日','材料提交截止日2028年3月1日',1],
] as const)('按自然日核对 %s', (old,now,days)=>expect(change(old,now)?.days).toBe(days));

it('按文本位置区分同日不同主体和日期顺序颠倒',()=>{
  const old='甲交付日2026-12-30。乙发货日2026-12-30。';
  const now='甲交付日2027-01-02。乙发货日2026-12-28。';
  expect(change(old,now,'甲交付日2026-12-30')).toMatchObject({days:3,before:'2026-12-30',after:'2027-01-02'});
  expect(change(old,now,'乙发货日2026-12-30')?.days).toBe(-2);
  expect(change(old,now,'2026-12-30')).toBeUndefined();
});

it.each(['甲交付日6月12日','甲交付日明天','甲交付日2026-02-29','交付日2026-06-12','甲交付日不是2026-06-12',
  '甲已于2026-06-12交货','甲计划于2026-06-12前交货','甲交付日2026-06-12至2026-06-15',
  '甲交付日2026-06-12？','甲取消发货日2026-06-12','甲交付日2026-06-12，待确认','甲交付日2026-06-12 15:30',
  '甲截止日2026-06-12或另行通知','甲可能于2026-06-12发货','甲交付日2026-06-12。甲交付日2026-06-13',
])('模糊日期或不确定状态不生成变化 %s',old=>{
  const now=old.replace('06-12','06-19').replace('6月12日','6月19日').replace('明天','后天').replace('02-29','03-01');
  expect(change(old,now,old.split('。')[0])).toBeUndefined();
});

it('拒绝截断、主体改变、假日期、非完整引文和仅格式变化',()=>{
  const old='甲交付日2026-06-12';
  for(const now of ['乙交付日2026-06-13','甲交付日2026-02-29','甲交付日2026年6月12日','甲发货日2026-06-13'])
    expect(change(old,now)).toBeUndefined();
  expect(change(old,'甲交付日2026-06-13','交付日2026-06-12')).toBeUndefined();
  expect(change(old,'甲交付日2026-06-13',old,true)).toBeUndefined();
});
