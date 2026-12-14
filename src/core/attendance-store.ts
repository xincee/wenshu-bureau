import { carryFixedPay, newMonth, validateMonth, validMonth, type Month, type SavedMonth } from './attendance';
import type { Payroll } from './payroll';
import { assertBoardWritable, getProject } from './projects';
import type { Store } from './store';

export interface AttendanceLoadOptions {
  carryFixedPay?: boolean;
}

export interface CarryFixedPayResult {
  previousMonth: string;
  hasPrevious: boolean;
  carried: number;
  payByCode: Record<string, Payroll>;
  data: Month;
}

function prevMonthStr(month: string): string {
  const prior = new Date(month + '-01');
  prior.setUTCMonth(prior.getUTCMonth() - 1);
  return prior.toISOString().slice(0, 7);
}

function scopePrefix(store: Store, id: number | null, month: string): string {
  if ((id !== null && (!Number.isSafeInteger(id) || id <= 0)) || !validMonth(month)) {
    throw Error('项目或月份无效');
  }
  if (id !== null) {
    const project = getProject(store, id);
    if (!project || project.status !== 'active' || project.decisionClosedAt !== undefined) {
      throw Error('项目不可编辑');
    }
  }
  return id === null ? 'attendance.workbench.' : 'attendance.' + id + '.';
}

export function attendanceMonth(
  store: Store,
  id: number | null,
  month: string,
  write?: SavedMonth,
  opts?: AttendanceLoadOptions,
): SavedMonth {
  const prefix = scopePrefix(store, id, month);
  const raw = store.getKv(prefix + month);
  const current: SavedMonth | undefined = raw ? JSON.parse(raw) : undefined;
  if (write !== undefined) {
    if (id !== null) assertBoardWritable(store, id);
    if (write?.revision !== (current?.revision ?? 0)) throw Error('记录已有更新，请重新打开后核对');
    validateMonth(write.data);
    if (write.data.month !== month) throw Error('月份不一致');
    const next = { revision: write.revision + 1, data: write.data };
    store.setKv(prefix + month, JSON.stringify(next));
    store.save();
    return next;
  }
  if (current) {
    validateMonth(current.data);
    return current;
  }
  const previous = store.getKv(prefix + prevMonthStr(month));
  return {
    revision: 0,
    data: newMonth(month, previous ? JSON.parse(previous).data : undefined, {
      carryFixedPay: opts?.carryFixedPay ?? false,
    }),
  };
}

export function loadAttendanceMonth(
  store: Store,
  id: number | null,
  month: string,
  opts?: AttendanceLoadOptions,
): SavedMonth {
  return attendanceMonth(store, id, month, undefined, opts);
}

export function applyCarryFixedPay(
  store: Store,
  id: number | null,
  month: string,
): CarryFixedPayResult {
  const prefix = scopePrefix(store, id, month);
  const previousMonth = prevMonthStr(month);
  const prevRaw = store.getKv(prefix + previousMonth);
  const prevData: Month | undefined = prevRaw ? JSON.parse(prevRaw).data : undefined;
  const curRaw = store.getKv(prefix + month);
  const baseData: Month = curRaw
    ? JSON.parse(curRaw).data
    : newMonth(month, prevData, { carryFixedPay: false });
  validateMonth(baseData);

  const payByCode: Record<string, Payroll> = {};
  if (prevData) {
    for (const p of prevData.people) {
      const carried = carryFixedPay(p.pay);
      if (carried) payByCode[p.code] = carried;
    }
  }

  let carried = 0;
  const people = baseData.people.map((person) => {
    const fixed = payByCode[person.code];
    if (!fixed) return person;
    carried += 1;
    if (person.pay) {
      return {
        ...person,
        pay: {
          ...person.pay,
          salary: fixed.salary,
          basis: fixed.basis,
          custom: fixed.custom,
          personal: [...fixed.personal],
          company: [...fixed.company],
        },
      };
    }
    return { ...person, pay: fixed };
  });

  const data: Month = { ...baseData, people };
  validateMonth(data);
  return {
    previousMonth,
    hasPrevious: !!prevData,
    carried,
    payByCode,
    data,
  };
}
