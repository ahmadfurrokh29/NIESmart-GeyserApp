import { Stack, usePathname, useRouter } from "expo-router";
import * as SplashScreenLib from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Text, View } from 'react-native';
import SplashScreen from '../components/SplashScreen';
import { theme } from '../constants/theme';
import { AuthProvider, useAuth } from '../contexts/AuthContext';
import { GeyserProvider } from '../contexts/GeyserContext';
import { ToastProvider } from '../contexts/ToastContext';
// Imported here so its background task is defined as soon as the app loads.
import { cleanUpBackgroundTasks } from '../services/localScheduler';
import { highTempAlarmShowing, openedFromHighTempAlarm, registerNotificationHandlers } from '../services/notifications';
import { highTempWarningPending, onHighTemperature } from '../services/tempAlertMonitor';
import './globals.css';

// Notifee needs its background handler registered when the app loads.
registerNotificationHandlers();

// Keep splash screen visible while we initialize the app
SplashScreenLib.preventAutoHideAsync();

function RootLayoutNav() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const [initialLoad, setInitialLoad] = useState(true);
  const [showSplash, setShowSplash] = useState(true);

  // Remove background tasks we no longer use (from older app versions, or the
  // local scheduler when SCHEDULER_MODE is 'cloud'). See constants/scheduler.ts.
  useEffect(() => {
    cleanUpBackgroundTasks();
  }, []);

  // 1. Effect for splash screen
  useEffect(() => {
    SplashScreenLib.hideAsync();
  }, []);

  // 2. Effect for initial load timer
  useEffect(() => {
    if (!loading) {
      const timer = setTimeout(() => {
        setInitialLoad(false);
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [loading]);

  // 3. Effect for navigation
  useEffect(() => {
    if (!loading && !initialLoad && !showSplash && user) {
      console.log('RootLayoutNav - Navigating to tabs');
      try {
        router.replace('/(tabs)');
      } catch (error) {
        console.error('RootLayoutNav - Navigation error:', error);
      }
    }
  }, [loading, initialLoad, showSplash, user, router]);

  // 4. High Temperature Warning: open the warning screen when the alarm fires
  //    while the app is open, when the app comes to the front (the full-screen
  //    alarm or a tap on it), or when the app was started by the alarm.
  const pathname = usePathname();
  const ready = !loading && !initialLoad && !showSplash && !!user;
  useEffect(() => {
    if (!ready) return;
    const openWarning = () => {
      if (pathname !== '/high-temp-alert') router.push('/high-temp-alert');
    };
    const checkPending = async () => {
      if (highTempWarningPending() || (await highTempAlarmShowing())) openWarning();
    };

    openedFromHighTempAlarm().then((opened) => (opened ? openWarning() : checkPending()));
    const offAlarm = onHighTemperature(() => {
      if (AppState.currentState === 'active') openWarning();
    });
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') checkPending();
    });
    return () => {
      offAlarm();
      appStateSub.remove();
    };
  }, [ready, pathname, router]);

  const handleSplashComplete = () => {
    setShowSplash(false);
  };

  if (showSplash) {
    return <SplashScreen onFinish={handleSplashComplete} />;
  }

  if (loading || initialLoad) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.colors.background }}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
        <Text style={{ marginTop: 10, color: theme.colors.text }}>Loading...</Text>
      </View>
    );
  }

  return (
    <>
      <StatusBar style="light" backgroundColor={theme.colors.background} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.background },
          animation: 'slide_from_right',
          presentation: 'card',
          animationDuration: 200,
        }}
      >
        {/* Always include all screens but conditionally redirect in index.tsx */}
        <Stack.Screen name="index" options={{ animation: 'fade' }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="auth/login" options={{ animation: 'none' }} />
        <Stack.Screen name="auth/signup" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="auth/forgot-password" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="quickActions/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="geyser-management" options={{ headerShown: false }} />
        <Stack.Screen name="add-geyser" options={{ headerShown: false }} />
        <Stack.Screen name="high-temp-alert" options={{ animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="permissions" options={{ animation: 'fade', gestureEnabled: false }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <GeyserProvider>
        <ToastProvider>
          <RootLayoutNav />
        </ToastProvider>
      </GeyserProvider>
    </AuthProvider>
  );
}
