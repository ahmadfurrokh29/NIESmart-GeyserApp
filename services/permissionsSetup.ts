import AsyncStorage from '@react-native-async-storage/async-storage';
import { getPermissionStatus, notificationsAvailable } from './notifications';

export const PERMISSIONS_DONE_KEY = '@permissions_setup_done';

/**
 * Should the permissions screen (app/permissions.tsx) open on startup?
 * Yes the first time, and again while notifications or battery are still off.
 */
export async function permissionsSetupNeeded(): Promise<boolean> {
  if (!notificationsAvailable()) return false; // Expo Go: nothing to set up
  const [done, status] = await Promise.all([
    AsyncStorage.getItem(PERMISSIONS_DONE_KEY).catch(() => null),
    getPermissionStatus().catch(() => null),
  ]);
  if (!status) return false;
  return done !== 'true' || !status.notifications || !status.batteryUnrestricted;
}

export async function markPermissionsSetupDone(): Promise<void> {
  await AsyncStorage.setItem(PERMISSIONS_DONE_KEY, 'true').catch(() => undefined);
}
