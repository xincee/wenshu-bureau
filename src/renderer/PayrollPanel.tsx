import React from 'react';
import { attendanceRows, type Month, type Person } from '../core/attendance';
import {
  bases,
  blankPayroll,
  formatEmployeePayslip,
  insurance,
  lineAmount,
  money,
  payKinds,
  payroll,
  type Payroll,
  type VariablePay,
} from '../core/payroll';
import { api } from './api';
import { useLocale } from './i18n';
import { attempt } from './ui';

const BASIS_EN: Record<(typeof bases)[number], string> = {
  当月自然天数: 'Calendar days',
  当月应出勤天数: 'Scheduled workdays',
  自定义计薪天数: 'Custom divisor',
};

const PAY_KIND_EN: Record<(typeof payKinds)[number], string> = {
  计件: 'Piece-rate',
  绩效: 'Performance',
  提成: 'Commission',
};

const INSURANCE_EN: Record<(typeof insurance)[number], string> = {
  养老保险: 'Pension',
  医疗保险: 'Medical',
  失业保险: 'Unemployment',
  工伤保险: 'Work Injury',
  生育保险: 'Maternity',
  住房公积金: 'Housing Fund',
};

export function PayrollPanel({
  data,
  person,
  personName,
  personDepartment,
  today,
  change,
  expanded,
}: {
  expanded?: boolean;
  data: Month;
  person: Person;
  personName?: string;
  personDepartment?: string;
  today: string;
  change: (p: Payroll) => void;
}) {
  const { bi, locale } = useLocale();
  const p = person.pay ?? blankPayroll();
  const result = payroll(p, attendanceRows(data, person, today), today);
  const displayLabel = personName ? `${person.code} · ${personName}` : person.code;
  const field = (label: string, value: string, set: (s: string) => void) => (
    <label>
      {label}
      <input
        type="text"
        inputMode="decimal"
        placeholder={bi('未填', 'Empty')}
        maxLength={15}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
  const lines = p.lines ?? [];
  const changeLine = (index: number, patch: Partial<VariablePay>) =>
    change({ ...p, lines: lines.map((l, i) => (i === index ? { ...l, ...patch } : l)) });
  const contribution = (side: 'personal' | 'company', i: number) =>
    field(
      bi(
        insurance[i] + (side === 'personal' ? '个人' : '单位'),
        `${INSURANCE_EN[insurance[i]]} (${side === 'personal' ? 'Emp' : 'Co'})`,
      ),
      p[side][i],
      (value) => change({ ...p, [side]: p[side].map((s, j) => (j === i ? value : s)) }),
    );

  const copyPayslip = () => {
    const text = formatEmployeePayslip(
      data.month,
      {
        code: person.code,
        name: personName,
        department: personDepartment,
        pay: p,
        result,
      },
      { locale },
    );
    void attempt(() => api.copyText(text), bi('已复制员工工资条到剪贴板', 'Employee payslip copied'));
  };

  return (
    <details open={expanded} className="att-pay" data-testid="payroll">
      <summary>
        {bi('工资试算 · 计件、绩效、提成与五险一金 · ', 'Payroll Estimate · Variable Pay & Social Sec. · ')}
        {displayLabel}
      </summary>
      <p>
        {bi(
          '按元填写。只有截至今天已手动标为「无薪缺勤」的工作日才扣款。带薪假、休息日、缺卡和冲突记录不扣。',
          'Amounts in CNY. Only scheduled workdays marked as Unpaid Absence up to today are deducted.',
        )}
      </p>
      <div className="att-fields">
        {field(bi('月工资（元）', 'Base Salary (CNY)'), p.salary, (salary) => change({ ...p, salary }))}
        <label>
          {bi('日薪折算', 'Daily Basis')}
          <select value={p.basis} onChange={(e) => change({ ...p, basis: e.target.value as Payroll['basis'] })}>
            {bases.map((b) => (
              <option key={b} value={b}>
                {bi(b, BASIS_EN[b])}
              </option>
            ))}
          </select>
        </label>
        {p.basis === bases[2] && field(bi('计薪天数', 'Divisor Days'), p.custom, (custom) => change({ ...p, custom }))}
        {field(bi('奖金与补贴', 'Bonus & Allowance'), p.bonus, (bonus) => change({ ...p, bonus }))}
        {field(bi('已核定个税', 'Income Tax'), p.tax, (tax) => change({ ...p, tax }))}
        {field(bi('其他个人扣款', 'Other Deductions'), p.other, (other) => change({ ...p, other }))}
      </div>
      <h4>{bi('计件、绩效与提成', 'Piece-rate, Performance & Commission')}</h4>
      <p>
        {bi(
          '月工资只填固定部分，没有底薪填 0。分档提成请按各档实际金额分行填写，每行计算后四舍五入到分。',
          'Enter fixed base only (0 for pure variable). Split tiered commissions by row; each line rounds to cents.',
        )}
      </p>
      <div className="att-fields">
        {payKinds.map((kind) => (
          <button
            key={kind}
            className="btn btn-sm"
            disabled={lines.length >= 200}
            onClick={() => change({ ...p, lines: [...lines, { kind, label: '', base: '', rate: '' }] })}
          >
            {bi(`添加${kind}`, `Add ${PAY_KIND_EN[kind]}`)}
          </button>
        ))}
      </div>
      {lines.map((line, i) => {
        const n = lineAmount(line);
        const [baseLabel, rateLabel] =
          line.kind === '计件'
            ? [bi('合格数量', 'Units'), bi('计件单价（元）', 'Unit Rate (CNY)')]
            : line.kind === '绩效'
              ? [bi('绩效基数（元）', 'Base (CNY)'), bi('兑现比例（%）', 'Ratio (%)')]
              : [bi('计提金额（元）', 'Sales Base (CNY)'), bi('提成比例（%）', 'Rate (%)')];
        return (
          <section key={i} className="att-line">
            {line.source && (
              <p>
                {bi(
                  `单号 ${line.source.order} · ${line.source.sheet} 第 ${line.source.line} 行`,
                  `Order ${line.source.order} · ${line.source.sheet} row ${line.source.line}`,
                )}
              </p>
            )}
            <b>
              {bi(line.kind, PAY_KIND_EN[line.kind])} {i + 1} ·{' '}
              {n === undefined ? bi('待填写', 'Incomplete') : bi(`${money(n)} 元`, `¥${money(n)}`)}
            </b>
            <div className="att-fields">
              <label>
                {bi('项目说明', 'Description')}
                <input
                  maxLength={60}
                  value={line.label}
                  placeholder={
                    line.kind === '计件'
                      ? bi('产品或工序', 'Product or step')
                      : line.kind === '绩效'
                        ? bi('考核项目', 'KPI item')
                        : bi('订单或档次', 'Order or tier')
                  }
                  onChange={(e) => changeLine(i, { label: e.target.value })}
                />
              </label>
              {field(baseLabel, line.base, (base) => changeLine(i, { base }))}
              {field(rateLabel, line.rate, (rate) => changeLine(i, { rate }))}
              <button
                className="btn btn-sm"
                aria-label={bi(`移除${line.kind}${i + 1}`, `Remove ${PAY_KIND_EN[line.kind]} ${i + 1}`)}
                onClick={() => change({ ...p, lines: lines.filter((_, j) => j !== i) })}
              >
                {bi('移除', 'Remove')}
              </button>
            </div>
          </section>
        );
      })}
      <h4>{bi('五险一金缴费明细', 'Social Security & Housing Fund')}</h4>
      <p>
        {bi(
          '按本月实际金额填写。未填项目暂按 0 试算，单位缴费只计入单位成本。',
          'Enter actual monthly amounts. Blanks count as 0; employer shares affect employer cost only.',
        )}
      </p>
      {insurance.map((name, i) => (
        <div className="att-fields" key={name}>
          {contribution('personal', i)}
          {contribution('company', i)}
        </div>
      ))}
      <div className="att-summary" aria-live="polite">
        {result.error || (
          <div>
            <div className="att-fields">
              <b>{bi(`预计实发 ${result.net} 元`, `Est. Net Pay ¥${result.net}`)}</b>
              <button
                type="button"
                className="btn btn-sm"
                data-testid="payroll-copy-payslip"
                onClick={copyPayslip}
              >
                {bi('复制工资条', 'Copy Payslip')}
              </button>
            </div>
            <p>
              {bi(
                `月工资 ${p.salary} ÷ ${result.divisor} 天 ≈ 日薪 ${result.daily} 元。按未舍入日薪计算，扣款合计四舍五入到分。`,
                `Base ¥${p.salary} ÷ ${result.divisor}d ≈ ¥${result.daily}/day. Prorated unrounded, total rounded to cents.`,
              )}
            </p>
            <p>
              {bi(
                `无薪缺勤 ${result.unpaid?.length} 天 · 扣款 ${result.deduction} 元 `,
                `Unpaid absence ${result.unpaid?.length}d · Deduction ¥${result.deduction} `,
              )}
              {result.unpaid?.map((d) => d.date).join(locale === 'en' ? ', ' : '、')}
            </p>
            <p>
              {bi(
                `计件 ${result.piece} + 绩效 ${result.performance} + 提成 ${result.commission} + 奖金与补贴 ${p.bonus || 0} 元`,
                `Piece ¥${result.piece} + Perf ¥${result.performance} + Comm ¥${result.commission} + Bonus ¥${p.bonus || 0}`,
              )}
            </p>
            <p>
              {bi(
                `应发 ${result.gross} − 个人五险一金 ${result.personal} − 个税 ${p.tax || 0} − 其他 ${p.other || 0} = ${result.net} 元`,
                `Gross ¥${result.gross} − Emp SS ¥${result.personal} − Tax ¥${p.tax || 0} − Other ¥${p.other || 0} = ¥${result.net}`,
              )}
            </p>
            <p>
              {bi(
                `单位五险一金 ${result.company} 元 · 单位成本 ${result.cost} 元`,
                `Employer SS ¥${result.company} · Employer Cost ¥${result.cost}`,
              )}
            </p>
            {!!result.pending && (
              <p>
                {bi(
                  `有 ${result.pending} 天待核实或假别未定，未扣款。`,
                  `${result.pending} day(s) pending verification (not deducted).`,
                )}
              </p>
            )}
            {result.negative && (
              <b className="warn-text">
                {bi('扣款超过应发金额，请复核。', 'Deductions exceed gross pay — please review.')}
              </b>
            )}
          </div>
        )}
      </div>
      <p className="muted">
        {bi(
          '工资数据仅随本月考勤在当前台账保存，不写入看板便签或对外分享。试算不执行发薪。',
          'Payroll data stays local to this ledger and is never exported in board shares. Estimates only.',
        )}
      </p>
    </details>
  );
}
