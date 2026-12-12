import {templates,type Template} from './budget-ledger';
import {getProject,assertBoardWritable} from './projects';
import type {Store} from './store';

export type LedgerSettings={
  template:Template;
  custom:string[];
  rows:{key:string;version:string;choice:string;category:string}[];
};
function validate(value:LedgerSettings) {
  const hash=(s:string)=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
  const category=(s:string)=>typeof s==='string' && s.length<=24 && !!s.trim() && s===s.trim();
  if (!value || !Object.prototype.hasOwnProperty.call(templates,value.template) ||
      typeof value.template!=='string' || !Array.isArray(value.custom) || value.custom.length>64 ||
      !value.custom.every(category) || !Array.isArray(value.rows) || value.rows.length>2000 ||
      !value.rows.every(r=>r && hash(r.key) && hash(r.version) &&
        (r.choice==='' || r.choice==='all' || hash(r.choice)) && (r.category==='' || category(r.category))))
    throw Error('预算设置无效或超出容量');
  return {template:value.template,custom:value.custom,rows:value.rows.map(({key,version,choice,category})=>({key,version,choice,category}))};
}
export function ledgerSettings(store:Store,id:number,write?:LedgerSettings) {
  const project=Number.isSafeInteger(id) && id>0 && getProject(store,id);
  if (!project) throw Error('项目不存在');
  const editable=project.status==='active' && project.decisionClosedAt===undefined;
  const key='ledger.settings.'+id;
  const raw=store.getKv(key);
  let settings:LedgerSettings=raw?validate(JSON.parse(raw)):{template:'通用办公',custom:[],rows:[]};
  if (write!==undefined) {
    if (!editable) throw Error('项目只读');
    assertBoardWritable(store,id);
    const patch=validate(write);
    const changed=new Set(patch.rows.map(r=>r.key));
    settings=validate({...patch,rows:[...settings.rows.filter(r=>!changed.has(r.key)),...patch.rows.filter(r=>r.choice || r.category)]});
    store.setKv(key,JSON.stringify(settings));
    store.save();
  }
  return {settings,editable};
}
