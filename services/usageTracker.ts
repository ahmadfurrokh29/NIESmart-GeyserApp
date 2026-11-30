/**
 * Counts how long the geyser heats with gas and with electricity, per day,
 * and saves it in Firebase (usage/{deviceId}). The rules are in
 * functions/src/usageLogic.ts (tested; a Cloud Function can reuse them later).
 *
 * It watches DEVICES/{deviceId} (isOn + Heat_source written by the hardware)
 * and reacts at once to every change, plus a 1-minute heartbeat.
 *
 * When does it run?
 *   - Our APK: all the time, also with the app closed (the local scheduler's
 *     foreground service keeps the app's JavaScript running).
 *   - Expo Go: only while the app is open.
 * When nobody is watching, the time is counted only up to the last heartbeat
 * (never guessed); a new count starts when the app sees the geyser again.
 *
 * Several phones on the same geyser: the session is changed in a Firebase
 * transaction, so only one phone closes a count and adds its time.
 */
import { increment, onValue, ref, runTransaction, update } from 'firebase/database';
import { database } from '../config/firebase';
import { planUsage, UsageDeviceState, UsagePlan } from '../functions/src/usageLogic';

const HEARTBEAT_TICK_MS = 60_000;

let activeDeviceId: string | null = null;
let unsubscribers: (() => void)[] = [];
let timer: ReturnType<typeof setInterval> | null = null;

let device: UsageDeviceState | null | undefined;
let sessionLoaded = false;
let online = false;
let serverOffset = 0;
let running = false;
let again = false;

/** Phone time corrected to Firebase server time (a wrong phone clock can't skew the totals). */
const serverNow = () => Date.now() + serverOffset;

async function step(deviceId: string): Promise<void> {
  // Wait for the first device and session data, and only act while online:
  // offline, the transaction would run on stale data.
  if (device === undefined || !sessionLoaded || !online) return;
  if (running) {
    again = true; // a change arrived mid-step: run once more afterwards
    return;
  }
  running = true;
  try {
    let plan: UsagePlan | null = null;
    const result = await runTransaction(
      ref(database, `usage/${deviceId}/session`),
      (stored) => {
        plan = planUsage(stored, device, serverNow());
        if (!plan.sessionChanged) return undefined; // nothing to write: abort
        return plan.session; // null deletes the session
      },
      { applyLocally: false },
    );
    const committed = plan as UsagePlan | null;
    if (result.committed && committed && Object.keys(committed.add).length > 0) {
      const updates: Record<string, unknown> = {};
      for (const [date, day] of Object.entries(committed.add)) {
        if (day.gasSeconds) updates[`usage/${deviceId}/days/${date}/gasSeconds`] = increment(day.gasSeconds);
        if (day.electricSeconds) updates[`usage/${deviceId}/days/${date}/electricSeconds`] = increment(day.electricSeconds);
      }
      await update(ref(database), updates);
    }
  } catch (error) {
    console.warn('usageTracker - could not save usage', error);
  } finally {
    running = false;
    if (again) {
      again = false;
      void step(deviceId);
    }
  }
}

/** Start counting usage for this device (idempotent). */
export function startUsageTracker(deviceId: string): void {
  if (activeDeviceId === deviceId) return;
  stopUsageTracker();
  activeDeviceId = deviceId;

  const run = () => {
    if (activeDeviceId === deviceId) void step(deviceId);
  };
  unsubscribers = [
    onValue(ref(database, `DEVICES/${deviceId}`), (snap) => {
      device = snap.val() as UsageDeviceState | null;
      run();
    }),
    // Keeps the session in the local cache, so transactions start from real data.
    onValue(ref(database, `usage/${deviceId}/session`), () => {
      sessionLoaded = true;
      run();
    }),
    onValue(ref(database, '.info/connected'), (snap) => {
      online = snap.val() === true;
      run();
    }),
    onValue(ref(database, '.info/serverTimeOffset'), (snap) => {
      serverOffset = Number(snap.val()) || 0;
    }),
  ];
  timer = setInterval(run, HEARTBEAT_TICK_MS);
}

/** Stop counting (logout, unclaim). Time already saved stays in Firebase. */
export function stopUsageTracker(): void {
  activeDeviceId = null;
  if (timer) clearInterval(timer);
  timer = null;
  unsubscribers.forEach((unsubscribe) => unsubscribe());
  unsubscribers = [];
  device = undefined;
  sessionLoaded = false;
  online = false;
}
