import { MaterialCommunityIcons } from "@expo/vector-icons";
import { onValue, ref } from "firebase/database";
import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { database } from "../config/firebase";
import { theme } from "../constants/theme";
import { DEFAULT_TIMEZONE, getLocalNow } from "../functions/src/scheduleLogic";
import { formatDuration, todayUsage } from "../functions/src/usageLogic";
import { DarkCard } from "./DarkCard";

/** Refresh the running time this often while the screen is open. */
const TICK_MS = 30_000;

const todayKey = () => getLocalNow(new Date(), DEFAULT_TIMEZONE).today.date;

/**
 * Home card: today's heating time with gas (flame) and electricity (flash).
 * A row is hidden when its time is zero, unless both are zero.
 * Reads usage/{deviceId} (written by services/usageTracker.ts).
 * Tap: opens the Energy Usage screen (week / month / year).
 */
export function TodayUsageCard({ deviceId }: { deviceId?: string | null }) {
  const [today, setToday] = useState(todayKey);
  const [day, setDay] = useState<unknown>(null);
  const [session, setSession] = useState<unknown>(null);
  const [now, setNow] = useState(() => Date.now());
  const router = useRouter();

  // Tick: update the running count, and move to the new day after midnight.
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      setToday(todayKey());
    }, TICK_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!deviceId) {
      setDay(null);
      setSession(null);
      return;
    }
    const offDay = onValue(
      ref(database, `usage/${deviceId}/days/${today}`),
      (snap) => {
        setDay(snap.val());
        setNow(Date.now());
      },
    );
    const offSession = onValue(
      ref(database, `usage/${deviceId}/session`),
      (snap) => {
        setSession(snap.val());
        setNow(Date.now());
      },
    );
    return () => {
      offDay();
      offSession();
    };
  }, [deviceId, today]);

  const { gasSeconds, electricSeconds } = todayUsage(day, session, now);
  const nothingYet = gasSeconds === 0 && electricSeconds === 0;
  const showGas = gasSeconds > 0 || nothingYet;
  const showElectric = electricSeconds > 0 || nothingYet;

  return (
    <Pressable
      style={styles.pressable}
      onPress={() => router.push("/settings/energy")}
      accessibilityRole="button"
      accessibilityHint="Opens weekly, monthly and yearly usage"
    >
      <DarkCard style={styles.card}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>Today&apos;s Usage</Text>
          <MaterialCommunityIcons
            name="chevron-right"
            size={18}
            color={theme.colors.textMuted}
          />
        </View>
        <View style={styles.rows}>
          {showGas && (
            <View
              style={styles.row}
              accessible
              accessibilityLabel={`Gas: ${formatDuration(gasSeconds)}`}
            >
              <MaterialCommunityIcons
                name="fire"
                size={20}
                color={theme.colors.accent}
              />
              <Text
                style={styles.value}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >
                {formatDuration(gasSeconds)}
              </Text>
            </View>
          )}
          {showElectric && (
            <View
              style={styles.row}
              accessible
              accessibilityLabel={`Electric: ${formatDuration(electricSeconds)}`}
            >
              <MaterialCommunityIcons
                name="flash"
                size={20}
                color={theme.colors.secondary}
              />
              <Text
                style={styles.value}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >
                {formatDuration(electricSeconds)}
              </Text>
            </View>
          )}
        </View>
        <Text style={styles.subtitle}>
          {nothingYet ? "No heating yet today" : "Heating time"}
        </Text>
      </DarkCard>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressable: {
    flex: 1,
  },
  card: {
    flex: 1,
    minHeight: 100,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: theme.spacing.sm,
  },
  title: {
    color: theme.colors.textSecondary,
    fontSize: 14,
    fontWeight: "500",
  },
  rows: {
    gap: 4,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  value: {
    flex: 1,
    color: theme.colors.text,
    fontSize: 18,
    fontWeight: "700",
  },
  subtitle: {
    color: theme.colors.textMuted,
    fontSize: 12,
    marginTop: theme.spacing.xs,
  },
});
