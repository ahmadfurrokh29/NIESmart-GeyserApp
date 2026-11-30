/**
 * Pure "today's usage" logic: no Firebase calls here, so it can be unit-tested
 * and shared by the app (now) and a Cloud Function (later), like scheduleLogic.
 *
 * The HARDWARE (ESP32) writes DEVICES/{deviceId}/Heat_source:
 *   0 = the geyser is heating with GAS
 *   1 = the geyser is heating with ELECTRICITY
 * (In hybrid mode the hardware decides which one it is using right now.)
 *
 * Time counts while `isOn` is true AND `Heat_source` is 0 or 1. It stops when
 * `isOn` becomes false or `Heat_source` changes (then a new count starts for
 * the new source).
 *
 * Firebase layout (written by the app, never by the hardware):
 *   usage/{deviceId}/session            the count running right now
 *     { source: 0 | 1, since: ms, seenAt: ms }
 *   usage/{deviceId}/days/{YYYY-MM-DD}  totals per local day (Asia/Karachi)
 *     { gasSeconds, electricSeconds }
 *
 * `seenAt` is a heartbeat: the last time an app confirmed the geyser was still
 * heating with that source. If nobody was watching for a while (phone off, app
 * closed), the time is only counted up to `seenAt`, never guessed.
 */
import { DEFAULT_TIMEZONE, getLocalNow } from './scheduleLogic';

export const HEAT_SOURCE_GAS = 0;
export const HEAT_SOURCE_ELECTRIC = 1;
export type HeatSource = typeof HEAT_SOURCE_GAS | typeof HEAT_SOURCE_ELECTRIC;

/** Update the heartbeat at most this often (fewer database writes). */
export const HEARTBEAT_MS = 60_000;
/** A heartbeat older than this means nobody was watching: stop counting at `seenAt`. */
export const MAX_GAP_MS = 3 * 60_000;

export interface UsageSession {
  source: HeatSource;
  /** When this count started (ms since 1970). */
  since: number;
  /** Last time an app confirmed it was still running (ms since 1970). */
  seenAt: number;
}

export interface DayUsage {
  gasSeconds: number;
  electricSeconds: number;
}

/** The device fields this logic reads. */
export interface UsageDeviceState {
  isOn?: boolean;
  Heat_source?: unknown;
}

export interface UsagePlan {
  /** True when `usage/{id}/session` must be written (to `session`). */
  sessionChanged: boolean;
  /** The new session, or null when nothing is being counted. */
  session: UsageSession | null;
  /** Seconds to ADD per local day, e.g. { "2026-11-29": { gasSeconds: 120 } }. */
  add: Record<string, Partial<DayUsage>>;
}

/** Which source is heating right now, or null when nothing should be counted. */
export function activeHeatSource(device: UsageDeviceState | null | undefined): HeatSource | null {
  if (device?.isOn !== true) return null;
  const value = Number(device.Heat_source);
  if (device.Heat_source === null || device.Heat_source === undefined || device.Heat_source === '') return null;
  if (value === HEAT_SOURCE_GAS || value === HEAT_SOURCE_ELECTRIC) return value;
  return null;
}

/** Reads a stored session, or null if it is missing or broken. */
export function parseSession(value: unknown): UsageSession | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const source = Number(v.source);
  const since = Number(v.since);
  const seenAt = Number(v.seenAt ?? v.since);
  if (source !== HEAT_SOURCE_GAS && source !== HEAT_SOURCE_ELECTRIC) return null;
  if (!Number.isFinite(since) || !Number.isFinite(seenAt) || seenAt < since) return null;
  return { source, since, seenAt };
}

/** Start of the next local day after `t` (ms). Time zones here have whole-minute offsets. */
function nextLocalMidnight(t: number, timeZone: string): number {
  const { minuteOfDay } = getLocalNow(new Date(t), timeZone);
  return t - (t % 60_000) - minuteOfDay * 60_000 + 24 * 60 * 60_000;
}

