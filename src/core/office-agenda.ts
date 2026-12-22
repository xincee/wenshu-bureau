import { addDays, ymd } from './calendar';
import type { InvoiceRecord } from './invoices';
import { money, type TradeView } from './trade-types';

export const agendaGroups = ['回款逾期', '发货跟进', '付款签批', '发票核对'] as const;
export type AgendaGroup = typeof agendaGroups[number];
export interface OfficeTask {
  id: string;
  group: AgendaGroup;
  source: 'sales' | 'purchases' | 'invoices';
  recordId: string;
  company: string;
  party: string;
  reference: string;
  date: string;
  detail: string;
}

export function officeAgenda(orders: TradeView[], invoices: InvoiceRecord[], date = ymd()) {
  const tasks: OfficeTask[] = [];
  const until = addDays(date, 7);
  for (const o of orders) {
    const base = {recordId: o.id, company: o.company, party: o.party, reference: o.number};
    if (o.kind === '销售') {
      if (o.due && o.due < date && o.balance > 0)
        tasks.push({...base, id: 'collect:'+o.id, group: '回款逾期', source: 'sales', date: o.due, detail: '未收 '+o.currency+' '+money(o.balance)});
      if (o.sale?.shipBy && o.sale.shipBy <= until && !['已出货','已完成'].includes(o.delivery))
        tasks.push({...base, id: 'ship:'+o.id, group: '发货跟进', source: 'sales', date: o.sale.shipBy, detail: o.delivery});
    } else {
      for (const r of o.requests.filter(r => r.status === '审批中')) {
        const roles = r.required.filter(role => !r.signed.includes(role));
        tasks.push({...base, id: 'approve:'+r.id, group: '付款签批', source: 'purchases', date: r.date,
          detail: o.currency+' '+money(r.cents)+' · 待签 '+roles.join('、')});
      }
    }
  }
  for (const i of invoices.filter(i => !i.ready)) {
    tasks.push({id: 'invoice:'+i.id, recordId: i.id, source: 'invoices', group: '发票核对',
      company: i.company, party: i.party, reference: i.number || i.original, date: i.date, detail: i.direction+' · 核对票面资料'});
  }
  return tasks.sort((a,b) => agendaGroups.indexOf(a.group)-agendaGroups.indexOf(b.group) ||
    (a.date || '9999').localeCompare(b.date || '9999') || a.id.localeCompare(b.id));
}

export function agendaBrief(tasks: OfficeTask[], asOf: string) {
  return {schema: 'wenshu.office-agenda.v1', asOf,
    tasks: tasks.map(({id,group,company,party,reference,date,detail}) => ({id,group,company,party,reference,date,detail}))};
}

export interface OpsSummary {
  hrAlerts: number;
  hrUnsigned: number;
  hrExpiring: number;
  hrSocialPending: number;
  commitOverdue: number;
  commitDue30: number;
  expPending: number;
  expApprovedUnpaid: number;
  advOpen: number;
  procInFlight: number;
  procOrdered: number;
  agendaTotal: number;
  agendaOverdue: number;
  agendaShipments: number;
  agendaApprovals: number;
  agendaInvoices: number;
  intakePending?: number;
  intakeDuplicates?: number;
  opsRulesActive?: number;
  overdueArParties?: number;
}

export type ReminderAdminTab =
  | 'hr'
  | 'commitments'
  | 'expenses'
  | 'procurement'
  | 'items'
  | 'phones'
  | 'seals'
  | 'sales'
  | 'purchases'
  | 'invoices'
  | 'agenda';

export type ReminderRoute =
  | { kind: 'admin'; tab: ReminderAdminTab; recordId?: string; labelZh: string; labelEn: string }
  | { kind: 'social'; labelZh: string; labelEn: string }
  | { kind: 'project'; projectId: number; itemId?: string; labelZh: string; labelEn: string };

/**
 * Map a reminder key (and optional metadata) to an in-app destination when the reminder
 * does not point to an indexed file (or represents a module-level workflow).
 */
