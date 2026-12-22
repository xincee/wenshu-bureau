import {commissionDetail,commissionError,type CommissionPlan,type CommissionInfo} from './commission';
export const insurance=['养老保险','医疗保险','失业保险','工伤保险','生育保险','住房公积金'] as const;
export const bases=['当月自然天数','当月应出勤天数','自定义计薪天数'] as const;
export const payKinds=['计件','绩效','提成'] as const;
export type VariablePay=CommissionInfo & {source?:{order:string;sheet:string;line:number};kind:typeof payKinds[number];label:string;base:string;rate:string};
export type Payroll={plans?:CommissionPlan[];lines?:VariablePay[];salary:string;basis:typeof bases[number];custom:string;bonus:string;tax:string;other:string;personal:string[];company:string[]};
export function blankPayroll():Payroll{
  return {salary:'',basis:'当月自然天数',custom:'',bonus:'',tax:'',other:'',personal:insurance.map(()=>''),company:insurance.map(()=>'')};
}
const amount=(s:string)=>typeof s==='string' && /^(?:\d{1,12}(?:\.\d{1,2})?)?$/.test(s);
function cents(s:string){
  if(!s)return 0n;
  const [whole,fraction='']=s.split('.');
  return BigInt(whole+fraction.padEnd(2,'0'));
}
function signedCents(s:string|undefined):bigint{
  if(!s)return 0n;
  const neg=s.startsWith('-');
  const abs=neg?s.slice(1):s;
  const [whole,fraction='']=abs.split('.');
  const v=BigInt((whole||'0')+fraction.padEnd(2,'0').slice(0,2));
  return neg?-v:v;
}
export function money(n:bigint){
  const abs=n<0n?-n:n;
  return (n<0n?'-':'')+String(abs/100n)+'.'+String(abs%100n).padStart(2,'0');
}
const four=(s:string)=>typeof s==='string' && /^(?:\d{1,12}(?:\.\d{1,4})?)?$/.test(s);
function scaled(value:string){
  const [a,b='']=value.split('.');
  return BigInt(a+b.padEnd(4,'0'));
}
function validLine(line:VariablePay){
  const src=line?.source;
  if(src!==undefined && (!src || typeof src.sheet!=='string'||src.sheet.length>128||
    !Number.isInteger(src.line)||src.line<1||typeof src.order!=='string'||!src.order.trim()||src.order.length>80))return false;
  return line && payKinds.includes(line.kind) && typeof line.label==='string' && line.label.length<=60 &&
    (line.kind==='计件'?four(line.base):amount(line.base)) && four(line.rate) &&
    (line.kind!=='提成'||scaled(line.rate)<=1000000n);
}
export function lineAmount(line:VariablePay){
  if(!validLine(line)||!line.base||!line.rate||line.plan)return;
  if(line.kind==='提成'&&line.refund){
    const detail=commissionDetail({...blankPayroll(),lines:[line]});
    return detail.after;
  }
  // 4 decimals per factor, round each line once to cents. A rate of 5 means 5%.
  const divisor=line.kind==='计件'?1000000n:100000000n;
  return (scaled(line.base)*scaled(line.rate)+divisor/2n)/divisor;
}
export function validPayroll(p:Payroll){
  if(Array.isArray(p?.lines)){
    const keys=p.lines.flatMap(l=>l?.source?[JSON.stringify([l.kind,l.source.order])]:[]);
    if(new Set(keys).size!==keys.length)return false;
  }
  return !!p && !commissionError(p) && (p.lines===undefined || (Array.isArray(p.lines)&&p.lines.length<=200&&p.lines.every(validLine))) && bases.includes(p.basis) && [p.salary,p.tax,p.bonus,p.other].every(amount) &&
    [p.personal,p.company].every(list=>Array.isArray(list)&&list.length===insurance.length&&list.every(amount)) &&
    typeof p.custom==='string' && (!p.custom||(/^\d{1,2}(?:\.\d{1,2})?$/.test(p.custom)&&cents(p.custom)>0n&&cents(p.custom)<=3100n));
}
type PayDay={date:string;expected:boolean;status:string;pending:boolean};
export function attendanceReviewReason(day:PayDay,today:string){
  if(day.pending) return day.status;
  if(day.status==='请假') return '假别未定';
  if(day.status==='无薪缺勤'){
    if(!day.expected) return '非应出勤日登记缺勤';
    if(day.date>today) return '未来日期登记缺勤';
  }
  return '';
}
export function payroll(p:Payroll,days:PayDay[],today:string){
  if(Array.isArray(p?.lines) && p.lines.some(l=>!validLine(l)))return {error:'明细请用非负数，数量、单价和比例最多四位小数，金额最多两位小数，提成比例不超过 100%。'};
  const detail=commissionDetail(p);
  if(detail.error||detail.after===undefined)return {error:detail.error};
  if(!validPayroll(p))return {error:'请填写非负金额，最多两位小数。自定义计薪天数应大于 0 且不超过 31。'};
  if(!p.salary)return {error:'请填写固定月工资，纯计件或纯提成填 0。'};
  const amounts={'计件':0n,'绩效':0n,'提成':detail.after};
  for(const line of p.lines??[]){
    if(line.kind==='提成')continue;
    const n=lineAmount(line);
    if(n===undefined)return {error:'请补齐'+line.kind+'明细或移除空行，再核算工资。'};
    amounts[line.kind]+=n;
  }
  const divisor=p.basis===bases[0]?String(days.length):p.basis===bases[1]?String(days.filter(d=>d.expected).length):p.custom;
  if(!divisor||!cents(divisor))return {error:'计薪天数必须大于 0。'};
  const unpaid=days.filter(d=>d.expected && !d.pending && d.date<=today && d.status==='无薪缺勤');
  const salary=cents(p.salary);
  const scale=cents(divisor);
  const prorate=(n:number)=>(salary*100n*BigInt(n)+scale/2n)/scale;
  const deduction=prorate(unpaid.length);
  const sum=(list:string[])=>list.reduce((n,s)=>n+cents(s),0n);
  const personal=sum(p.personal),company=sum(p.company);
  const gross=salary-deduction+cents(p.bonus)+amounts.计件+amounts.绩效+amounts.提成;
  const net=gross-personal-cents(p.tax)-cents(p.other);
  return {reversal:money(detail.reversal),piece:money(amounts.计件),performance:money(amounts.绩效),commission:money(amounts.提成),divisor,unpaid,daily:money(prorate(1)),deduction:money(deduction),personal:money(personal),company:money(company),
    gross:money(gross),net:money(net),cost:money(gross+company),negative:net<0n,
    pending:days.filter(d=>attendanceReviewReason(d,today)).length};
}

