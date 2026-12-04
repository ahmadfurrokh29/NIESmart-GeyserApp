/**
 * Watches DEVICES/{deviceId}/current_Temp and raises the High Temperature
 * Warning (rules in functions/src/tempAlertLogic.ts: above 100 °C, once,
 * again only after it has cooled below 95 °C).
 *
 * Runs like services/usageTracker.ts: in our APK also with the app closed
 * (the scheduler's background service keeps the JavaScript running); in
 * Expo Go only while the app is open.
 *
 * Whether a warning was already given is saved on the phone, so restarting
 * the app while the water is still hot doesn't ring again.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { onValue, ref } from 'firebase/database';
import { database } from '../config/firebase';
import { nextTempAlert, parseTemperature } from '../functions/src/tempAlertLogic';
import { cancelHighTempAlarm, showHighTempAlarm } from './notifications';

const stateKey = (deviceId: string) => `@high_temp_alerted:${deviceId}`;

type Listener = (temperature: number) => void;

let activeDeviceId: string | null = null;
let unsubscribe: (() => void) | null = null;
let alerted: boolean | null = null; // null until loaded from the phone
let lastTemperature: number | null = null;
let pending = false; // a warning the user hasn't answered yet
const listeners = new Set<Listener>();

function handle(deviceId: string, temperature: number | null): void {
  if (activeDeviceId !== deviceId || alerted === null) return;
  lastTemperature = temperature;
  const step = nextTempAlert(alerted, temperature);
  if (step.alerted !== alerted) {
    alerted = step.alerted;
    AsyncStorage.setItem(stateKey(deviceId), String(alerted)).catch(() => undefined);
  }
  if (step.fire && temperature !== null) {
    pending = true;
    showHighTempAlarm(temperature).catch((error) => console.warn('tempAlertMonitor - alarm failed', error));
    listeners.forEach((listener) => listener(temperature));
  }
  if (step.clear) {
    // Cooled down: stop the alarm if nobody answered it.
    pending = false;
    cancelHighTempAlarm().catch(() => undefined);
  }
}

/** Start watching this device (idempotent). */
export function startTempAlertMonitor(deviceId: string): void {
  if (activeDeviceId === deviceId) return;
  stopTempAlertMonitor();
  activeDeviceId = deviceId;
  let latest: number | null = null;

  AsyncStorage.getItem(stateKey(deviceId))
    .catch(() => null)
    .then((saved) => {
      if (activeDeviceId !== deviceId) return;
      alerted = saved === 'true';
      handle(deviceId, latest);
    });

  unsubscribe = onValue(ref(database, `DEVICES/${deviceId}/current_Temp`), (snap) => {
    latest = parseTemperature(snap.val());
    handle(deviceId, latest);
  });
}

/** Stop watching (logout, unclaim). Also stops a ringing alarm. */
export function stopTempAlertMonitor(): void {
  unsubscribe?.();
  unsubscribe = null;
  activeDeviceId = null;
  alerted = null;
  lastTemperature = null;
  pending = false;
  cancelHighTempAlarm().catch(() => undefined);
}

/** Called when a warning fires (used to open the warning screen while the app is open). */
export function onHighTemperature(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True while a warning is waiting for the user to answer it. */
export function highTempWarningPending(): boolean {
  return pending;
}

/** The user answered the warning screen: stop the alarm. */
export function acknowledgeHighTemperature(): void {
  pending = false;
  cancelHighTempAlarm().catch(() => undefined);
}

export function lastKnownTemperature(): number | null {
  return lastTemperature;
}
