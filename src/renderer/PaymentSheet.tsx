import React from 'react';
import {isYuan, numberValue, paymentNote, companyRoles, roleWidth, type FormDraft, type PaymentRole} from '../core/company-form';
import {rmbUpper} from '../core/rmb';

export function PaymentSheet({form,locked,onChange,onSign,returned}:{returned?:string;form:FormDraft;locked:boolean;onChange:(patch:Partial<FormDraft>)=>void;onSign:(role:PaymentRole)=>void}) {
  const roles=companyRoles(form.company);
  const val=(label:string)=>form.values[form.fields.indexOf(label)]||'';
  const field=(label:string)=> <textarea rows={1} aria-label={label} readOnly={locked} value={val(label)} onChange={e=>onChange({values:form.values.map((v,i)=>form.fields[i]===label?e.target.value:v)})}/>;
  const raw=form.rows[0]?.[0]||'', n=numberValue(raw), currency=val('币别');
  return <div className="pay-scroll"><table className="pay-grid"><colgroup>{Array.from({length:12},(_,i)=><col key={i}/>)}</colgroup><tbody>
    <tr>{['申请部门','币别','申请日期'].map(l=><React.Fragment key={l}><th colSpan={2}>{l}</th><td colSpan={2}>{field(l)}</td></React.Fragment>)}</tr>
    <tr><th colSpan={2} rowSpan={3}>收款单位<br/>（个人）</th><th colSpan={2}>名称</th><td colSpan={8}>{field('收款单位')}</td></tr>
    {['开户行','银行账号'].map(l=><tr key={l}><th colSpan={2}>{l}</th><td colSpan={8}>{field(l)}</td></tr>)}
    <tr><th colSpan={2}>付款事由</th><td colSpan={6}>{field('付款事由')}</td><th colSpan={2}>货款所属期</th><td colSpan={2}>{field('货款所属期')}</td></tr>
    <tr><th colSpan={2}>应付总金额</th><td colSpan={6}>{field('应付总金额')}</td><th colSpan={2}>前期累计<br/>已付金额</th><td colSpan={2}>{field('前期累计已付金额')}</td></tr>
    <tr><th colSpan={2}>本次付款金额<br/>（大写）</th><td colSpan={6}>{isYuan(currency)?<output>{n===undefined?'':rmbUpper(n)}</output>:currency?field('外币金额大写'):<small>填写币别后显示</small>}</td><th colSpan={2}>本次付款金额<br/>（小写）</th><td colSpan={2}><textarea aria-label="本次付款金额（小写）" rows={1} readOnly={locked} value={raw} onChange={e=>onChange({rows:[[e.target.value]]})}/></td></tr>
    <tr>{roles.map((role,i)=><th key={role} colSpan={roleWidth(i,roles.length)}>{role}</th>)}</tr>
    <tr>{roles.map((role,i)=>{const s=form.approvals?.find(x=>x.role===role);return <td key={role} colSpan={roleWidth(i,roles.length)} className="pay-sign-cell">{s?<><img src={s.image} alt={role+'手写签字'}/><small>{s.name}<br/>{s.date.slice(0,10)}</small></>:<button disabled={!!returned} title={returned} onClick={()=>onSign(role)} aria-label={role+'签字'}>签字</button>}</td>;})}</tr>
    <tr><td colSpan={12} className="pay-note">备注　{form.company.paymentNote||paymentNote}</td></tr>
  </tbody></table></div>;
}
