import { describe, expect, it } from 'vitest';
import { reminderSourceLabel, reminderText, routeForReminder } from '../src/core/reminders';

describe('routeForReminder', () => {
  it('routes HR, admin, social, trade, invoice, and project reminder prefixes accurately', () => {
    expect(routeForReminder('hr-unsigned:1:2026-12-20')).toMatchObject({ kind: 'admin', tab: 'hr' });
    expect(routeForReminder('hr-probation:2:2026-12-25')).toMatchObject({ kind: 'admin', tab: 'hr' });
    expect(routeForReminder('hr-contract:3:2027-01-10')).toMatchObject({ kind: 'admin', tab: 'hr' });
    expect(routeForReminder('hr-checklist:4:2026-12-15')).toMatchObject({ kind: 'admin', tab: 'hr' });

    expect(routeForReminder('admin-commit:5:2026-12-31')).toMatchObject({ kind: 'admin', tab: 'commitments' });
    expect(routeForReminder('admin-advance:6:2026-12-18')).toMatchObject({ kind: 'admin', tab: 'expenses' });
    expect(routeForReminder('admin-expense-pending:7:2026-12-18')).toMatchObject({ kind: 'admin', tab: 'expenses' });
    expect(routeForReminder('admin-req-delivery:8:2026-12-19')).toMatchObject({ kind: 'admin', tab: 'procurement' });
    expect(routeForReminder('admin-req-need:9:2026-12-21')).toMatchObject({ kind: 'admin', tab: 'procurement' });

    expect(routeForReminder('admin-loan:10:2026-12-20')).toMatchObject({ kind: 'admin', tab: 'items' });
    expect(routeForReminder('admin-sample:11:2026-12-20')).toMatchObject({ kind: 'admin', tab: 'items' });
    expect(routeForReminder('admin-item-expire:12:2026-12-20')).toMatchObject({ kind: 'admin', tab: 'items' });
    expect(routeForReminder('admin-lowstock:13:2026-12-14')).toMatchObject({ kind: 'admin', tab: 'items' });

    expect(routeForReminder('admin-phone:14:2026-12-28')).toMatchObject({ kind: 'admin', tab: 'phones' });
    expect(routeForReminder('admin-seal-receipt:15:2026-12-17')).toMatchObject({ kind: 'admin', tab: 'seals' });
    expect(routeForReminder('social-due:16:2026-12-15')).toMatchObject({ kind: 'social' });

    expect(routeForReminder('trade-sale:ord-1:collect:2026-12-01')).toMatchObject({ kind: 'admin', tab: 'sales', recordId: 'ord-1' });
    expect(routeForReminder('trade-sale:ord-2:ship:2026-12-18')).toMatchObject({ kind: 'admin', tab: 'sales', recordId: 'ord-2' });
    expect(routeForReminder('trade-purchase:ord-3:req-9:2026-12-14')).toMatchObject({ kind: 'admin', tab: 'purchases', recordId: 'ord-3' });
    expect(routeForReminder('invoice:inv-42:2026-12-10')).toMatchObject({ kind: 'admin', tab: 'invoices', recordId: 'inv-42' });

    expect(routeForReminder('clue:7:edge-1:2026-12-16')).toMatchObject({ kind: 'project', projectId: 7 });
    expect(routeForReminder('decision-task:8:t1:2026-12-19')).toMatchObject({ kind: 'project', projectId: 8 });
    expect(routeForReminder('decision-review:9:2026-12-30')).toMatchObject({ kind: 'project', projectId: 9 });
    expect(routeForReminder('decision-premise:10:item-abc:missing')).toMatchObject({ kind: 'project', projectId: 10, itemId: 'item-abc' });
    expect(routeForReminder('decision-task:bad:t1:2026-12-19', { projectId: 12 })).toMatchObject({ kind: 'project', projectId: 12 });

    expect(routeForReminder('f:1:9:2027-01-15')).toBeNull();
    expect(routeForReminder('r:2:2027-01-15')).toBeNull();
    expect(routeForReminder('')).toBeNull();
  });
});

describe('reminderSourceLabel & reminderText bilingual', () => {
  it('distinguishes file custom fields from module alerts and manual reminders', () => {
    expect(reminderSourceLabel({ fieldId: 9, fieldName: '到期日', reminderId: null }, false)).toBe('字段「到期日」');
    expect(reminderSourceLabel({ fieldId: 9, fieldName: '到期日', reminderId: null }, true)).toBe('Field "Expiry Date"');
    expect(reminderSourceLabel({ fieldId: null, fieldName: '决策复盘', reminderId: null }, false)).toBe('决策复盘');
    expect(reminderSourceLabel({ fieldId: null, fieldName: '决策复盘', reminderId: null }, true)).toBe('Decision Review');
    expect(reminderSourceLabel({ fieldId: null, fieldName: '回款逾期', reminderId: null }, true)).toBe('Overdue Receivable');
    expect(reminderSourceLabel({ fieldId: null, fieldName: '低库存预警', reminderId: null }, true)).toBe('Low Stock Alert');
    expect(reminderSourceLabel({ fieldId: null, fieldName: null, reminderId: 3 }, false)).toBe('手动提醒');
    expect(reminderSourceLabel({ fieldId: null, fieldName: null, reminderId: 3 }, true)).toBe('Manual');
  });

  it('formats reminderText in both zh and en', () => {
    expect(reminderText({ daysLeft: -3, dueDate: '2026-12-01' }, false)).toBe('已过期 3 天（2026-12-01）');
    expect(reminderText({ daysLeft: -3, dueDate: '2026-12-01' }, true)).toBe('Overdue by 3d (2026-12-01)');
    expect(reminderText({ daysLeft: 0, dueDate: '2026-12-04' }, true)).toBe('Due today (2026-12-04)');
    expect(reminderText({ daysLeft: 5, dueDate: '2026-12-09' }, true)).toBe('Due in 5d (2026-12-09)');
  });
});
