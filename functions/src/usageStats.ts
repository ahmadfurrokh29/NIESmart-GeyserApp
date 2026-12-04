/**
 * Week / month / year summaries of the saved daily usage
 * (usage/{deviceId}/days/{YYYY-MM-DD}). Pure, no Firebase; tested in
 * usageStats.test.ts. Used by the Energy Usage screen (app/settings/energy.tsx).
 *
 * Dates are plain "YYYY-MM-DD" strings in the geyser's timezone (the same
 * keys the usage tracker writes); all calendar maths is done on UTC dates so
 * the phone's own timezone can't shift anything.
 *
 * Weeks run Monday to Sunday.
 */
import { DayUsage } from './usageLogic';

export type UsagePeriod = 'week' | 'month' | 'year';

export interface UsageBucket {
  /** "YYYY-MM-DD" (week, month) or "YYYY-MM" (year). */
  key: string;
  /** Axis label: "Mon", "1", "Jan". */
  label: string;
  /** Longer label for the tooltip and list: "Mon 24 Nov", "Nov 2026". */
  longLabel: string;
  gasSeconds: number;
  electricSeconds: number;
  /** After today: nothing can have happened yet. */
  future: boolean;
}

export interface PeriodComparison {
  /** Total of the previous period (up to the same point when this one is still running). */
  previousSeconds: number;
  /** Change in %, or null when the previous period had no usage. */
  percent: number | null;
}

export interface PeriodSummary {
  period: UsagePeriod;
  /** 0 = the current week/month/year, -1 = the one before, ... */
  offset: number;
  start: string;
  end: string;
  /** "24 – 30 Nov 2026", "November 2026", "2026". */
  title: string;
  buckets: UsageBucket[];
  totals: DayUsage;
  /** Average per day (week, month) or per month (year), over the part that has passed. */
  averageSeconds: number;
  averageUnit: 'day' | 'month';
  /** This period contains today. */
  inProgress: boolean;
  comparison: PeriodComparison;
}

/** Changes smaller than this (in %) are shown as "about the same". */
export const SAME_THRESHOLD_PERCENT = 2;

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const pad = (n: number) => String(n).padStart(2, '0');

interface YMD {
  y: number;
  m: number; // 1-12
  d: number;
}

function parse(date: string): YMD {
  const [y, m, d] = date.split('-').map(Number);
  return { y, m, d };
}

