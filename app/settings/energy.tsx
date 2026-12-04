import { MaterialCommunityIcons } from '@expo/vector-icons';
import { endAt, onValue, orderByKey, query, ref, startAt } from 'firebase/database';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, LayoutChangeEvent, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppHeader from '../../components/AppHeader';
import { DarkCard } from '../../components/DarkCard';
import { ELECTRIC_COLOR, GAS_COLOR, UsageAreaChart, UsageBarChart, UsageDonut } from '../../components/UsageCharts';
import { database } from '../../config/firebase';
import { theme } from '../../constants/theme';
import { useAuth } from '../../contexts/AuthContext';
import { DEFAULT_TIMEZONE, getLocalNow } from '../../functions/src/scheduleLogic';
import { formatDuration, todayUsage } from '../../functions/src/usageLogic';
import {
  previousLabel,
  rangeNeeded,
  SAME_THRESHOLD_PERCENT,
  summarizePeriod,
  UsageBucket,
  UsagePeriod,
} from '../../functions/src/usageStats';

const PERIODS: { key: UsagePeriod; label: string }[] = [
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'year', label: 'Year' },
];

const todayKey = () => getLocalNow(new Date(), DEFAULT_TIMEZONE).today.date;
const TICK_MS = 30_000;

/** "1h 2m" style for the small donut centre. */
function shortDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours >= 100 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
}

/**
 * Energy Usage: gas and electric heating time per week, month or year.
 * Opened from the Home "Today's Usage" card and Settings → Energy Usage.
 * Data: usage/{deviceId}/days (written by services/usageTracker.ts).
 */