export function routeForReminder(
  key: string,
  meta?: { projectId?: number | null; itemId?: string | null },
): ReminderRoute | null {
  if (!key) return null;
  if (key.startsWith('hr-')) {
    return { kind: 'admin', tab: 'hr', labelZh: '员工花名册', labelEn: 'HR Roster' };
  }
  if (key.startsWith('admin-commit:')) {
    return { kind: 'admin', tab: 'commitments', labelZh: '周期与车辆台账', labelEn: 'Commitments & Fleet' };
  }
  if (key.startsWith('admin-advance:') || key.startsWith('admin-expense-pending:')) {
    return { kind: 'admin', tab: 'expenses', labelZh: '报销与备用金', labelEn: 'Expenses & Advances' };
  }
  if (key.startsWith('admin-req-')) {
    return { kind: 'admin', tab: 'procurement', labelZh: '请购与比价', labelEn: 'Procurement' };
  }
  if (
    key.startsWith('admin-loan:') ||
    key.startsWith('admin-sample:') ||
    key.startsWith('admin-item-expire:') ||
    key.startsWith('admin-lowstock:')
  ) {
    return { kind: 'admin', tab: 'items', labelZh: '物料与资产台账', labelEn: 'Supplies & Assets' };
  }
  if (key.startsWith('admin-phone:')) {
    return { kind: 'admin', tab: 'phones', labelZh: '工作手机号', labelEn: 'Work Phones' };
  }
  if (key.startsWith('admin-seal-receipt:')) {
    return { kind: 'admin', tab: 'seals', labelZh: '公章与用印', labelEn: 'Seals & Stamping' };
  }
  if (key.startsWith('trade-sale:')) {
    const parts = key.split(':');
    const recordId = parts[1] || undefined;
    return { kind: 'admin', tab: 'sales', recordId, labelZh: '销售台账', labelEn: 'Sales' };
  }
  if (key.startsWith('trade-purchase:')) {
    const parts = key.split(':');
    const recordId = parts[1] || undefined;
    return { kind: 'admin', tab: 'purchases', recordId, labelZh: '供应商付款', labelEn: 'Purchases' };
  }
  if (key.startsWith('invoice:')) {
    const parts = key.split(':');
    const recordId = parts[1] || undefined;
    return { kind: 'admin', tab: 'invoices', recordId, labelZh: '发票档案', labelEn: 'Invoices' };
  }
  if (key.startsWith('social-due:')) {
    return { kind: 'social', labelZh: '社媒排期', labelEn: 'Social Media' };
  }
  if (key.startsWith('clue:') || key.startsWith('decision-')) {
    const parts = key.split(':');
    const parsedPid = Number(parts[1]);
    const projectId =
      typeof meta?.projectId === 'number' && Number.isFinite(meta.projectId) && meta.projectId > 0
        ? meta.projectId
        : Number.isFinite(parsedPid) && parsedPid > 0
          ? parsedPid
          : null;
    if (projectId !== null) {
      const itemId =
        meta?.itemId ??
        (key.startsWith('decision-premise:') && parts[2] ? parts[2] : undefined);
      return {
        kind: 'project',
        projectId,
        ...(itemId ? { itemId } : {}),
        labelZh: '打开项目',
        labelEn: 'Open Project',
      };
    }
  }
  return null;
}

const REMINDER_SOURCE_EN: Record<string, string> = {
  到期日: 'Expiry Date',
  冲突待查: 'Conflict Check',
  决策执行: 'Decision Follow-up',
  决策复盘: 'Decision Review',
  决策前提: 'Decision Premise',
  行政归还: 'Equipment Return',
  手机号续费: 'SIM Renewal',
  '证照/资产到期': 'License / Asset Expiry',
  用印底单: 'Seal Receipt',
  寄样跟进: 'Sample Follow-up',
  社媒待发: 'Social Queue',
  劳动合同红线: 'Contract Redline',
  试用期转正: 'Probation Review',
  劳动合同到期: 'Contract Expiry',
  人事清单: 'HR Checklist',
  周期台账: 'Recurring Commitment',
  备用金核销: 'Advance Settlement',
  报销待审批: 'Expense Approval',
  采购到货: 'Purchase Delivery',
  请购需求日: 'Requisition Need Date',
  回款逾期: 'Overdue Receivable',
  发货跟进: 'Shipment Follow-up',
  付款签批: 'Payment Approval',
  发票核对: 'Invoice Check',
  低库存预警: 'Low Stock Alert',
};

/** Human-readable source label for a reminder (distinguishes file custom fields from module alerts & manual entries). */
export function reminderSourceLabel(
  r: { fieldId: number | null; fieldName: string | null; reminderId: number | null },
  isEn: boolean,
): string {
  if (r.fieldId !== null && r.fieldName) {
    const mapped = isEn ? (REMINDER_SOURCE_EN[r.fieldName] ?? r.fieldName) : r.fieldName;
    return isEn ? `Field "${mapped}"` : `字段「${r.fieldName}」`;
  }
  if (r.fieldName) {
    return isEn ? (REMINDER_SOURCE_EN[r.fieldName] ?? r.fieldName) : r.fieldName;
  }
  return isEn ? 'Manual' : '手动提醒';
}