export type PayrollResult = ReturnType<typeof payroll>;

export interface PayrollExportRow {
  code: string;
  name?: string;
  department?: string;
  pay?: Payroll;
  result: PayrollResult;
}

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function fmtAmount(s: string | undefined): string {
  if (!s) return '0.00';
  return money(signedCents(s));
}

export function exportPayrollCsv(month: string, rows: PayrollExportRow[]): string {
  const headers = [
    '月份',
    '员工代号',
    '姓名',
    '部门',
    '核算状态',
    '固定月工资',
    '计薪方式',
    '计薪天数',
    '折算日薪',
    '无薪缺勤天数',
    '缺勤扣款',
    '计件',
    '绩效',
    '提成',
    '奖金与补贴',
    '应发合计',
    '个人五险一金',
    '已核定个税',
    '其他扣款',
    '预计实发',
    '单位五险一金',
    '单位用工成本',
    '待核实天数',
  ];
  const lines = [headers.map(csvCell).join(',')];

  let sumSalary = 0n;
  let sumDeduction = 0n;
  let sumPiece = 0n;
  let sumPerformance = 0n;
  let sumCommission = 0n;
  let sumBonus = 0n;
  let sumGross = 0n;
  let sumPersonal = 0n;
  let sumTax = 0n;
  let sumOther = 0n;
  let sumNet = 0n;
  let sumCompany = 0n;
  let sumCost = 0n;
  let readyCount = 0;

  for (const row of rows) {
    const p = row.pay;
    const r = row.result;
    if ('error' in r) {
      lines.push([
        month,
        row.code,
        row.name ?? '',
        row.department ?? '',
        r.error,
        p?.salary ? fmtAmount(p.salary) : '',
        p?.basis ?? '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        p?.bonus ? fmtAmount(p.bonus) : '',
        '',
        '',
        p?.tax ? fmtAmount(p.tax) : '',
        p?.other ? fmtAmount(p.other) : '',
        '',
        '',
        '',
        '',
      ].map(csvCell).join(','));
      continue;
    }

    readyCount += 1;
    const salaryCents = signedCents(p?.salary);
    const bonusCents = signedCents(p?.bonus);
    const taxCents = signedCents(p?.tax);
    const otherCents = signedCents(p?.other);

    sumSalary += salaryCents;
    sumDeduction += signedCents(r.deduction);
    sumPiece += signedCents(r.piece);
    sumPerformance += signedCents(r.performance);
    sumCommission += signedCents(r.commission);
    sumBonus += bonusCents;
    sumGross += signedCents(r.gross);
    sumPersonal += signedCents(r.personal);
    sumTax += taxCents;
    sumOther += otherCents;
    sumNet += signedCents(r.net);
    sumCompany += signedCents(r.company);
    sumCost += signedCents(r.cost);

    lines.push([
      month,
      row.code,
      row.name ?? '',
      row.department ?? '',
      '已核算',
      money(salaryCents),
      p?.basis ?? '',
      r.divisor,
      r.daily,
      r.unpaid.length,
      r.deduction,
      r.piece,
      r.performance,
      r.commission,
      money(bonusCents),
      r.gross,
      r.personal,
      money(taxCents),
      money(otherCents),
      r.net,
      r.company,
      r.cost,
      r.pending,
    ].map(csvCell).join(','));
  }

  lines.push([
    month,
    '合计',
    `已核算 ${readyCount}/${rows.length} 人`,
    '',
    '',
    money(sumSalary),
    '',
    '',
    '',
    '',
    money(sumDeduction),
    money(sumPiece),
    money(sumPerformance),
    money(sumCommission),
    money(sumBonus),
    money(sumGross),
    money(sumPersonal),
    money(sumTax),
    money(sumOther),
    money(sumNet),
    money(sumCompany),
    money(sumCost),
    '',
  ].map(csvCell).join(','));

  return `\uFEFF${lines.join('\r\n')}`;
}

