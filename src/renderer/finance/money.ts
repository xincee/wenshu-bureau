export const CURRENCY_SYMBOL: Record<string, string> = {
  CNY: '¥',
  RMB: '¥',
  USD: '$',
  EUR: '€',
  HKD: 'HK$',
  GBP: '£',
};

export function currencySym(currency: string): string {
  const c = (currency || 'CNY').toUpperCase();
  return CURRENCY_SYMBOL[c] ?? `${currency} `;
}

export function fmtMoney(cents: number, currency = 'CNY'): string {
  const n = Number.isFinite(cents) ? cents : 0;
  const val = (n / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currencySym(currency)}${val}`;
}

export function fmtCurrencyKpi(
  byCur: Record<string, number> | undefined,
  fallbackCents: number,
  fallbackCur = 'CNY',
): { main: string; hint: string } {
  const entries = Object.entries(byCur ?? {})
    .filter(([, v]) => v > 0)
    .sort(([a], [b]) => (a === 'CNY' ? -1 : b === 'CNY' ? 1 : a.localeCompare(b)));
  if (entries.length === 0) return { main: fmtMoney(fallbackCents, fallbackCur), hint: '' };
  if (entries.length === 1) return { main: fmtMoney(entries[0][1], entries[0][0]), hint: '' };
  return {
    main: fmtMoney(entries[0][1], entries[0][0]),
    hint: entries.map(([c, v]) => fmtMoney(v, c)).join(' + '),
  };
}

export function fmtBreakdownTotals(byCur: Record<string, number> | undefined, fallbackCents: number): string {
  const entries = Object.entries(byCur ?? {})
    .filter(([, v]) => v > 0)
    .sort(([a], [b]) => (a === 'CNY' ? -1 : b === 'CNY' ? 1 : a.localeCompare(b)));
  if (entries.length === 0) return fmtMoney(fallbackCents, 'CNY');
  return entries.map(([c, v]) => fmtMoney(v, c)).join(' + ');
}

export function centsToYuanInput(cents: number): string {
  if (!cents) return '';
  return (cents / 100).toFixed(2);
}

export function parseYuanToCents(raw: string): number {
  const cleaned = String(raw ?? '').replace(/[,¥￥$€\s]/g, '');
  if (!cleaned) return 0;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

export function parseUnitPriceHintCents(raw: string): number {
  const m = /(\d+(?:\.\d{1,2})?)/.exec(String(raw ?? ''));
  if (!m) return 0;
  return parseYuanToCents(m[1]);
}

export function addDaysYmd(base: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base) || !Number.isFinite(days)) return '';
  const ts = Date.parse(`${base}T00:00:00Z`) + Math.max(0, Math.floor(days)) * 86400000;
  if (Number.isNaN(ts)) return '';
  const d = new Date(ts);
  const p = (v: number) => String(v).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

export function daysDiff(base: string, target: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base) || !/^\d{4}-\d{2}-\d{2}$/.test(target)) return null;
  const a = Date.parse(`${base}T00:00:00Z`);
  const b = Date.parse(`${target}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}

export function daysUntil(targetDate: string, baseDate: string): number | null {
  return daysDiff(baseDate, targetDate);
}
