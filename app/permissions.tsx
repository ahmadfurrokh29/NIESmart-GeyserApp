import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DarkCard } from '../components/DarkCard';
import { GradientButton } from '../components/GradientButton';
import { gradients, theme } from '../constants/theme';
import {
  getPermissionStatus,
  openBatterySettings,
  openPowerManagerSettings,
  PermissionStatus,
  requestNotificationPermission,
} from '../services/notifications';
import { markPermissionsSetupDone } from '../services/permissionsSetup';

/** Android 14+: "Allow full-screen notifications" page (falls back to the app's info page). */
async function openFullScreenSettings(): Promise<void> {
  try {
    await Linking.sendIntent('android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT');
  } catch {
    await Linking.openSettings();
  }
}

type StepProps = {
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  title: string;
  desc: string;
  done: boolean;
  /** Can't be checked automatically: show "Opened" instead of a green tick. */
  unknownWhenDone?: boolean;
  action: string;
  onPress: () => void;
};

function Step({ icon, title, desc, done, unknownWhenDone, action, onPress }: StepProps) {
  const color = done ? theme.colors.success : theme.colors.warning;
  return (
    <DarkCard style={styles.step}>
      <View style={styles.stepRow}>
        <View style={[styles.stepIcon, { backgroundColor: color + '20' }]}>
          <MaterialCommunityIcons name={icon} size={24} color={color} />
        </View>
        <View style={styles.stepText}>
          <Text style={styles.stepTitle}>{title}</Text>
          <Text style={styles.stepDesc}>{desc}</Text>
        </View>
      </View>
      {done && !unknownWhenDone ? (
        <View style={styles.doneRow}>
          <MaterialCommunityIcons name="check-circle" size={18} color={theme.colors.success} />
          <Text style={styles.doneText}>Allowed</Text>
        </View>
      ) : (
        <Pressable style={styles.actionButton} onPress={onPress} accessibilityRole="button">
          <Text style={styles.actionText}>{done ? 'Open again' : action}</Text>
        </Pressable>
      )}
    </DarkCard>
  );
}

/**
 * Asks for everything the app needs on the phone, on first start (and again
 * on start while notifications or battery are still off):
 * notifications, full-screen alarm (Android 14+), battery "Unrestricted",
 * and the maker's own sleeping-apps list (Samsung etc.).
 */
export default function PermissionsScreen() {
  const router = useRouter();
  const [status, setStatus] = useState<PermissionStatus | null>(null);
  const [openedFullScreen, setOpenedFullScreen] = useState(false);
  const [openedPower, setOpenedPower] = useState(false);

  const refresh = useCallback(() => {
    getPermissionStatus().then(setStatus).catch(() => undefined);
  }, []);

  // Re-check when the user comes back from a settings page.
  useEffect(() => {
    refresh();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  const finish = async () => {
    await markPermissionsSetupDone();
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  };

  const allSet =
    !!status &&
    status.notifications &&
    status.batteryUnrestricted &&
    (!status.needsFullScreenSetting || openedFullScreen);

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <MaterialCommunityIcons name="shield-check" size={48} color={theme.colors.primary} />
          <Text style={styles.title}>Allow permissions</Text>
          <Text style={styles.subtitle}>
            So your schedules run on time and you are warned at once if your geyser overheats, even
            when the app is closed.
          </Text>
        </View>

        <Step
          icon="bell-ring"
          title="Notifications"
          desc="For the High Temperature Warning and the schedule service."
          done={!!status?.notifications}
          action="Allow"
          onPress={() => requestNotificationPermission().finally(refresh)}
        />

        {status?.needsFullScreenSetting && (
          <Step
            icon="cellphone-screenshot"
            title="Full-screen alarm"
            desc='Lets the warning wake the screen like an alarm. Turn on "Allow full-screen notifications" for Smart IoT Geyser.'
            done={openedFullScreen}
            unknownWhenDone
            action="Open settings"
            onPress={() => {
              setOpenedFullScreen(true);
              openFullScreenSettings();
            }}
          />
        )}

        <Step
          icon="battery-heart-variant"
          title="Battery: Unrestricted"
          desc="Stops Android from closing the app in the background. Choose Allow / Unrestricted."
          done={!!status?.batteryUnrestricted}
          action="Allow"
          onPress={() => openBatterySettings().finally(refresh)}
        />

        {status?.hasPowerManager && (
          <Step
            icon="sleep-off"
            title="Phone's sleeping apps"
            desc='Samsung and some other phones have their own list. Add Smart IoT Geyser to "Never sleeping apps".'
            done={openedPower}
            unknownWhenDone
            action="Open settings"
            onPress={() => {
              setOpenedPower(true);
              openPowerManagerSettings();
            }}
          />
        )}
      </ScrollView>

      <View style={styles.footer}>
        <GradientButton
          title={allSet ? 'Done' : 'Continue'}
          onPress={finish}
          colors={gradients.primary}
          size="large"
        />
        {!allSet && (
          <Pressable onPress={finish} style={styles.laterButton}>
            <Text style={styles.laterText}>Skip for now</Text>
          </Pressable>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  scroll: {
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
  },
  header: {
    alignItems: 'center',
    marginBottom: theme.spacing.md,
  },
  title: {
    color: theme.colors.text,
    fontSize: 24,
    fontWeight: '700',
    marginTop: theme.spacing.sm,
  },
  subtitle: {
    color: theme.colors.textSecondary,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginTop: theme.spacing.xs,
  },
  step: {
    gap: theme.spacing.md,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  stepIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: {
    flex: 1,
  },
  stepTitle: {
    color: theme.colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  stepDesc: {
    color: theme.colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 2,
  },
  doneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  doneText: {
    color: theme.colors.success,
    fontWeight: '600',
  },
  actionButton: {
    alignSelf: 'flex-start',
    backgroundColor: theme.colors.primary + '25',
    borderRadius: theme.borderRadius.md,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm,
  },
  actionText: {
    color: theme.colors.primary,
    fontWeight: '700',
  },
  footer: {
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  laterButton: {
    alignItems: 'center',
    paddingVertical: theme.spacing.sm,
  },
  laterText: {
    color: theme.colors.textMuted,
    fontSize: 14,
  },
});