export function formatEmployeePayslip(
  month: string,
  row: PayrollExportRow,
  opts: { locale?: 'zh' | 'en' } = {},
): string {
  const en = opts.locale === 'en';
  const titleName = row.name ? (en ? `${row.code} (${row.name})` : `${row.code}（${row.name}）`) : row.code;
  const r = row.result;
  const p = row.pay;

  const lines: string[] = [
    en ? `# Payslip · ${month} · ${titleName}` : `# 工资条 · ${month} · ${titleName}`,
  ];
  if (row.department) {
    lines.push(en ? `- Department: ${row.department}` : `- 部门：${row.department}`);
  }
  if ('error' in r) {
    lines.push('');
    lines.push(en ? `Payroll not ready: ${r.error}` : `工资未完成核算：${r.error}`);
    return lines.join('\n');
  }

  lines.push('');
  lines.push(en ? '## Earnings & Attendance' : '## 一、固定薪资与出勤');
  lines.push(
    en
      ? `- Base Salary: ¥${fmtAmount(p?.salary)} (Divisor ${r.divisor}d · Daily ¥${r.daily})`
      : `- 固定月工资：¥${fmtAmount(p?.salary)}（${p?.basis ?? ''} ${r.divisor} 天 · 折算日薪 ¥${r.daily}）`,
  );
  lines.push(
    en
      ? `- Unpaid Absence Deduction: -¥${r.deduction} (${r.unpaid.length}d${r.unpaid.length ? `: ${r.unpaid.map((d) => d.date).join(', ')}` : ''})`
      : `- 无薪缺勤扣款：-¥${r.deduction}（${r.unpaid.length} 天${r.unpaid.length ? `：${r.unpaid.map((d) => d.date).join('、')}` : ''}）`,
  );
  lines.push(
    en
      ? `- Variable Pay: Piece ¥${r.piece} · Performance ¥${r.performance} · Commission ¥${r.commission} · Bonus ¥${fmtAmount(p?.bonus)}`
      : `- 浮动收入：计件 ¥${r.piece} · 绩效 ¥${r.performance} · 提成 ¥${r.commission} · 奖金与补贴 ¥${fmtAmount(p?.bonus)}`,
  );
  if (p?.lines?.length) {
    for (const line of p.lines) {
      const amt = lineAmount(line);
      if (amt === undefined) continue;
      lines.push(
        en
          ? `  - [${line.kind}] ${line.label || '-'} (${line.base} × ${line.rate}${line.kind === '计件' ? '' : '%'}): ¥${money(amt)}`
          : `  - 【${line.kind}】${line.label || '未命名'}（${line.base} × ${line.rate}${line.kind === '计件' ? '' : '%'}）：¥${money(amt)}`,
      );
    }
  }
  lines.push(en ? `- **Gross Pay: ¥${r.gross}**` : `- **应发合计：¥${r.gross}**`);

  lines.push('');
  lines.push(en ? '## Deductions & Net Pay' : '## 二、代扣代缴与实发');
  lines.push(en ? `- Social Security & Housing Fund (Employee): -¥${r.personal}` : `- 个人五险一金合计：-¥${r.personal}`);
  if (p?.personal) {
    const ssDetails = insurance
      .map((label, i) => (p.personal[i] && signedCents(p.personal[i]) > 0n ? `${label} ¥${fmtAmount(p.personal[i])}` : ''))
      .filter(Boolean);
    if (ssDetails.length) {
      lines.push(`  - ${ssDetails.join(en ? ' · ' : '、')}`);
    }
  }
  lines.push(en ? `- Individual Income Tax: -¥${fmtAmount(p?.tax)}` : `- 已核定个税：-¥${fmtAmount(p?.tax)}`);
  lines.push(en ? `- Other Deductions: -¥${fmtAmount(p?.other)}` : `- 其他个人扣款：-¥${fmtAmount(p?.other)}`);
  lines.push(en ? `- **Estimated Net Pay: ¥${r.net}**` : `- **预计实发：¥${r.net}**`);

  lines.push('');
  lines.push(en ? '## Employer Cost Reference' : '## 三、单位承担参考');
  lines.push(
    en
      ? `- Employer Social Security: ¥${r.company} · Total Employer Cost: ¥${r.cost}`
      : `- 单位五险一金：¥${r.company} · 单位用工成本：¥${r.cost}`,
  );
  if (r.pending > 0) {
    lines.push(
      en
        ? `- Note: ${r.pending} day(s) pending attendance verification (not deducted).`
        : `- 提示：有 ${r.pending} 天待核实或假别未定，暂未扣款。`,
    );
  }
  if (r.negative) {
    lines.push(
      en
        ? '- Warning: Deductions exceed gross pay — please review.'
        : '- 警示：扣款超过应发金额，请复核。',
    );
  }
  lines.push('');
  lines.push(
    en
      ? '_Generated locally by Vektor for review only._'
      : '_本工资条由 Vektor 本地试算生成，仅供核对，请勿对外转发。_',
  );
  return lines.join('\n');
}
