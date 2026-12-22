import { addDays, isYmd } from './calendar';
import { listPublish } from './publish';
import { listReminders, routeForReminder, type ReminderRoute } from './reminders';
import type { Store } from './store';
import { tradeList } from './trade';

export type OpsCalCategory = 'reminder' | 'social' | 'trade' | 'hr' | 'commitment' | 'expense' | 'procurement' | 'admin';

export interface OpsCalendarEvent {
  id: string;
  date: string;
  category: OpsCalCategory;
  title: string;
  detail: string;
  fileId: number | null;
  route: ReminderRoute | null;
  sensitive: boolean;
  status: string;
}

const SENSITIVE_CATEGORIES = new Set<OpsCalCategory>(['hr', 'expense', 'commitment', 'trade']);

function inferCategoryFromReminderKey(key: string): OpsCalCategory {
  if (key.startsWith('hr-')) return 'hr';
  if (key.startsWith('admin-commit:')) return 'commitment';
  if (key.startsWith('admin-advance:') || key.startsWith('admin-expense-')) return 'expense';
  if (key.startsWith('admin-req-')) return 'procurement';
  if (key.startsWith('admin-')) return 'admin';
  if (key.startsWith('trade-') || key.startsWith('agenda-')) return 'trade';
  return 'reminder';
}

export function collectOpsCalendarEvents(
  store: Store,
  opts: { month?: string; excludePersonal?: boolean; today?: string } = {},
): OpsCalendarEvent[] {
  const events: OpsCalendarEvent[] = [];

  for (const r of listReminders(store, opts.today)) {
    if (!isYmd(r.dueDate)) continue;
    const category = inferCategoryFromReminderKey(r.key);
    const sensitive = SENSITIVE_CATEGORIES.has(category);
    events.push({
      id: `rem:${r.key}`,
      date: r.dueDate,
      category,
      title: r.title,
      detail: r.note || r.fieldName || '',
      fileId: r.fileId,
      route: routeForReminder(r.key, r),
      sensitive,
      status: r.status,
    });
  }

  for (const p of listPublish(store)) {
    if (!isYmd(p.date)) continue;
    const title = [p.platform, p.account || p.brand || p.fileName || '社媒排期'].filter(Boolean).join(' · ');
    events.push({
      id: `pub:${p.id}`,
      date: p.date,
      category: 'social',
      title,
      detail: [p.status, p.caption].filter(Boolean).join(' · '),
      fileId: p.fileId,
      route: null,
      sensitive: false,
      status: p.status,
    });
  }

  for (const o of tradeList(store)) {
    if (isYmd(o.due)) {
      events.push({
        id: `trade-due:${o.id}`,
        date: o.due,
        category: 'trade',
        title: `${o.kind}到期 · ${o.number || o.party}`,
        detail: [o.party, o.products, `${o.currency} ${o.amount}`].filter(Boolean).join(' · '),
        fileId: null,
        route: {
          kind: 'admin',
          tab: o.kind === '销售' ? 'sales' : 'purchases',
          recordId: o.id,
          labelZh: o.kind === '销售' ? '打开销售台账' : '打开采购台账',
          labelEn: o.kind === '销售' ? 'Open Sales Ledger' : 'Open Purchases Ledger',
        },
        sensitive: true,
        status: o.balance > 0 ? 'open' : 'done',
      });
    }
    const shipBy = o.sale?.shipBy ?? '';
    if (isYmd(shipBy) && shipBy !== o.due) {
      events.push({
        id: `trade-ship:${o.id}`,
        date: shipBy,
        category: 'trade',
        title: `预计发货 · ${o.number || o.party}`,
        detail: [o.party, o.delivery, o.products].filter(Boolean).join(' · '),
        fileId: null,
        route: {
          kind: 'admin',
          tab: 'sales',
          recordId: o.id,
          labelZh: '打开销售台账',
          labelEn: 'Open Sales Ledger',
        },
        sensitive: true,
        status: o.delivery || 'scheduled',
      });
    }
  }

  const month = opts.month?.trim();
  return events
    .filter((ev) => (!opts.excludePersonal || !ev.sensitive) && (!month || ev.date.startsWith(month)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.category.localeCompare(b.category) || a.title.localeCompare(b.title, 'zh-CN'));
}

function escapeIcs(raw: string): string {
  return String(raw ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function formatOpsCalendarIcs(events: OpsCalendarEvent[], calName = '文枢 · Bureau 运营日历'): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Wenshu Bureau//Ops Calendar//ZH',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escapeIcs(calName)}`,
  ];
  for (const ev of events) {
    if (!isYmd(ev.date)) continue;
    const startCompact = ev.date.replaceAll('-', '');
    const nextDay = addDays(ev.date, 1).replaceAll('-', '');
    const uid = `${ev.id.replace(/[^A-Za-z0-9._:-]/g, '_')}@wenshu.local`;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTART;VALUE=DATE:${startCompact}`,
      `DTEND;VALUE=DATE:${nextDay}`,
      `SUMMARY:${escapeIcs(`[${ev.category.toUpperCase()}] ${ev.title}`)}`,
      `DESCRIPTION:${escapeIcs(ev.detail || ev.title)}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR', '');
  return lines.join('\r\n');
}
