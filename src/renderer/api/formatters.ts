import { getCurrentLocale } from '../i18n';

export const mediaUrl = (id: number) => `suku://app/media/${id}`;
export const thumbUrl = (id: number, v: number | string = '') => `suku://app/thumb/${id}.jpg?v=${v}`;
export const stripUrl = (id: number, v: number | string = '') => `suku://app/strip/${id}.jpg?v=${v}`;

export function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function fmtDate(ms: number | null | undefined, withTime = false): string {
  if (!ms) return '';
  const d = new Date(ms);
  const p = (x: number) => String(x).padStart(2, '0');
  const s = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return withTime ? `${s} ${p(d.getHours())}:${p(d.getMinutes())}` : s;
}

/** Today as YYYY-MM-DD (local time). */
export function today(): string {
  return fmtDate(Date.now());
}

export function daysText(n: number): string {
  if (getCurrentLocale() === 'en') {
    if (n < 0) return `${-n}d overdue`;
    if (n === 0) return 'Due today';
    return `In ${n}d`;
  }
  if (n < 0) return `已过期 ${-n} 天`;
  if (n === 0) return '今天到期';
  return `还有 ${n} 天`;
}

export function fmtDuration(sec: number | null | undefined): string {
  if (!sec || !Number.isFinite(sec)) return '';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const p = (x: number) => String(x).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(r)}` : `${m}:${p(r)}`;
}
