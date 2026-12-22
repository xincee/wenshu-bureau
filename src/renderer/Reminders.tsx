import React, { useEffect, useMemo, useState } from 'react';
import { api, daysText, reminderSourceLabel, routeForReminder, today, type OpsCalCategory, type OpsCalendarEvent, type ReminderItem, type ReminderRoute } from './api';
import { useLocale } from './i18n';
import { attempt, confirmDialog, Icon, Modal, toast } from './ui';

const GROUPS: { key: string; zh: string; en: string; match: (r: ReminderItem) => boolean }[] = [
  { key: 'now', zh: '需要处理', en: 'Action Required', match: (r) => r.status === 'overdue' || r.status === 'due' || r.status === 'active' },
  { key: 'upcoming', zh: '以后到期', en: 'Upcoming', match: (r) => r.status === 'upcoming' },
  { key: 'snoozed', zh: '已推迟', en: 'Snoozed', match: (r) => r.status === 'snoozed' },
  { key: 'done', zh: '已处理', en: 'Completed', match: (r) => r.status === 'done' },
];

const STATUS_LABEL: Record<string, [string, string]> = {
  overdue: ['已过期', 'Overdue'],
  due: ['今天到期', 'Due Today'],
  active: ['提醒中', 'Active'],
  upcoming: ['未到提醒期', 'Upcoming'],
  snoozed: ['已推迟', 'Snoozed'],
  done: ['已处理', 'Done'],
};

const OP_CAT_LABEL: Record<OpsCalCategory, [string, string]> = {
  reminder: ['文件到期', 'File Expiry'],
  social: ['社媒排期', 'Social'],
  trade: ['外贸/采购', 'Trade'],
  hr: ['人事合同', 'HR'],
  commitment: ['固定支出', 'Commitment'],
  expense: ['报销/备用金', 'Expense'],
  procurement: ['请购到货', 'Procurement'],
  admin: ['行政借还', 'Admin'],
};