export default function EnergyUsageScreen() {
  const { user } = useAuth();
  const deviceId = user?.claimedDeviceId || user?.deviceId;

  const [period, setPeriod] = useState<UsagePeriod>('week');
  const [offset, setOffset] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [today, setToday] = useState(todayKey);
  const [now, setNow] = useState(() => Date.now());
  const [days, setDays] = useState<Record<string, unknown> | null>(null);
  const [session, setSession] = useState<unknown>(null);
  const [chartWidth, setChartWidth] = useState(0);

  // Keep the running session's time and the date up to date.
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      setToday(todayKey());
    }, TICK_MS);
    return () => clearInterval(timer);
  }, []);

  // Only the days this view needs (this period and the one before, for the comparison).
  const { from, to } = rangeNeeded(period, offset, today);
  useEffect(() => {
    if (!deviceId) return;
    setDays(null);
    const daysQuery = query(ref(database, `usage/${deviceId}/days`), orderByKey(), startAt(from), endAt(to));
    return onValue(daysQuery, (snap) => setDays((snap.val() as Record<string, unknown>) ?? {}));
  }, [deviceId, from, to]);

  useEffect(() => {
    if (!deviceId) return;
    return onValue(ref(database, `usage/${deviceId}/session`), (snap) => setSession(snap.val()));
  }, [deviceId]);

  const summary = useMemo(() => {
    if (!days) return null;
    // Add the heating that is still running to today's saved total.
    const withLive = { ...days, [today]: todayUsage(days[today], session, now) };
    return summarizePeriod(period, offset, today, withLive);
  }, [days, session, now, today, period, offset]);

  const changePeriod = (next: UsagePeriod) => {
    setPeriod(next);
    setOffset(0);
    setSelectedKey(null);
  };
  const move = (step: number) => {
    setOffset((o) => Math.min(0, o + step));
    setSelectedKey(null);
  };

  const onChartLayout = (e: LayoutChangeEvent) => setChartWidth(Math.floor(e.nativeEvent.layout.width));

  if (!deviceId) {
    return (
      <SafeAreaView style={styles.container}>
        <AppHeader title="Energy Usage" showBackButton />
        <View style={styles.center}>
          <Text style={styles.muted}>Claim a geyser to see its usage.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const total = summary ? summary.totals.gasSeconds + summary.totals.electricSeconds : 0;
  const selected = summary?.buckets.find((b) => b.key === selectedKey) ?? null;
  const listItems: UsageBucket[] = summary
    ? summary.buckets.filter((b) => !b.future && b.gasSeconds + b.electricSeconds > 0).reverse()
    : [];

  return (
    <SafeAreaView style={styles.container}>
      <AppHeader title="Energy Usage" showBackButton />

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Week / Month / Year */}
        <View style={styles.switch}>
          {PERIODS.map((p) => {
            const active = p.key === period;
            return (
              <Pressable
                key={p.key}
                style={[styles.switchItem, active && styles.switchItemActive]}
                onPress={() => changePeriod(p.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.switchText, active && styles.switchTextActive]}>{p.label}</Text>
              </Pressable>
            );
          })}
        </View>

        {/* ◀ period ▶ */}
        <View style={styles.navRow}>
          <Pressable style={styles.navButton} onPress={() => move(-1)} accessibilityLabel="Previous">
            <MaterialCommunityIcons name="chevron-left" size={26} color={theme.colors.text} />
          </Pressable>
          <Text style={styles.navTitle}>{summary?.title ?? ' '}</Text>
          <Pressable
            style={[styles.navButton, offset === 0 && styles.navDisabled]}
            onPress={() => move(1)}
            disabled={offset === 0}
            accessibilityLabel="Next"
          >
            <MaterialCommunityIcons name="chevron-right" size={26} color={theme.colors.text} />
          </Pressable>
        </View>

        {!summary ? (
          <View style={styles.center}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : (
          <>
            {/* Totals */}
            <DarkCard style={styles.card}>
              <View style={styles.totalsRow}>
                <UsageDonut
                  gasSeconds={summary.totals.gasSeconds}
                  electricSeconds={summary.totals.electricSeconds}
                  centerLabel={shortDuration(total)}
                />
                <View style={styles.totalsText}>
                  <TotalRow icon="fire" color={GAS_COLOR} label="Gas" seconds={summary.totals.gasSeconds} total={total} />
                  <TotalRow icon="flash" color={ELECTRIC_COLOR} label="Electric" seconds={summary.totals.electricSeconds} total={total} />
                  <View style={styles.divider} />
                  <View style={styles.totalLine}>
                    <Text style={styles.totalLabel}>Total</Text>
                    <Text style={styles.totalValue}>{formatDuration(total)}</Text>
                  </View>
                  <View style={styles.totalLine}>
                    <Text style={styles.mutedSmall}>Avg per {summary.averageUnit}</Text>
                    <Text style={styles.mutedSmall}>{formatDuration(summary.averageSeconds)}</Text>
                  </View>
                </View>
              </View>
              <Comparison
                current={total}
                previous={summary.comparison.previousSeconds}
                percent={summary.comparison.percent}
                label={previousLabel(period, offset)}
                soFar={summary.inProgress}
              />
            </DarkCard>

            {/* Chart */}
            <DarkCard style={styles.card}>
              <View style={styles.legend}>
                <LegendDot color={GAS_COLOR} label="Gas" />
                <LegendDot color={ELECTRIC_COLOR} label="Electric" />
              </View>
              <View onLayout={onChartLayout}>
                {period === 'year' ? (
                  <UsageAreaChart
                    buckets={summary.buckets}
                    width={chartWidth}
                    selectedKey={selectedKey}
                    onSelect={setSelectedKey}
                  />
                ) : (
                  <UsageBarChart
                    buckets={summary.buckets}
                    width={chartWidth}
                    selectedKey={selectedKey}
                    onSelect={setSelectedKey}
                    labelEvery={period === 'month' ? 5 : 1}
                  />
                )}
              </View>
              <View style={styles.tooltip}>
                {selected ? (
                  <>
                    <Text style={styles.tooltipTitle}>{selected.longLabel}</Text>
                    <Text style={[styles.tooltipValue, { color: GAS_COLOR }]}>🔥 {formatDuration(selected.gasSeconds)}</Text>
                    <Text style={[styles.tooltipValue, { color: ELECTRIC_COLOR }]}>⚡ {formatDuration(selected.electricSeconds)}</Text>
                  </>
                ) : (
                  <Text style={styles.mutedSmall}>
                    Tap a {period === 'year' ? 'month' : 'bar'} to see its details
                  </Text>
                )}
              </View>
            </DarkCard>

            {/* List */}
            <DarkCard style={styles.card}>
              <Text style={styles.cardTitle}>{period === 'year' ? 'By month' : 'By day'}</Text>
              {listItems.length === 0 ? (
                <Text style={styles.muted}>No heating in this {period}.</Text>
              ) : (
                listItems.map((b) => (
                  <Pressable
                    key={b.key}
                    style={[styles.listRow, selectedKey === b.key && styles.listRowSelected]}
                    onPress={() => setSelectedKey(selectedKey === b.key ? null : b.key)}
                  >
                    <Text style={styles.listDate}>{b.longLabel}</Text>
                    <View style={styles.listValues}>
                      {b.gasSeconds > 0 && (
                        <View style={styles.listValue}>
                          <MaterialCommunityIcons name="fire" size={14} color={GAS_COLOR} />
                          <Text style={styles.listText}>{formatDuration(b.gasSeconds)}</Text>
                        </View>
                      )}
                      {b.electricSeconds > 0 && (
                        <View style={styles.listValue}>
                          <MaterialCommunityIcons name="flash" size={14} color={ELECTRIC_COLOR} />
                          <Text style={styles.listText}>{formatDuration(b.electricSeconds)}</Text>
                        </View>
                      )}
                    </View>
                  </Pressable>
                ))
              )}
            </DarkCard>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function TotalRow({
  icon,
  color,
  label,
  seconds,
  total,
}: {
  icon: 'fire' | 'flash';
  color: string;
  label: string;
  seconds: number;
  total: number;
}) {
  const share = total > 0 ? Math.round((seconds / total) * 100) : 0;
  return (
    <View style={styles.totalLine}>
      <View style={styles.totalName}>
        <MaterialCommunityIcons name={icon} size={16} color={color} />
        <Text style={styles.totalLabel}>{label}</Text>
        {total > 0 && <Text style={styles.share}>{share}%</Text>}
      </View>
      <Text style={[styles.totalValue, { color }]}>{formatDuration(seconds)}</Text>
    </View>
  );
}

function Comparison({
  current,
  previous,
  percent,
  label,
  soFar,
}: {
  current: number;
  previous: number;
  percent: number | null;
  label: string;
  soFar: boolean;
}) {
  if (current === 0 && previous === 0) return null;
  const suffix = soFar ? ' so far' : '';
  let text: string;
  let color: string;
  let icon: 'arrow-down' | 'arrow-up' | 'approximately-equal';
  if (percent === null) {
    text = `No heating ${label} to compare`;
    color = theme.colors.textSecondary;
    icon = 'approximately-equal';
  } else if (Math.abs(percent) <= SAME_THRESHOLD_PERCENT) {
    text = `About the same as ${label}${suffix}`;
    color = theme.colors.textSecondary;
    icon = 'approximately-equal';
  } else if (percent < 0) {
    text = `${Math.abs(percent)}% less than ${label}${suffix}`;
    color = theme.colors.success;
    icon = 'arrow-down';
  } else {
    text = `${percent}% more than ${label}${suffix}`;
    color = theme.colors.error;
    icon = 'arrow-up';
  }
  return (
    <View style={[styles.comparison, { backgroundColor: color + '18' }]}>
      <MaterialCommunityIcons name={icon} size={16} color={color} />
      <Text style={[styles.comparisonText, { color }]}>{text}</Text>
    </View>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendDot, { backgroundColor: color }]} />
      <Text style={styles.mutedSmall}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  scroll: {
    padding: theme.spacing.lg,
    paddingTop: theme.spacing.sm,
    gap: theme.spacing.md,
    paddingBottom: theme.spacing.xxl,
  },
  center: {
    paddingVertical: theme.spacing.xxl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switch: {
    flexDirection: 'row',
    backgroundColor: theme.colors.card,
    borderRadius: theme.borderRadius.md,
    padding: 4,
  },
  switchItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: theme.borderRadius.sm,
  },
  switchItemActive: {
    backgroundColor: theme.colors.primary,
  },
  switchText: {
    color: theme.colors.textSecondary,
    fontWeight: '600',
    fontSize: 14,
  },
  switchTextActive: {
    color: theme.colors.background,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  navButton: {
    padding: theme.spacing.sm,
  },
  navDisabled: {
    opacity: 0.25,
  },
  navTitle: {
    flex: 1,
    textAlign: 'center',
    color: theme.colors.text,
    fontSize: 17,
    fontWeight: '700',
  },
  card: {
    gap: theme.spacing.md,
  },
  cardTitle: {
    color: theme.colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  totalsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.lg,
  },
  totalsText: {
    flex: 1,
    gap: 6,
  },
  totalLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  totalName: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  totalLabel: {
    color: theme.colors.text,
    fontSize: 14,
  },
  share: {
    color: theme.colors.textMuted,
    fontSize: 12,
  },
  totalValue: {
    color: theme.colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  divider: {
    height: 1,
    backgroundColor: theme.colors.border,
    marginVertical: 2,
  },
  comparison: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    borderRadius: theme.borderRadius.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  },
  comparisonText: {
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
  legend: {
    flexDirection: 'row',
    gap: theme.spacing.lg,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  tooltip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.md,
    minHeight: 22,
  },
  tooltipTitle: {
    color: theme.colors.text,
    fontWeight: '700',
    fontSize: 13,
  },
  tooltipValue: {
    fontWeight: '600',
    fontSize: 13,
  },
  listRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: theme.spacing.sm,
    borderRadius: theme.borderRadius.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  listRowSelected: {
    backgroundColor: theme.colors.surface,
  },
  listDate: {
    color: theme.colors.text,
    fontSize: 14,
  },
  listValues: {
    flexDirection: 'row',
    gap: theme.spacing.md,
  },
  listValue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  listText: {
    color: theme.colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  muted: {
    color: theme.colors.textSecondary,
    fontSize: 14,
  },
  mutedSmall: {
    color: theme.colors.textSecondary,
    fontSize: 12,
  },
});
