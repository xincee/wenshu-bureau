import React,{useState} from 'react';
import type {ColumnConflict,ColumnResolution} from '../../src/core/intake-columns';

export function ColumnChoice({fields,busy,apply}:{fields:ColumnConflict[];busy:boolean;apply:(choices:ColumnResolution[])=>void}){
 const [choices,set]=useState<Record<string,number>>({});
 const ready=fields.every(f=>f.choices.some(c=>c.index===choices[f.id]));
 return <div className="ws-columns" data-testid="intake-columns">
  <strong>有多列可以对应同一个字段</strong>
  <small>每项只选一列，应用到当前工作表的所有行。样例取自本机原表，选择不会修改原件。</small>
  {fields.map(f=><fieldset key={f.id} disabled={busy}>
   <legend>{f.sheet} · {f.label}</legend>
   {f.choices.map(c=><label key={c.index} data-chosen={choices[f.id]===c.index||undefined}>
    <input type="radio" name={'column-'+f.id} checked={choices[f.id]===c.index}
     aria-label={f.sheet+' '+f.label+' '+c.address}
     onChange={()=>set(old=>({...old,[f.id]:c.index}))}/>
    <span><b>{c.address}</b>　{c.label}</span>
    <small>{c.examples.length?c.examples.join('　·　'):'本列没有样例'}</small>
   </label>)}
  </fieldset>)}
  <button type="button" className="btn btn-primary" disabled={!ready||busy}
   onClick={()=>apply(fields.map(q=>({id:q.id,index:choices[q.id]})))}>按所选列重新识别</button>
 </div>;
}
