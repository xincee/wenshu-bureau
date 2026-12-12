import {useEffect,useMemo,useState} from 'react';
import {api} from './api';
import {ymd} from '../core/calendar';
import {pendingDeadlines,deadlineNotice} from '../core/risk-deadlines';
import type {BoardItem} from '../core/projects';

export type Notices=Map<string,NonNullable<ReturnType<typeof deadlineNotice>>>;

export function useRiskDeadlines(project:number,items:BoardItem[],stale:ReadonlyMap<string,boolean>,paused:boolean) {
  const key=useMemo(()=>JSON.stringify([project,paused?[]:pendingDeadlines(items,stale)]),[project,items,stale,paused]);
  const [data,setData]=useState<{key:string;notices:Notices}>();
  useEffect(()=>{
    const [,tasks]=JSON.parse(key) as [number,ReturnType<typeof pendingDeadlines>];
    if (!tasks.length) return;
    let active=true,day='';
    async function refresh() {
      day=ymd();
      const scopes=new Set(tasks.flatMap(t=>t.scopes));
      const values=new Map<string,string|null>();
      await Promise.all([...scopes].map(async scope=>{
        try {values.set(scope,(await api.projectDeadlineLimit(project,scope)).limit);}
        catch {values.set(scope,null);}
      }));
      if (!active) return;
      const notices:Notices=new Map();
      for(const task of tasks) {
        const notice=deadlineNotice(day,task.scopes.map(scope=>values.get(scope)??null));
        if (notice) notices.set(task.id,notice);
      }
      setData({key,notices});
    }
    void refresh();
    const tick=window.setInterval(()=>{if (ymd()!==day) void refresh();},60000);
    return ()=>{active=false;window.clearInterval(tick);};
  },[key,project]);
  return data?.key===key?data.notices:new Map() as Notices;
}
