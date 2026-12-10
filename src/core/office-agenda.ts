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
