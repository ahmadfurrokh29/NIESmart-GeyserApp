/**
 * The app's only two phone notifications (Android, via Notifee):
 *
 *  1. "Geyser Added Successfully": once, when the account first claims its geyser.
 *  2. "High Temperature Warning": an alarm (full-screen, looping sound) when the
 *     water goes above 100 °C. See services/tempAlertMonitor.ts.
 *
 * The phone raises them itself (no server). In our APK the scheduler's
 * background service keeps the app's JavaScript running, so the warning
 * also works with the app closed.
 *
 * Expo Go has no Notifee native module: everything here then does nothing
 * (the in-app warning screen still opens while the app is open).
 */
import { NativeModules, Platform } from 'react-native';

type Notifee = typeof import('@notifee/react-native');

const INFO_CHANNEL = 'geyser-info';
const ALARM_CHANNEL = 'high-temp-alarm';
export const HIGH_TEMP_NOTIFICATION_ID = 'high-temp-warning';
export const HIGH_TEMP_DATA_TYPE = 'high-temp';

/** True in our APK; false in Expo Go (no native module). */
export function notificationsAvailable(): boolean {
  return Platform.OS === 'android' && !!NativeModules.NotifeeApiModule;
}

// Loaded lazily, so Expo Go never touches the missing native module.
function lib(): Notifee | null {
  if (!notificationsAvailable()) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@notifee/react-native') as Notifee;
}

let channelsReady: Promise<void> | null = null;

function ensureChannels(n: Notifee): Promise<void> {
  if (!channelsReady) {
    channelsReady = (async () => {
      await n.default.createChannel({
        id: INFO_CHANNEL,
        name: 'Geyser updates',
        importance: n.AndroidImportance.DEFAULT,
      });
      await n.default.createChannel({
        id: ALARM_CHANNEL,
        name: 'High temperature warning',
        description: 'Urgent alarm when the water is dangerously hot',
        importance: n.AndroidImportance.HIGH,
        visibility: n.AndroidVisibility.PUBLIC,
        sound: 'default',
        vibration: true,
        vibrationPattern: [300, 700, 300, 700],
        bypassDnd: true,
        lights: true,
      });
    })().catch((error) => {
      channelsReady = null;
      throw error;
    });
  }
  return channelsReady;
}

export async function showGeyserAddedNotification(): Promise<void> {
  const n = lib();
  if (!n) return;
  await ensureChannels(n);
  await n.default.displayNotification({
    title: 'Geyser Added Successfully',
    body: 'Your smart geyser is linked to your account and ready to use.',
    android: {
      channelId: INFO_CHANNEL,
      smallIcon: 'ic_launcher',
      pressAction: { id: 'default', launchActivity: 'default' },
    },
  });
}

/**
 * The alarm: wakes the screen and opens the warning screen (full-screen
 * intent), and the sound loops until the user answers on that screen.
 */
export async function showHighTempAlarm(temperature: number): Promise<void> {
  const n = lib();
  if (!n) return;
  await ensureChannels(n);
  await n.default.displayNotification({
    id: HIGH_TEMP_NOTIFICATION_ID,
    title: '⚠️ High Temperature Warning',
    body: `Water is at ${temperature} °C. Your geyser may be malfunctioning. Check it now or switch it off at the main switch.`,
    data: { type: HIGH_TEMP_DATA_TYPE },
    android: {
      channelId: ALARM_CHANNEL,
      smallIcon: 'ic_launcher',
      category: n.AndroidCategory.ALARM,
      importance: n.AndroidImportance.HIGH,
      visibility: n.AndroidVisibility.PUBLIC,
      color: '#EF4444',
      ongoing: true,
      autoCancel: false,
      loopSound: true,
      lightUpScreen: true,
      fullScreenAction: { id: 'default', launchActivity: 'default' },
      pressAction: { id: 'default', launchActivity: 'default' },
    },
  });
}

/** Stops the alarm sound and removes the warning notification. */
export async function cancelHighTempAlarm(): Promise<void> {
  const n = lib();
  if (!n) return;
  await n.default.cancelNotification(HIGH_TEMP_NOTIFICATION_ID);
}

/** True if the app was opened by tapping the warning notification. */
export async function openedFromHighTempAlarm(): Promise<boolean> {
  const n = lib();
  if (!n) return false;
  const initial = await n.default.getInitialNotification();
  return initial?.notification?.data?.type === HIGH_TEMP_DATA_TYPE;
}

/** True while the warning notification is still showing. */
export async function highTempAlarmShowing(): Promise<boolean> {
  const n = lib();
  if (!n) return false;
  const shown = await n.default.getDisplayedNotifications();
  return shown.some((item) => item.id === HIGH_TEMP_NOTIFICATION_ID);
}

/**
 * Notifee needs a background event handler registered when the app starts
 * (taps while closed just open the app; the warning screen is opened by
 * app/_layout.tsx).
 */
export function registerNotificationHandlers(): void {
  const n = lib();
  if (!n) return;
  n.default.onBackgroundEvent(async () => undefined);
}

// ---------------------------------------------------------------- permissions

export interface PermissionStatus {
  /** Notifications allowed (Android 13+ asks; older versions: always true). */
  notifications: boolean;
  /** Battery optimisation off for the app (background service not killed). */
  batteryUnrestricted: boolean;
  /** Full-screen alerts need a manual switch on Android 14+ (can't be checked). */
  needsFullScreenSetting: boolean;
  /** Samsung/Xiaomi etc. have an extra "sleeping apps" screen. */
  hasPowerManager: boolean;
}

export async function getPermissionStatus(): Promise<PermissionStatus | null> {
  const n = lib();
  if (!n) return null;
  const settings = await n.default.getNotificationSettings();
  const batteryOptimized = await n.default.isBatteryOptimizationEnabled();
  const power = await n.default.getPowerManagerInfo().catch(() => null);
  return {
    notifications: settings.authorizationStatus === n.AuthorizationStatus.AUTHORIZED,
    batteryUnrestricted: !batteryOptimized,
    needsFullScreenSetting: Number(Platform.Version) >= 34,
    hasPowerManager: !!power?.activity,
  };
}

/** Shows Android's "Allow notifications?" dialog (or the settings page if it was refused before). */
export async function requestNotificationPermission(): Promise<boolean> {
  const n = lib();
  if (!n) return false;
  const settings = await n.default.requestPermission();
  if (settings.authorizationStatus === n.AuthorizationStatus.AUTHORIZED) return true;
  await n.default.openNotificationSettings();
  return false;
}

export async function openBatterySettings(): Promise<void> {
  await lib()?.default.openBatteryOptimizationSettings();
}

export async function openPowerManagerSettings(): Promise<void> {
  await lib()?.default.openPowerManagerSettings();
}
