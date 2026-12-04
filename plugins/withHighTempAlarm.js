/**
 * Expo config plugin for the High Temperature Warning (services/notifications.ts).
 *
 * The warning uses a "full-screen intent" (like an alarm clock): when the
 * phone is locked it opens the app straight onto the warning screen. For
 * that the main activity must be allowed to show over the lock screen and
 * turn the screen on.
 *
 * Only affects our own APK builds (EAS / prebuild), not Expo Go.
 */
const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

module.exports = function withHighTempAlarm(config) {
  return withAndroidManifest(config, (cfg) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(cfg.modResults);
    activity.$['android:showWhenLocked'] = 'true';
    activity.$['android:turnScreenOn'] = 'true';
    return cfg;
  });
};
