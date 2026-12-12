import {expect,it} from 'vitest';
import {Store} from '../src/core/store';
import {createProject,deleteProject} from '../src/core/projects';
import {scheduleDecision} from '../src/core/schedule-decision';
import {WASM} from './helpers';

const files=[1,2].map(id=>({id,card:'c'+id,revision:1}));
const scope={files,issue:'a'.repeat(64)};
const choice={file:2,reason:'  客户书面确认  '};
const ok=()=>true;
it('保留文件选择，隔离不同事项、来源组合和项目，版本变化需重审',async()=>{
  const db=await Store.open(null,WASM);
  const id=createProject(db,'甲').id,other=createProject(db,'乙').id;
  const start=scheduleDecision(db,id,scope,ok);
  const saved=scheduleDecision(db,id,scope,ok,{expected:start.token,choice});
  expect(saved.record?.reason).toBe('客户书面确认');
  expect(scheduleDecision(db,id,{...scope,files:[...files].reverse()},ok)).toEqual(saved);
  expect(scheduleDecision(db,other,scope,ok).record).toBeNull();
  expect(scheduleDecision(db,id,{...scope,issue:'b'.repeat(64)},ok).record).toBeNull();
  expect(scheduleDecision(db,id,{...scope,files:[...files,{id:3,card:'c3',revision:1}]},ok).record).toBeNull();
  const updated={...scope,files:[{...files[0],revision:2},files[1]]};
  expect(scheduleDecision(db,id,updated,ok).stale).toBe(true);
  expect(scheduleDecision(db,id,updated,ok).changed).toEqual([1]);
  expect(scheduleDecision(db,id,{...scope,files:files.map(f=>({...f,revision:2})).reverse()},ok).changed).toEqual([1,2]);
  expect(()=>scheduleDecision(db,id,scope,ok,{expected:start.token,choice:null})).toThrow();
  expect(scheduleDecision(db,id,updated,ok,{expected:saved.token,choice:null}).record).toBeNull();
  scheduleDecision(db,id,scope,ok,{expected:start.token,choice});
  deleteProject(db,id);
  expect(db.all("SELECT k FROM kv WHERE k GLOB 'schedule.choice.*'")).toHaveLength(0);
});
it('无效文件、过期版本、无理由及只读项目均拒绝写入',async()=>{
  const db=await Store.open(null,WASM);
  const id=createProject(db,'甲').id;
  const expected=scheduleDecision(db,id,scope,ok).token;
  for(const bad of [{...choice,file:3},{...choice,reason:' '},{...choice,reason:'字'.repeat(301)}])
    expect(()=>scheduleDecision(db,id,scope,ok,{expected,choice:bad})).toThrow();
  expect(()=>scheduleDecision(db,id,scope,f=>f.id!==2,{expected,choice})).toThrow();
  expect(()=>scheduleDecision(db,id,{...scope,files:[files[0],files[0]]},ok)).toThrow();
  db.run("UPDATE projects SET status='archived' WHERE id=?",[id]);
  expect(()=>scheduleDecision(db,id,scope,ok,{expected,choice})).toThrow();
});