/** Splits the time from `from` to `to` into seconds per local day. */
export function splitByDay(from: number, to: number, timeZone: string = DEFAULT_TIMEZONE): Record<string, number> {
  const result: Record<string, number> = {};
  if (!(to > from)) return result;
  let start = from;
  while (start < to) {
    const date = getLocalNow(new Date(start), timeZone).today.date;
    const end = Math.min(to, nextLocalMidnight(start, timeZone));
    result[date] = (result[date] ?? 0) + (end - start) / 1000;
    start = end;
  }
  for (const date of Object.keys(result)) result[date] = Math.round(result[date]);
  return result;
}

function addSeconds(plan: UsagePlan, source: HeatSource, from: number, to: number, timeZone: string) {
  const field: keyof DayUsage = source === HEAT_SOURCE_GAS ? 'gasSeconds' : 'electricSeconds';
  for (const [date, seconds] of Object.entries(splitByDay(from, to, timeZone))) {
    if (seconds <= 0) continue;
    plan.add[date] = { ...plan.add[date], [field]: (plan.add[date]?.[field] ?? 0) + seconds };
  }
}

/**
 * Decides what to write, given the stored session, the device and the time.
 * Never throws: bad data is treated as "no session".
 */
export function planUsage(
  storedSession: unknown,
  device: UsageDeviceState | null | undefined,
  now: number,
  timeZone: string = DEFAULT_TIMEZONE,
): UsagePlan {
  const session = parseSession(storedSession);
  const source = activeHeatSource(device);
  const plan: UsagePlan = { sessionChanged: false, session, add: {} };

  if (session) {
    const gap = now - session.seenAt;
    const watched = gap >= 0 && gap <= MAX_GAP_MS;

    if (watched && source === session.source) {
      // Still heating with the same source: just keep the heartbeat fresh.
      if (gap >= HEARTBEAT_MS) {
        plan.session = { ...session, seenAt: now };
        plan.sessionChanged = true;
      }
      return plan;
    }

    // Stopped, switched source, or nobody watched for a while: close the count.
    // Without a recent heartbeat, only the confirmed time (until seenAt) counts.
    const end = watched ? now : session.seenAt;
    addSeconds(plan, session.source, session.since, end, timeZone);
    plan.session = null;
    plan.sessionChanged = true;
  }

  if (source !== null) {
    plan.session = { source, since: now, seenAt: now };
    plan.sessionChanged = true;
  }
  return plan;
}

/**
 * Today's totals for display: the stored day plus the part of the running
 * session that falls on today (counted until now, or until `seenAt` when
 * nobody has been watching).
 */
export function todayUsage(
  storedDay: unknown,
  storedSession: unknown,
  now: number,
  timeZone: string = DEFAULT_TIMEZONE,
): DayUsage {
  const day = (storedDay && typeof storedDay === 'object' ? storedDay : {}) as Record<string, unknown>;
  const result: DayUsage = {
    gasSeconds: Math.max(0, Number(day.gasSeconds) || 0),
    electricSeconds: Math.max(0, Number(day.electricSeconds) || 0),
  };
  const session = parseSession(storedSession);
  if (session) {
    const end = now - session.seenAt <= MAX_GAP_MS ? now : session.seenAt;
    const today = getLocalNow(new Date(now), timeZone).today.date;
    const running = splitByDay(session.since, end, timeZone)[today] ?? 0;
    if (session.source === HEAT_SOURCE_GAS) result.gasSeconds += running;
    else result.electricSeconds += running;
  }
  return result;
}

/** "1 hr 2 min", "45 min", "2 hr", "< 1 min" (for 1–59 s), "0 min". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s === 0) return '0 min';
  if (s < 60) return '< 1 min';
  const totalMinutes = Math.floor(s / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  if (minutes === 0) return `${hours} hr`;
  return `${hours} hr ${minutes} min`;
}
