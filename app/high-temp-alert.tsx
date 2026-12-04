import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CustomAlert, showError } from '../components/CustomAlert';
import { theme } from '../constants/theme';
import { isOfflineError, useGeyser } from '../contexts/GeyserContext';
import { parseTemperature } from '../functions/src/tempAlertLogic';
import { acknowledgeHighTemperature, lastKnownTemperature } from '../services/tempAlertMonitor';

/**
 * High Temperature Warning screen. Opened by the alarm (also over the lock
 * screen, when the app was closed) or while the app is open. The alarm keeps
 * ringing until one of the two buttons is pressed; Back is blocked.
 */
export default function HighTempAlertScreen() {
  const router = useRouter();
  const { device, updateGeyserOnOff } = useGeyser();
  const [turningOff, setTurningOff] = useState(false);
  const [alertConfig, setAlertConfig] = useState<any>(null);
  const pulse = useRef(new Animated.Value(1)).current;

  const temperature = parseTemperature(device?.current_Temp) ?? lastKnownTemperature();
  const isOn = !!device?.isOn;

  // Pulsing warning icon.
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1.15, duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  // The user must answer with a button.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
      return () => sub.remove();
    }, []),
  );

  const close = () => {
    acknowledgeHighTemperature();
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  };

  const handleTurnOff = async () => {
    if (turningOff) return;
    setTurningOff(true);
    try {
      await updateGeyserOnOff(false);
      close();
    } catch (error) {
      if (isOfflineError(error)) return; // the "No internet" popup is already shown
      setAlertConfig(
        showError('Could not turn it off', 'Please switch the geyser off at the main switch.'),
      );
    } finally {
      setTurningOff(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        <Animated.View style={[styles.iconCircle, { transform: [{ scale: pulse }] }]}>
          <MaterialCommunityIcons name="alert" size={72} color="#FFFFFF" />
        </Animated.View>

        <Text style={styles.title}>HIGH TEMPERATURE WARNING</Text>
        <Text style={styles.temperature}>{temperature !== null ? `${temperature} °C` : '-- °C'}</Text>

        <Text style={styles.message}>
          Your geyser may be malfunctioning. Check it now, or switch it off at the main switch.
        </Text>
        <Text style={styles.note}>
          If the app can&apos;t turn it off, use the main switch: a faulty geyser may not respond.
        </Text>
      </View>

      <View style={styles.buttons}>
        <Pressable
          style={[styles.offButton, (turningOff || !isOn) && styles.buttonDim]}
          onPress={handleTurnOff}
          disabled={turningOff || !isOn}
          accessibilityRole="button"
        >
          <MaterialCommunityIcons name="power" size={22} color="#FFFFFF" />
          <Text style={styles.offText}>
            {turningOff ? 'TURNING OFF…' : isOn ? 'TURN GEYSER OFF' : 'GEYSER IS OFF IN THE APP'}
          </Text>
        </Pressable>

        <Pressable style={styles.checkedButton} onPress={close} accessibilityRole="button">
          <Text style={styles.checkedText}>I&apos;ve checked it</Text>
        </Pressable>
      </View>

      <CustomAlert
        visible={alertConfig?.visible || false}
        title={alertConfig?.title || ''}
        message={alertConfig?.message || ''}
        type={alertConfig?.type || 'info'}
        onConfirm={() => setAlertConfig(null)}
      />
    </SafeAreaView>
  );
}

const RED = theme.colors.error;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1A0B0B',
    paddingHorizontal: theme.spacing.lg,
    paddingBottom: theme.spacing.lg,
  },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircle: {
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: RED,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: theme.spacing.xl,
    shadowColor: RED,
    shadowOpacity: 0.8,
    shadowRadius: 24,
    elevation: 12,
  },
  title: {
    color: RED,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: 1,
    textAlign: 'center',
  },
  temperature: {
    color: theme.colors.text,
    fontSize: 64,
    fontWeight: '800',
    marginVertical: theme.spacing.md,
  },
  message: {
    color: theme.colors.text,
    fontSize: 17,
    textAlign: 'center',
    lineHeight: 24,
    marginBottom: theme.spacing.md,
  },
  note: {
    color: theme.colors.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
  },
  buttons: {
    gap: theme.spacing.md,
  },
  offButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    backgroundColor: RED,
    borderRadius: theme.borderRadius.lg,
    paddingVertical: 18,
  },
  buttonDim: {
    opacity: 0.6,
  },
  offText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  checkedButton: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: theme.colors.textMuted,
    paddingVertical: 16,
  },
  checkedText: {
    color: theme.colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
});