function format({ y, m, d }: YMD): string {
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Normalises overflowing days/months (e.g. day 0, month 13). */
function make(y: number, m: number, d: number): YMD {
  const t = new Date(Date.UTC(y, m - 1, d));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

function weekday(date: YMD): number {
  return new Date(Date.UTC(date.y, date.m - 1, date.d)).getUTCDay();
}

export function addDays(date: string, days: number): string {
  const p = parse(date);
  return format(make(p.y, p.m, p.d + days));
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Same calendar day `months` months later, clamped (31 Mar - 1 month = 28/29 Feb). */
function addMonthsClamped(date: string, months: number): string {
  const p = parse(date);
  const first = make(p.y, p.m + months, 1);
  return format({ ...first, d: Math.min(p.d, daysInMonth(first.y, first.m)) });
}

function periodBounds(period: UsagePeriod, today: string, offset: number): { start: string; end: string } {
  const t = parse(today);
  if (period === 'week') {
    const monday = addDays(today, -((weekday(t) + 6) % 7));
    const start = addDays(monday, 7 * offset);
    return { start, end: addDays(start, 6) };
  }
  if (period === 'month') {
    const first = make(t.y, t.m + offset, 1);
    return { start: format(first), end: format({ ...first, d: daysInMonth(first.y, first.m) }) };
  }
  const y = t.y + offset;
  return { start: `${y}-01-01`, end: `${y}-12-31` };
}

function titleFor(period: UsagePeriod, start: string, end: string): string {
  const s = parse(start);
  const e = parse(end);
  if (period === 'year') return String(s.y);
  if (period === 'month') return `${MONTHS_LONG[s.m - 1]} ${s.y}`;
  if (s.y !== e.y) return `${s.d} ${MONTHS_SHORT[s.m - 1]} ${s.y} – ${e.d} ${MONTHS_SHORT[e.m - 1]} ${e.y}`;
  if (s.m !== e.m) return `${s.d} ${MONTHS_SHORT[s.m - 1]} – ${e.d} ${MONTHS_SHORT[e.m - 1]} ${e.y}`;
  return `${s.d} – ${e.d} ${MONTHS_SHORT[s.m - 1]} ${s.y}`;
}

function readDay(days: Record<string, unknown>, date: string): DayUsage {
  const raw = days[date];
  const day = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    gasSeconds: Math.max(0, Number(day.gasSeconds) || 0),
    electricSeconds: Math.max(0, Number(day.electricSeconds) || 0),
  };
}

/** Sum of the saved days from `start` to `end` (inclusive). */
function sumDays(days: Record<string, unknown>, start: string, end: string): DayUsage {
  const total: DayUsage = { gasSeconds: 0, electricSeconds: 0 };
  for (const [date] of Object.entries(days)) {
    if (date < start || date > end) continue;
    const day = readDay(days, date);
    total.gasSeconds += day.gasSeconds;
    total.electricSeconds += day.electricSeconds;
  }
  return total;
}

function buildBuckets(
  period: UsagePeriod,
  start: string,
  end: string,
  today: string,
  days: Record<string, unknown>,
): UsageBucket[] {
  if (period === 'year') {
    const y = parse(start).y;
    return MONTHS_SHORT.map((label, i) => {
      const m = i + 1;
      const first = `${y}-${pad(m)}-01`;
      const last = `${y}-${pad(m)}-${pad(daysInMonth(y, m))}`;
      return {
        key: `${y}-${pad(m)}`,
        label,
        longLabel: `${label} ${y}`,
        ...sumDays(days, first, last),
        future: first > today,
      };
    });
  }
  const buckets: UsageBucket[] = [];
  for (let date = start; date <= end; date = addDays(date, 1)) {
    const p = parse(date);
    const wd = WEEKDAYS_SHORT[weekday(p)];
    buckets.push({
      key: date,
      label: period === 'week' ? wd : String(p.d),
      longLabel: `${wd} ${p.d} ${MONTHS_SHORT[p.m - 1]}`,
      ...readDay(days, date),
      future: date > today,
    });
  }
  return buckets;
}

/** "the same point" in the previous period: one week/month/year before `date`. */
function shiftBack(period: UsagePeriod, date: string): string {
  if (period === 'week') return addDays(date, -7);
  if (period === 'month') return addMonthsClamped(date, -1);
  return addMonthsClamped(date, -12);
}

export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

/**
 * Summary of one week/month/year. `days` is usage/{deviceId}/days (it may
 * hold more dates than needed; only the right ones are used). `today` is the
 * geyser's local date; it should already include the running session.
 */
export function summarizePeriod(
  period: UsagePeriod,
  offset: number,
  today: string,
  days: Record<string, unknown> | null | undefined,
): PeriodSummary {
  const data = days ?? {};
  const { start, end } = periodBounds(period, today, offset);
  const buckets = buildBuckets(period, start, end, today, data);
  const totals = sumDays(data, start, end);
  const inProgress = start <= today && today <= end;
  const total = totals.gasSeconds + totals.electricSeconds;

  // Average over the days (or months, for a year) that have passed.
  const elapsed = buckets.filter((b) => !b.future).length;
  const averageSeconds = elapsed > 0 ? Math.round(total / elapsed) : 0;

  // Previous period: up to the same point while this one is still running.
  const prev = periodBounds(period, today, offset - 1);
  const prevEnd = inProgress ? shiftBack(period, today) : prev.end;
  const previous = sumDays(data, prev.start, prevEnd < prev.end ? prevEnd : prev.end);
  const previousSeconds = previous.gasSeconds + previous.electricSeconds;

  return {
    period,
    offset,
    start,
    end,
    title: titleFor(period, start, end),
    buckets,
    totals,
    averageSeconds,
    averageUnit: period === 'year' ? 'month' : 'day',
    inProgress,
    comparison: { previousSeconds, percent: percentChange(total, previousSeconds) },
  };
}

/** Oldest and newest date the screen needs for this period and the one before. */
export function rangeNeeded(period: UsagePeriod, offset: number, today: string): { from: string; to: string } {
  return {
    from: periodBounds(period, today, offset - 1).start,
    to: periodBounds(period, today, offset).end,
  };
}

/** "previous week" / "last month" wording for the comparison line. */
export function previousLabel(period: UsagePeriod, offset: number): string {
  const unit = period === 'week' ? 'week' : period === 'month' ? 'month' : 'year';
  return offset === 0 ? `last ${unit}` : `the ${unit} before`;
}
