import { describe, expect, it } from 'vitest';
import type { AdminItem } from '../src/renderer/api';
import type { AdminRequisition } from '../src/core/procurement';
import {
  addDaysYmd,
  centsToYuanInput,
  currencySym,
  daysDiff,
  daysUntil,
  fmtBreakdownTotals,
  fmtCurrencyKpi,
  fmtMoney,
  parseUnitPriceHintCents,
  parseYuanToCents,
} from '../src/renderer/finance/money';
import {
  advanceStatusPillClass,
  emptyItemRow,
  expenseStatusPillClass,
  normalizeInvoiceNo,
} from '../src/renderer/finance/expense/helpers';
import {
  draftFromExisting,
  draftFromPrefill,
  statusPillClass,
} from '../src/renderer/finance/procurement/helpers';

describe('finance shared money and date helpers', () => {
  it('formats currency symbols, amounts, KPIs, and breakdowns', () => {
    expect(currencySym('CNY')).toBe('¥');
    expect(currencySym('rmb')).toBe('¥');
    expect(currencySym('USD')).toBe('$');
    expect(currencySym('EUR')).toBe('€');
    expect(currencySym('HKD')).toBe('HK$');
    expect(currencySym('GBP')).toBe('£');
    expect(currencySym('JPY')).toBe('JPY ');

    expect(fmtMoney(123456, 'CNY')).toBe('¥1,234.56');
    expect(fmtMoney(Number.NaN, 'USD')).toBe('$0.00');

    expect(fmtCurrencyKpi({}, 500, 'USD')).toEqual({ main: '$5.00', hint: '' });
    expect(fmtCurrencyKpi({ USD: 1200 }, 0)).toEqual({ main: '$12.00', hint: '' });
    expect(fmtCurrencyKpi({ USD: 1200, CNY: 5000 }, 0)).toEqual({
      main: '¥50.00',
      hint: '¥50.00 + $12.00',
    });

    expect(fmtBreakdownTotals({}, 900)).toBe('¥9.00');
    expect(fmtBreakdownTotals({ EUR: 300, CNY: 700 }, 0)).toBe('¥7.00 + €3.00');
  });

  it('parses yuan inputs and unit price hints safely', () => {
    expect(centsToYuanInput(0)).toBe('');
    expect(centsToYuanInput(12340)).toBe('123.40');
    expect(parseYuanToCents('¥1,234.56')).toBe(123456);
    expect(parseYuanToCents('$ 10.5')).toBe(1050);
    expect(parseYuanToCents('-5')).toBe(0);
    expect(parseYuanToCents('abc')).toBe(0);
    expect(parseUnitPriceHintCents('约 12.50 元/箱')).toBe(1250);
    expect(parseUnitPriceHintCents('暂无')).toBe(0);
  });

  it('computes date offsets and signed day differences', () => {
    expect(addDaysYmd('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDaysYmd('bad-date', 3)).toBe('');
    expect(daysDiff('2026-12-01', '2026-12-10')).toBe(9);
    expect(daysUntil('2026-12-10', '2026-12-01')).toBe(9);
    expect(daysUntil('2026-12-01', '2026-12-10')).toBe(-9);
    expect(daysDiff('2026-12-01', 'bad')).toBeNull();
  });
});

describe('expense and procurement helpers', () => {
  it('normalizes invoice numbers, builds item rows, and maps status pills', () => {
    expect(normalizeInvoiceNo('  ab cd-123  ')).toBe('ABCD-123');
    const r = emptyItemRow('2026-12-23');
    expect(r.itemDate).toBe('2026-12-23');
    expect(r.fileId).toBeNull();
    expect(expenseStatusPillClass('paid')).toBe('v5-status-pill st-active');
    expect(expenseStatusPillClass('rejected')).toBe('v5-status-pill st-canceled');
    expect(advanceStatusPillClass('settled')).toBe('v5-status-pill st-active');
    expect(advanceStatusPillClass('open')).toBe('v5-status-pill is-warn');
    expect(statusPillClass('received')).toBe('st-active');
    expect(statusPillClass('quoting')).toBe('mode-reusable');
  });

  it('builds procurement drafts from inventory prefill and existing requisitions', () => {
    const item = {
      id: 7,
      name: 'A4 打印纸',
      spec: '70g/500张',
      category: '办公耗材',
      unit: '箱',
      minStock: 5,
      availableQty: 2,
      lowStock: true,
      unitPrice: '¥120.5/箱',
      custodian: '张三',
      supplier: '晨光',
    } as AdminItem;

    const pre = draftFromPrefill(item, false);
    expect(pre.title).toBe('补货请购：A4 打印纸');
    expect(pre.urgency).toBe('urgent');
    expect(pre.items[0].qty).toBe('8');
    expect(pre.items[0].estUnitYuan).toBe('120.50');

    const req = {
      id: 11,
      code: 'PR-11',
      title: '显示器采购',
      requester: '李四',
      department: '研发部',
      urgency: 'normal',
      neededDate: '2027-01-10',
      currency: 'USD',
      fileId: null,
      fileName: '',
      note: '双屏',
      items: [],
    } as unknown as AdminRequisition;

    const existing = draftFromExisting(req);
    expect(existing.code).toBe('PR-11');
    expect(existing.currency).toBe('USD');
    expect(existing.items).toHaveLength(1);
    expect(existing.items[0].category).toBe('办公耗材');
  });
});
