/**
 * "Geyser Added Successfully": shown once per account, after it has claimed
 * its geyser. A flag in Firebase (users/{uid}/geyserAddedNotified) makes sure
 * it never repeats, also on other phones or after logging in again.
 *
 * It waits until notifications are allowed: right after sign-up the
 * permission hasn't been given yet, so the flag is only set when the
 * notification can really be shown.
 */
import { ref, runTransaction } from 'firebase/database';
import { auth, database } from '../config/firebase';
import { getPermissionStatus, notificationsAvailable, showGeyserAddedNotification } from './notifications';

let running = false;

export async function showGeyserAddedOnce(): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || running || !notificationsAvailable()) return;
  running = true;
  try {
    const status = await getPermissionStatus();
    if (!status?.notifications) return; // try again later (app opened / permission given)

    const result = await runTransaction(
      ref(database, `users/${uid}/geyserAddedNotified`),
      (current) => (current === true ? undefined : true), // undefined = already shown: abort
    );
    if (result.committed) await showGeyserAddedNotification();
  } catch (error) {
    console.warn('welcomeNotification - failed', error);
  } finally {
    running = false;
  }
}