function shiftMonth(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function buildCalendarCells(ym: string): { date: string; dayNum: number }[] {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7; // Monday = 0
  const totalDays = new Date(y, m, 0).getDate();
  const cells: { date: string; dayNum: number }[] = [];
  for (let i = 0; i < firstDow; i++) cells.push({ date: '', dayNum: 0 });
  for (let d = 1; d <= totalDays; d++) {
    cells.push({ date: `${ym}-${String(d).padStart(2, '0')}`, dayNum: d });
  }
  while (cells.length % 7 !== 0) cells.push({ date: '', dayNum: 0 });
  return cells;
}

export function RemindersView({
  dataVersion,
  privacyMode = false,
  onSelect,
  onNavigate,
  onChanged,
}: {
  dataVersion: number;
  privacyMode?: boolean;
  onSelect: (id: number) => void;
  onNavigate?: (route: ReminderRoute) => void;
  onChanged: () => void;
}) {
  const { isEn, bi } = useLocale();
  const [list, setList] = useState<ReminderItem[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [calMonth, setCalMonth] = useState(() => today().slice(0, 7));
  const [calEvents, setCalEvents] = useState<OpsCalendarEvent[]>([]);
  const [catFilter, setCatFilter] = useState<OpsCalCategory | ''>('');
  const [selectedDay, setSelectedDay] = useState(() => today());

  const load = async () => setList(await api.reminders());
  useEffect(() => {
    void load();
  }, [dataVersion]);

  useEffect(() => {
    if (viewMode !== 'calendar') return;
    let alive = true;
    void api.opsCalendar({ month: calMonth, excludePersonal: privacyMode }).then((evs) => {
      if (alive) setCalEvents(evs);
    }).catch(() => {
      if (alive) setCalEvents([]);
    });
    return () => { alive = false; };
  }, [viewMode, calMonth, dataVersion, privacyMode]);

  const filteredCalEvents = useMemo(
    () => (catFilter ? calEvents.filter((e) => e.category === catFilter) : calEvents),
    [calEvents, catFilter],
  );
  const eventsByDay = useMemo(() => {
    const m = new Map<string, OpsCalendarEvent[]>();
    for (const ev of filteredCalEvents) {
      const arr = m.get(ev.date) ?? [];
      arr.push(ev);
      m.set(ev.date, arr);
    }
    return m;
  }, [filteredCalEvents]);
  const calCells = useMemo(() => buildCalendarCells(calMonth), [calMonth]);
  const dayAgenda = eventsByDay.get(selectedDay) ?? [];
  const todayStr = today();

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    await attempt(fn, ok);
    await load();
    onChanged();
  };
  return (
    <div className="page" data-testid="reminders">
      <div className="row between center wrap gap">
        <div>
          <h2>{bi('到期提醒与运营日历', 'Reminders & Ops Calendar')}</h2>
          <p className="muted small">{bi('文件到期、发薪排期、外贸交付与社媒日历统一总览', 'Unified timeline for expiry alerts, shipments, bills & social schedule')}</p>
        </div>
        <div className="row gap center">
          <div className="seg">
            <button
              type="button"
              className={viewMode === 'list' ? 'on' : ''}
              onClick={() => setViewMode('list')}
              data-testid="reminders-view-list"
            >
              {bi('列表', 'List')}
            </button>
            <button
              type="button"
              className={viewMode === 'calendar' ? 'on' : ''}
              onClick={() => setViewMode('calendar')}
              data-testid="reminders-view-calendar"
            >
              {bi('运营日历', 'Ops Calendar')}
            </button>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              void attempt(async () => {
                const res = await api.opsCalendarExportIcs({ month: viewMode === 'calendar' ? calMonth : undefined, excludePersonal: privacyMode });
                if (res) toast(bi(`已导出 ${res.count} 条日程到 ${res.file}`, `Exported ${res.count} events to ${res.file}`), 'ok');
              })
            }
            data-testid="reminders-export-ics"
          >
            <Icon name="open" size={14} /> {bi('导出 .ics', 'Export .ics')}
          </button>
          <button className="btn btn-primary" onClick={() => setAdding(true)} data-testid="reminder-add"><Icon name="plus" size={14} /> {bi('手动加提醒', 'Add Reminder')}</button>
        </div>
      </div>
      {viewMode === 'calendar' && (
        <div className="opscal-wrap" data-testid="ops-calendar-view">
          <div className="cal-nav row between center wrap gap">
            <div className="row gap center">
              <button type="button" className="btn btn-sm" onClick={() => setCalMonth((m) => shiftMonth(m, -1))}>{bi('上月', 'Prev')}</button>
              <b className="mono">{calMonth}</b>
              <button type="button" className="btn btn-sm" onClick={() => { const cur = today().slice(0, 7); setCalMonth(cur); setSelectedDay(today()); }}>{bi('本月', 'This Month')}</button>
              <button type="button" className="btn btn-sm" onClick={() => setCalMonth((m) => shiftMonth(m, 1))}>{bi('下月', 'Next')}</button>
              <span className="muted small">· {bi(`本月共 ${filteredCalEvents.length} 项日程`, `${filteredCalEvents.length} event(s) this month`)}</span>
            </div>
            <div className="row gap wrap">
              <button type="button" className={`chip ${catFilter === '' ? 'on' : ''}`} onClick={() => setCatFilter('')}>{bi('全部', 'All')}</button>
              {(Object.keys(OP_CAT_LABEL) as OpsCalCategory[])
                .filter((k) => !privacyMode || !['hr', 'expense', 'commitment', 'trade'].includes(k))
                .map((k) => (
                  <button key={k} type="button" className={`chip ${catFilter === k ? 'on' : ''}`} onClick={() => setCatFilter(catFilter === k ? '' : k)}>
                    {bi(OP_CAT_LABEL[k][0], OP_CAT_LABEL[k][1])}
                  </button>
                ))}
            </div>
          </div>
          <div className="cal-grid">
            {(isEn ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] : ['周一', '周二', '周三', '周四', '周五', '周六', '周日']).map((w) => (
              <div key={w} className="cal-wk">{w}</div>
            ))}
            {calCells.map((cell, idx) => {
              if (!cell.date) return <div key={`b-${idx}`} className="cal-day blank" />;
              const evs = eventsByDay.get(cell.date) ?? [];
              const isToday = cell.date === todayStr;
              const isSel = cell.date === selectedDay;
              return (
                <div
                  key={cell.date}
                  className={`cal-day opscal-day ${isToday ? 'today' : ''} ${isSel ? 'is-selected' : ''}`}
                  onClick={() => setSelectedDay(cell.date)}
                >
                  <div className="cal-day-head">
                    <span className="cal-num">{cell.dayNum}</span>
                    {evs.length > 0 && <span className="muted small">{evs.length}</span>}
                  </div>
                  {evs.slice(0, 3).map((ev) => (
                    <button
                      key={ev.id}
                      type="button"
                      className={`opscal-chip cat-${ev.category}`}
                      title={`${ev.title}${ev.detail ? ` — ${ev.detail}` : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedDay(cell.date);
                        if (ev.fileId) onSelect(ev.fileId);
                        else if (ev.route && onNavigate) onNavigate(ev.route);
                      }}
                    >
                      {ev.title}
                    </button>
                  ))}
                  {evs.length > 3 && <span className="muted small">+{evs.length - 3}…</span>}
                </div>
              );
            })}
          </div>
          <div className="opscal-agenda">
            <h4>{selectedDay} {bi(`日程明细 (${dayAgenda.length})`, `Agenda (${dayAgenda.length})`)}</h4>
            {!dayAgenda.length ? (
              <p className="muted small">{bi('这一天暂无排期或到期事项。', 'No scheduled events on this date.')}</p>
            ) : (
              <div className="opscal-agenda-list">
                {dayAgenda.map((ev) => (
                  <div key={ev.id} className="opscal-agenda-row row between center gap">
                    <div>
                      <span className={`opscal-chip cat-${ev.category}`}>{bi(OP_CAT_LABEL[ev.category][0], OP_CAT_LABEL[ev.category][1])}</span>{' '}
                      <b>{ev.title}</b>
                      {ev.detail && <span className="muted small"> · {ev.detail}</span>}
                    </div>
                    <div className="row gap">
                      {ev.fileId && (
                        <button type="button" className="btn btn-xs" onClick={() => onSelect(ev.fileId!)}>{bi('看文件', 'Open File')}</button>
                      )}
                      {ev.route && onNavigate && (
                        <button type="button" className="btn btn-xs" onClick={() => onNavigate(ev.route!)}>{bi(ev.route.labelZh, ev.route.labelEn)}</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {viewMode === 'list' && list === null && <div className="muted">{bi('加载中…', 'Loading…')}</div>}
      {viewMode === 'list' && list?.length === 0 && (
        <div className="empty-state"><p>{bi('还没有提醒。在 设置 → 自定义字段 里给日期字段（例如「到期日」）设置提醒天数，然后在文件详情里填上日期。', 'No reminders yet. Configure lead days on a Date field in Settings → Custom Fields or add one manually.')}</p></div>
      )}
      {viewMode === 'list' && list && GROUPS.map((g) => {
        const items = list.filter(g.match);
        if (!items.length) return null;
        if (g.key === 'done' && !showDone) {
          return <button key={g.key} className="link" onClick={() => setShowDone(true)}>{bi(`显示已处理的 ${items.length} 项`, `Show ${items.length} completed`)}</button>;
        }
        return (
          <div key={g.key} className="rem-group">
            <h3>{bi(g.zh, g.en)} <span className="muted">({items.length})</span></h3>
            <table className="plan-table rem-table">
              <thead><tr><th style={{ width: 120 }}>{bi('到期', 'Due Date')}</th><th>{bi('事项', 'Item')}</th><th>{bi('文件 / 入口', 'File / Link')}</th><th>{bi('提醒', 'Alert')}</th><th style={{ width: 260 }} /></tr></thead>
              <tbody>
                {items.map((r) => {
                  const stLbl = STATUS_LABEL[r.status];
                  const route = routeForReminder(r.key, r);
                  const srcLbl = reminderSourceLabel(r, isEn);
                  return (
                    <tr key={r.key} className={`st-${r.status}`} data-testid="reminder-row">
                      <td><b>{r.dueDate}</b><div className={`small ${r.daysLeft <= 0 ? 'warn-text' : 'muted'}`}>{daysText(r.daysLeft)}</div></td>
                      <td><b>{r.title}</b><div className="muted small">{srcLbl}{r.note ? ` · ${r.note}` : ''}</div></td>
                      <td>
                        {r.fileId ? (
                          <div>
                            <button className="link" onClick={() => onSelect(r.fileId!)}>{r.fileName}</button>
                            {route && onNavigate && (
                              <div>
                                <button className="link small muted" onClick={() => onNavigate(route)} data-testid="reminder-route-link">
                                  {bi(route.labelZh, route.labelEn)}
                                </button>
                              </div>
                            )}
                          </div>
                        ) : route && onNavigate ? (
                          <button className="link" onClick={() => onNavigate(route)} data-testid="reminder-route-link">
                            {bi(route.labelZh, route.labelEn)}
                          </button>
                        ) : (
                          <span className="muted">{r.fileName || '—'}</span>
                        )}
                      </td>
                      <td className="small"><span className={`status-pill s-${r.status}`}>{stLbl ? bi(stLbl[0], stLbl[1]) : r.status}</span><div className="muted">{bi(`提前 ${r.remindDays.join(' / ')} 天`, `${r.remindDays.join(' / ')}d before`)}{r.snoozeUntil ? bi(`，推迟到 ${r.snoozeUntil}`, `, snoozed until ${r.snoozeUntil}`) : ''}</div></td>
                      <td className="nowrap">
                        {r.status === 'done' || r.status === 'snoozed' ? (
                          <button className="btn btn-xs" onClick={() => act(() => api.reminderReopen(r.key))}>{bi('恢复提醒', 'Reopen')}</button>
                        ) : (
                          <>
                            <button className="btn btn-xs btn-accent" onClick={() => act(() => api.reminderDone(r.key), bi('已标为处理完', 'Marked done'))} data-testid="reminder-done"><Icon name="check" size={12} /> {bi('已处理', 'Done')}</button>{' '}
                            <select className="input input-xs" value="" onChange={(e) => e.target.value && act(() => api.reminderSnooze(r.key, Number(e.target.value)), bi('已推迟', 'Snoozed'))} data-testid="reminder-snooze">
                              <option value="">{bi('推迟…', 'Snooze…')}</option>
                              <option value="1">{bi('明天再提醒', 'Tomorrow')}</option>
                              <option value="3">{bi('3 天后', '3 days')}</option>
                              <option value="7">{bi('7 天后', '7 days')}</option>
                              <option value="30">{bi('30 天后', '30 days')}</option>
                            </select>
                          </>
                        )}{' '}
                        {r.reminderId && (
                          <button className="btn btn-xs" onClick={async () => { if (await confirmDialog(bi('删除提醒', 'Delete Reminder'), bi(`删除手动提醒「${r.title}」？`, `Delete reminder "${r.title}"?`), bi('删除', 'Delete'), true)) await act(() => api.deleteReminder(r.reminderId!)); }}>{bi('删除', 'Delete')}</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })}
      {adding && <AddReminderModal onClose={() => setAdding(false)} onDone={() => { void load(); onChanged(); }} />}
    </div>
  );
}

export function AddReminderModal({ fileId = null, fileName, onClose, onDone }: { fileId?: number | null; fileName?: string; onClose: () => void; onDone: () => void }) {
  const { bi } = useLocale();
  const [title, setTitle] = useState(fileName ? `${fileName.replace(/\.[^.]+$/, '')}${bi(' 到期', ' Due')}` : '');
  const [date, setDate] = useState('');
  const [days, setDays] = useState('30, 7, 1');
  const [note, setNote] = useState('');
  const save = async () => {
    const r = await attempt(() => api.addReminder({ fileId, title, dueDate: date, remindDays: days.split(/[,，\s]+/).filter(Boolean).map(Number), note }), bi('已添加提醒', 'Reminder added'));
    if (r !== undefined) {
      onDone();
      onClose();
    }
  };
  return (
    <Modal title={<><Icon name="bell" /> {bi('添加提醒', 'Add Reminder')}{fileName ? `：${fileName}` : ''}</>} onClose={onClose} width={480}
      footer={<><button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button><button className="btn btn-primary" onClick={save} data-testid="reminder-save">{bi('保存', 'Save')}</button></>}>
      <label className="form-row"><span>{bi('事项', 'Title')}</span><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={bi('如：沙特客户合同续签、营业执照年检', 'e.g. Contract renewal, Business license audit')} autoFocus /></label>
      <label className="form-row"><span>{bi('到期日期', 'Due Date')}</span><input className="input" type="date" min={today()} value={date} onChange={(e) => setDate(e.target.value)} data-testid="reminder-date" /></label>
      <label className="form-row"><span>{bi('提前几天提醒（逗号分开）', 'Lead Days (comma-separated)')}</span><input className="input" value={days} onChange={(e) => setDays(e.target.value)} /></label>
      <label className="form-row"><span>{bi('备注', 'Note')}</span><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></label>
    </Modal>
  );
}
