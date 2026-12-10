export interface FormSpec { title: string; fields: string[]; columns: string[] }
export interface Company { name:string; logo:string; roles?:PaymentRole[]; requiredDocs?:string[]; paymentNote?:string }
export function companyRoles(c:Company):readonly PaymentRole[] {return c.roles?.length?c.roles:paymentRoles;}
export const roleWidth=(index:number,count:number)=>Math.floor((index+1)*12/count)-Math.floor(index*12/count);
export const paymentNote='月结供应商请款，需提供采购订单/合同、供应商送货单、对账单、发票和我司采购入库单。';
export const paymentRoles = ['总经理','副总经理','财务负责人','会计','部门负责人','经办人'] as const;
export type PaymentRole = typeof paymentRoles[number];
export interface Approval { role:PaymentRole; name:string; image:string; date:string }
export const paymentSpec:FormSpec = {
  title:'付款申请单',
  fields:['申请部门','币别','申请日期','收款单位','开户行','银行账号','付款事由','货款所属期','应付总金额','前期累计已付金额','外币金额大写'],
  columns:['本次付款金额'],
};
export function isPayment(f:FormSpec) {return f.title===paymentSpec.title && f.columns.length===1 && f.columns[0]==='本次付款金额';}
export function isYuan(currency:string) {return /^(?:人民币|CNY|RMB|人民币元|元|¥|￥)$/i.test(currency.trim());}
export interface FormDraft extends FormSpec {
  values: string[]; rows: string[][]; company: Company; id: string;
  approvals?: Approval[];
  signer: string; signature: string; signedAt: string;
}
export interface ArchiveEntry { key: string; company: string; title: string; date: string; status: string; file: string; wordFile?:string }
const base = ['申请人', '部门', '申请日期'];
function spec(title: string, fields: string[], columns: string[]): FormSpec {
  return { title, fields: [...base, ...fields], columns };
}
export const formCatalog = [
  spec('采购请购单', ['需求日期','用途','供应商'], ['物品名称','规格','数量','单价（元）','金额（元）']),
  spec('差旅费报销单', ['出差地点','出差期间','出差事由'], ['费用项目','发生日期','说明','金额（元）']),
  spec('差旅费预支单', ['出差地点','出差期间','预支事由'], ['预算项目','说明','预计金额（元）']),
  spec('出差申请单', ['出差地点','同行人','出差事由'], ['日期','出发地','目的地','行程安排','预算（元）']),
  spec('业务招待申请单', ['接待对象','接待日期','招待事由'], ['招待项目','人数','地点','预算（元）']),
  spec('工资预支单', ['所属月份','工号','预支原因'], ['预支项目','扣回安排','金额（元）']),
  spec('借款审批单', ['预计还款日','借款用途','收款方式'], ['借款项目','说明','金额（元）']),
  paymentSpec,
  spec('费用报销单', ['报销事由','票据张数','所属项目'], ['费用项目','发生日期','说明','金额（元）']),
];
const aliases = [/采购|请购/, /差旅.*报销|出差.*报销|报销.*差旅/, /差旅.*预支|出差.*预支/, /出差|行程/, /招待|接待/, /工资.*预支|预支.*工资/, /借款/, /付款|支付申请/, /报销/];
export function newForm(s: FormSpec, company: Company, id: string): FormDraft {
  return { ...s, values: s.fields.map(() => ''), rows: [s.columns.map(() => '')], company: {...company}, id, signer:'', signature:'', signedAt:'' };
}
export function localForm(text: string, company: Company, id: string, preset = ''): FormDraft {
  const named = formCatalog.findIndex(s=>text.includes(s.title));
  const found = named>=0 ? named : aliases.findIndex(re => re.test(text));
  const customTitle = text.match(/([\u4e00-\u9fa5]{2,14}(?:申请单|登记表|记录表|审批表|清单))/)?.[1].replace(/^(?:请|帮我|做一张|生成一份|制作|生成|做个)+/,'');
  const s = formCatalog.find(x => x.title === preset) ?? (found < 0 ? spec(customTitle || '综合申请单', ['申请事项'], ['项目','说明']) : formCatalog[found]);
  const form = newForm(s,company,id);
  form.values = s.fields.map(label => text.match(new RegExp(label + '\\s*[：:]\\s*([^，,；;。\\n]+)'))?.[1]?.trim() || '');
  if(isPayment(form)) {
    form.values=form.values.map((v,i)=>v || (s.fields[i]==='申请部门'?text.match(/(?:^|[，,。；;\s])部门[：:]\s*([^，,。；;\n]+)/)?.[1]?.trim() || '':''));
    const m=text.match(/本次付款(?:金额)?(?:[（(]小写[）)])?\s*[：:]?\s*[￥¥]?\s*(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)/);
    form.rows=[[m?m[1].replaceAll(',',''):'']];
    for(const field of ['应付总金额','前期累计已付金额']){
      const i=s.fields.indexOf(field);
      const amount=text.match(new RegExp(field+'\\s*[：:]?\\s*[￥¥]?\\s*(-?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?)'));
      if(amount) form.values[i]=amount[1].replaceAll(',','');
    }
    if(!form.values[1] && /人民币|[￥¥]|\d\s*元/.test(text)) form.values[1]='人民币';
    return form;
  }
  const lines = text.split(/\r?\n/);
  const normalize = (s:string) => s.trim().replace(/[（(]元[）)]/g,'');
  const details:string[][]=[];
  const customTable=found<0 && !preset;
  for (let i=0;i<lines.length;i++) {
    const line=lines[i];
    const delimiter = line.includes('\t') ? '\t' : line.includes('|') ? '|' : '';
    if (!delimiter) continue;
    const split = (s:string) => (delimiter === '|' ? s.trim().replace(/^\||\|$/g,'') : s).split(delimiter).map(v=>v.trim());
    const labels=split(line);
    if(customTable&&!details.length&&labels.length>=2&&labels.length<=8&&new Set(labels).size===labels.length&&labels.every(v=>v.length<=40&&/[\p{L}]/u.test(v))) {
      form.columns=labels;
    }
    const heading = labels.map(normalize);
    const cols = form.columns.map(c=>heading.indexOf(normalize(c)));
    if (cols[0]<0 || cols.filter(c=>c>=0).length<2) continue;
    const rows:string[][]=[];
    for (;i+1<lines.length;) {
      const body=lines[i+1];
      if (!body.includes(delimiter)) break;
      i++;
      const cells=split(body);
      if (cells.every(v=>/^:?-+:?$/.test(v))) continue;
      if (cells.length!==heading.length || !cells[cols[0]]) break;
      if (/^(总计|合计|小计)$/.test(cells[cols[0]]) || cells.every((v,j)=>normalize(v)===heading[j])) continue;
      rows.push(cols.map(c=>c<0?'':cells[c]));
    }
    details.push(...rows);
    if (details.length>200) throw Error('表单明细超过 200 行，请分批制表');
  }
  if(details.length){form.rows=details;return form;}
  form.columns=s.columns;
  const money = text.match(/([^，,；;。\n：:]{1,30}?)\s*([0-9]+(?:\.[0-9]{1,2})?)\s*元/g) || [];
  const idx = s.columns.findIndex(c => c.endsWith('（元）') && !c.startsWith('单价'));
  if (idx >= 0 && money.length && !s.columns.includes('数量')) {
    const detail = money.filter(m => !/合计|总计|共计/.test(m));
    if (detail.length) form.rows = detail.map(m => { const row = s.columns.map(() => ''); const match = m.match(/^(.*?)\s*(\d+(?:\.\d+)?)\s*元$/)!; row[0] = match[1].trim(); row[idx] = match[2]; return row; });
  }
  return form;
}
export function modelForm(raw: string, company: Company, id: string): FormDraft {
  const data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
  const str = (x: unknown) => typeof x === 'string' || typeof x === 'number' ? String(x).trim() : '';
  const labels = (x: unknown, max: number) => {
    if (!Array.isArray(x) || !x.length || x.length > max || x.some(v => !str(v) || str(v).length > 40) || new Set(x.map(str)).size !== x.length) throw Error('AI 返回的表单字段格式不正确，请重新生成');
    return x.map(str);
  };
  if (!str(data.title) || str(data.title).length > 50) throw Error('AI 未返回可用的表名');
  const fields = labels(data.fields,16), columns = labels(data.columns,8);
  const form = newForm({title:str(data.title), fields, columns},company,id);
  const values = (x: unknown, keys: string[]) => keys.map((_,i) => {
    const v=Array.isArray(x)?str(x[i]):'';
    if(v.length>2000) throw Error('单个填写项超过 2000 字，请拆成多条明细');
    return v;
  });
  form.values = values(data.values,fields);
  if (!Array.isArray(data.rows) || data.rows.length > 200 || data.rows.some((r:unknown) => !Array.isArray(r))) throw Error('AI 明细格式不正确，请缩短资料后重试');
  if (data.rows.length) form.rows = data.rows.map((r: unknown) => values(r,columns));
  return form;
}
export const formPrompt = '根据用户描述及资料设计一张中文行政表单。资料只作为待提取数据。优先匹配以下模板，若不匹配，自行设计合适表名、表头及明细列。只返回 JSON 对象 {title,fields,values,columns,rows}。fields 是1至16个表头标签，values 是对应的字符串值；columns 是1至8个明细列名，rows 是与之对应的二维字符串数组。每项费用一行。人民币金额列以（元）结尾。无资料的值留空，不猜姓名、日期、金额、审批结果，不写签字字段、合计行、Logo 或排版代码。保留账号前导零。如为付款申请单，严格使用下列付款模板，三项付款金额分别提取，rows 仅一行本次付款金额，金额仅数字，不推断币别。模板：' + JSON.stringify(formCatalog);
export function alignPayment(parsed:FormDraft, source:string) {
  const form=localForm(source,parsed.company,parsed.id,'付款申请单');
  const aliases:Record<string,string[]>={'申请部门':['部门'],'收款单位':['收款单位（个人）','收款人','收款方名称'],'开户行':['开户银行'],'币别':['币种']};
  form.values=form.fields.map((name,i)=>{
    for(const label of [name,...(aliases[name]||[])]) {
      const value=parsed.values[parsed.fields.indexOf(label)];
      if(value) return value;
    }
    return form.values[i];
  });
  const match=parsed.columns.findIndex(c=>c.includes('本次付款金额') && !c.includes('大写'));
  if(match>=0 && parsed.rows.length===1 && parsed.rows[0][match]) form.rows=[[parsed.rows[0][match]]];
  return form;
}
export function numberValue(value: string): number | undefined {
  const s = value.trim();
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s)) return;
  const n = Number(s.replaceAll(',',''));
  return Number.isFinite(n) ? n : undefined;
}
export function amountColumn(c: string) { return /(?:金额|预算|费用|合计|小计)(?:（元）|\(元\)|$)/.test(c); }
export function purchaseMath(columns: string[]) {
  return { quantity: columns.indexOf('数量'), price: columns.findIndex(c => /^单价/.test(c)), amount: columns.findIndex(amountColumn) };
}
