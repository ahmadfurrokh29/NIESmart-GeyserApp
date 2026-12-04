/**
 * High-temperature warning rules (pure, no Firebase; tested in
 * tempAlertLogic.test.ts). Used by the app (services/tempAlertMonitor.ts);
 * a Cloud Function can reuse them later.
 *
 * - Warn once when the water goes ABOVE 100 °C (a malfunction).
 * - Don't warn again until it has cooled BELOW 95 °C (so a reading that
 *   flickers around 100 doesn't ring over and over).
 * - Impossible readings (sensor errors) are ignored.
 */

/** Warn when the temperature is above this (°C). */
export const HIGH_TEMP_ALERT_C = 100;
/** Allow a new warning only after it has cooled below this (°C). */
export const HIGH_TEMP_RESET_C = 95;

/**
 * Turns the ESP32's current_Temp (a string like "42" or "42.5") into a whole
 * number, or null when it is missing or impossible. A disconnected DS18B20
 * sensor reports -127 °C, and broken readings can be far too high.
 */
export function parseTemperature(value: unknown): number | null {
  const n = typeof value === 'number' ? value : parseFloat(String(value ?? ''));
  if (!Number.isFinite(n) || n < -20 || n > 150) return null;
  return Math.round(n);
}

export interface TempAlertStep {
  /** New state: true while a warning has been given and it hasn't cooled down yet. */
  alerted: boolean;
  /** Show the warning now. */
  fire: boolean;
  /** It has cooled down: stop the alarm if it is still ringing. */
  clear: boolean;
}

export function nextTempAlert(alerted: boolean, temperature: number | null): TempAlertStep {
  if (temperature === null) return { alerted, fire: false, clear: false };
  if (!alerted && temperature > HIGH_TEMP_ALERT_C) return { alerted: true, fire: true, clear: false };
  if (alerted && temperature < HIGH_TEMP_RESET_C) return { alerted: false, fire: false, clear: true };
  return { alerted, fire: false, clear: false };
}
