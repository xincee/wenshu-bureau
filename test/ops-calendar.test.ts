import { describe, expect, it } from 'vitest';
import { collectOpsCalendarEvents, formatOpsCalendarIcs } from '../src/core/ops-calendar';
import { savePublish } from '../src/core/publish';
import { addReminder } from '../src/core/reminders';
import { Store } from '../src/core/store';
import { saveOrder } from '../src/core/trade';
import { emptySale } from '../src/core/trade-types';
import { WASM } from './helpers';

describe('Batch B3: Unified Operations Calendar & ICS Export', () => {
  it('aggregates reminders, publish schedules, and trade due/ship dates, enforces privacy filtering, and formats valid ICS', async () => {
    const store = await Store.open(null, WASM);

    addReminder(store, {
      fileId: null,
      title: '商标续展提醒',
      dueDate: '2026-12-28',
      remindDays: [7, 1],
      note: '国家知识产权局',
    });

    savePublish(store, {
      fileId: null,
      platform: 'TikTok',
      account: '@forged_official',
      date: '2026-12-26',
      status: '待发',
    });

    saveOrder(store, {
      kind: '销售',
      company: '文枢贸易',
      party: 'Al-Noor Motors',
      number: 'HZ-2026-112',
      currency: 'USD',
      amount: '24000.00',
      date: '2026-12-10',
      due: '2026-12-29',
      owner: 'Alice',
      products: '20 inch forged wheels',
      delivery: '已排产',
      note: '',
      sale: {
        ...emptySale,
        model: 'FN-20',
        quantity: '20',
        price: '1200.00',
        shipBy: '2026-12-27',
      },
    });

    const allEvents = collectOpsCalendarEvents(store, { month: '2026-12', today: '2026-12-22' });
    expect(allEvents.some((e) => e.category === 'reminder' && e.date === '2026-12-28')).toBe(true);
    expect(allEvents.some((e) => e.category === 'social' && e.date === '2026-12-26')).toBe(true);
    expect(allEvents.some((e) => e.category === 'trade' && e.date === '2026-12-27')).toBe(true);
    expect(allEvents.some((e) => e.category === 'trade' && e.date === '2026-12-29')).toBe(true);

    const publicEvents = collectOpsCalendarEvents(store, { month: '2026-12', excludePersonal: true, today: '2026-12-22' });
    expect(publicEvents.some((e) => e.category === 'trade')).toBe(false);
    expect(publicEvents.some((e) => e.category === 'social')).toBe(true);
    expect(publicEvents.some((e) => e.category === 'reminder')).toBe(true);

    const ics = formatOpsCalendarIcs(publicEvents);
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261226');
    expect(ics).toContain('DTEND;VALUE=DATE:20261227');
    expect(ics).toContain('SUMMARY:[SOCIAL] TikTok · @forged_official');
    expect(ics.trimEnd().endsWith('END:VCALENDAR')).toBe(true);

    store.close();
  });
});
