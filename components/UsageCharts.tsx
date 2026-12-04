/**
 * Charts for the Energy Usage screen (drawn with react-native-svg):
 *  - UsageBarChart:  stacked bars (gas + electric), used for Week and Month
 *  - UsageAreaChart: stacked areas, used for Year
 *  - UsageDonut:     gas / electric share of the period
 * X axis = days (Mon…Sun, 1…31) or months (Jan…Dec); Y axis = heating time.
 */
import React from 'react';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { theme } from '../constants/theme';
import type { UsageBucket } from '../functions/src/usageStats';

export const GAS_COLOR = theme.colors.accent; // orange, like the 🔥 icon
export const ELECTRIC_COLOR = theme.colors.secondary; // blue, like Electric on the Mode screen
const GRID_COLOR = theme.colors.border;
const LABEL_COLOR = theme.colors.textSecondary;
const EMPTY_COLOR = theme.colors.card;

const PAD_LEFT = 36;
const PAD_RIGHT = 6;
const PAD_TOP = 10;
const PAD_BOTTOM = 22;

interface Scale {
  max: number; // seconds
  ticks: number[]; // seconds
  format: (seconds: number) => string;
}

/** A "nice" Y axis: minutes for small values, hours otherwise, about 4 steps. */
export function usageScale(maxSeconds: number): Scale {
  if (maxSeconds < 3600) {
    const minutes = Math.max(1, maxSeconds / 60);
    const step = [5, 10, 15, 20, 30].find((s) => minutes / s <= 4) ?? 15;
    const top = Math.max(step, Math.ceil(minutes / step) * step);
    const ticks: number[] = [];
    for (let m = 0; m <= top; m += step) ticks.push(m * 60);
    return { max: top * 60, ticks, format: (s) => `${Math.round(s / 60)}m` };
  }
  const hours = maxSeconds / 3600;
  const step = [1, 2, 3, 5, 10, 20, 25, 50, 100, 200].find((s) => hours / s <= 4) ?? Math.ceil(hours / 4);
  const top = Math.ceil(hours / step) * step;
  const ticks: number[] = [];
  for (let h = 0; h <= top; h += step) ticks.push(h * 3600);
  return { max: top * 3600, ticks, format: (s) => `${Math.round(s / 3600)}h` };
}

interface ChartProps {
  buckets: UsageBucket[];
  width: number;
  height?: number;
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  /** Show only every n-th x label (Month view has 28–31 days). */
  labelEvery?: number;
}

function Axes({ scale, width, height }: { scale: Scale; width: number; height: number }) {
  const plotH = height - PAD_TOP - PAD_BOTTOM;
  return (
    <G>
      {scale.ticks.map((tick) => {
        const y = PAD_TOP + plotH - (tick / scale.max) * plotH;
        return (
          <G key={tick}>
            <Line
              x1={PAD_LEFT}
              x2={width - PAD_RIGHT}
              y1={y}
              y2={y}
              stroke={GRID_COLOR}
              strokeWidth={1}
              strokeDasharray={tick === 0 ? undefined : '3,4'}
              opacity={tick === 0 ? 0.9 : 0.6}
            />
            <SvgText x={PAD_LEFT - 6} y={y + 4} fontSize={10} fill={LABEL_COLOR} textAnchor="end">
              {scale.format(tick)}
            </SvgText>
          </G>
        );
      })}
    </G>
  );
}

const showLabel = (index: number, count: number, every: number) =>
  every <= 1 || index === 0 || (index + 1) % every === 0 || index === count - 1;

export function UsageBarChart({ buckets, width, height = 190, selectedKey, onSelect, labelEvery = 1 }: ChartProps) {
  if (width <= PAD_LEFT + PAD_RIGHT) return null;
  const maxTotal = Math.max(0, ...buckets.map((b) => b.gasSeconds + b.electricSeconds));
  const scale = usageScale(maxTotal);
  const plotW = width - PAD_LEFT - PAD_RIGHT;
  const plotH = height - PAD_TOP - PAD_BOTTOM;
  const slot = plotW / buckets.length;
  const barW = Math.max(3, Math.min(28, slot * 0.62));
  const baseY = PAD_TOP + plotH;
  const toH = (s: number) => (s / scale.max) * plotH;

  return (
    <Svg width={width} height={height}>
      <Axes scale={scale} width={width} height={height} />
      {buckets.map((b, i) => {
        const x = PAD_LEFT + i * slot + (slot - barW) / 2;
        const gasH = toH(b.gasSeconds);
        const elecH = toH(b.electricSeconds);
        const empty = b.gasSeconds + b.electricSeconds === 0;
        const dim = selectedKey !== null && selectedKey !== b.key ? 0.4 : 1;
        const r = Math.min(4, barW / 2);
        return (
          <G key={b.key} opacity={dim}>
            {empty ? (
              !b.future && <Rect x={x} y={baseY - 2} width={barW} height={2} rx={1} fill={EMPTY_COLOR} />
            ) : (
              <>
                {gasH > 0 && (
                  <Rect x={x} y={baseY - gasH} width={barW} height={gasH} rx={elecH > 0 ? 0 : r} fill={GAS_COLOR} />
                )}
                {elecH > 0 && (
                  <Rect x={x} y={baseY - gasH - elecH} width={barW} height={elecH} rx={gasH > 0 ? 0 : r} fill={ELECTRIC_COLOR} />
                )}
              </>
            )}
            {showLabel(i, buckets.length, labelEvery) && (
              <SvgText
                x={x + barW / 2}
                y={height - 6}
                fontSize={10}
                fill={selectedKey === b.key ? theme.colors.text : LABEL_COLOR}
                fontWeight={selectedKey === b.key ? '700' : '400'}
                textAnchor="middle"
              >
                {b.label}
              </SvgText>
            )}
            {/* Tap area: the whole column. */}
            {!b.future && (
              <Rect
                x={PAD_LEFT + i * slot}
                y={PAD_TOP}
                width={slot}
                height={plotH + PAD_BOTTOM}
                fill="transparent"
                onPress={() => onSelect(selectedKey === b.key ? null : b.key)}
              />
            )}
          </G>
        );
      })}
    </Svg>
  );
}

export function UsageAreaChart({ buckets, width, height = 190, selectedKey, onSelect }: ChartProps) {
  if (width <= PAD_LEFT + PAD_RIGHT) return null;
  const maxTotal = Math.max(0, ...buckets.map((b) => b.gasSeconds + b.electricSeconds));
  const scale = usageScale(maxTotal);
  const plotW = width - PAD_LEFT - PAD_RIGHT;
  const plotH = height - PAD_TOP - PAD_BOTTOM;
  const slot = plotW / buckets.length;
  const baseY = PAD_TOP + plotH;
  const xAt = (i: number) => PAD_LEFT + i * slot + slot / 2;
  const yAt = (s: number) => baseY - (s / scale.max) * plotH;

  // Draw only up to the current month (no line into the future).
  const shown = buckets.filter((b) => !b.future);
  const pts = shown.map((b, i) => ({
    x: xAt(i),
    gas: yAt(b.gasSeconds),
    top: yAt(b.gasSeconds + b.electricSeconds),
  }));
  const line = (key: 'gas' | 'top') => pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p[key]}`).join(' ');

  let gasArea = '';
  let elecArea = '';
  if (pts.length > 0) {
    const first = pts[0].x;
    const last = pts[pts.length - 1].x;
    gasArea = `${line('gas')} L${last},${baseY} L${first},${baseY} Z`;
    const gasBack = [...pts].reverse().map((p) => `L${p.x},${p.gas}`).join(' ');
    elecArea = `${line('top')} ${gasBack} Z`;
  }

  return (
    <Svg width={width} height={height}>
      <Defs>
        <LinearGradient id="gasFill" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={GAS_COLOR} stopOpacity={0.6} />
          <Stop offset="1" stopColor={GAS_COLOR} stopOpacity={0.05} />
        </LinearGradient>
        <LinearGradient id="elecFill" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={ELECTRIC_COLOR} stopOpacity={0.6} />
          <Stop offset="1" stopColor={ELECTRIC_COLOR} stopOpacity={0.05} />
        </LinearGradient>
      </Defs>
      <Axes scale={scale} width={width} height={height} />

      {pts.length > 1 && (
        <>
          <Path d={elecArea} fill="url(#elecFill)" />
          <Path d={gasArea} fill="url(#gasFill)" />
          <Path d={line('top')} stroke={ELECTRIC_COLOR} strokeWidth={2} fill="none" />
          <Path d={line('gas')} stroke={GAS_COLOR} strokeWidth={2} fill="none" />
        </>
      )}

      {buckets.map((b, i) => {
        const p = pts[i];
        const selected = selectedKey === b.key;
        return (
          <G key={b.key}>
            {p && (
              <>
                <Circle cx={p.x} cy={p.top} r={selected ? 5 : 3} fill={ELECTRIC_COLOR} />
                <Circle cx={p.x} cy={p.gas} r={selected ? 5 : 3} fill={GAS_COLOR} />
              </>
            )}
            {selected && p && (
              <Line x1={p.x} x2={p.x} y1={PAD_TOP} y2={baseY} stroke={theme.colors.text} strokeWidth={1} opacity={0.4} />
            )}
            <SvgText
              x={xAt(i)}
              y={height - 6}
              fontSize={10}
              fill={selected ? theme.colors.text : LABEL_COLOR}
              fontWeight={selected ? '700' : '400'}
              textAnchor="middle"
            >
              {b.label}
            </SvgText>
            {!b.future && (
              <Rect
                x={PAD_LEFT + i * slot}
                y={PAD_TOP}
                width={slot}
                height={plotH + PAD_BOTTOM}
                fill="transparent"
                onPress={() => onSelect(selected ? null : b.key)}
              />
            )}
          </G>
        );
      })}
    </Svg>
  );
}

/** Ring with the gas (orange) and electric (blue) share; the total in the middle. */
export function UsageDonut({
  gasSeconds,
  electricSeconds,
  centerLabel,
  size = 96,
}: {
  gasSeconds: number;
  electricSeconds: number;
  centerLabel: string;
  size?: number;
}) {
  const stroke = 12;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const total = gasSeconds + electricSeconds;
  const gasLen = total > 0 ? (gasSeconds / total) * c : 0;
  const elecLen = total > 0 ? c - gasLen : 0;
  const center = size / 2;

  return (
    <Svg width={size} height={size}>
      <Circle cx={center} cy={center} r={r} stroke={EMPTY_COLOR} strokeWidth={stroke} fill="none" />
      {total > 0 && (
        <G rotation={-90} origin={`${center}, ${center}`}>
          {gasLen > 0 && (
            <Circle
              cx={center}
              cy={center}
              r={r}
              stroke={GAS_COLOR}
              strokeWidth={stroke}
              fill="none"
              strokeDasharray={`${gasLen} ${c}`}
            />
          )}
          {elecLen > 0 && (
            <Circle
              cx={center}
              cy={center}
              r={r}
              stroke={ELECTRIC_COLOR}
              strokeWidth={stroke}
              fill="none"
              strokeDasharray={`${elecLen} ${c}`}
              strokeDashoffset={-gasLen}
            />
          )}
        </G>
      )}
      <SvgText x={center} y={center + 5} fontSize={14} fontWeight="700" fill={theme.colors.text} textAnchor="middle">
        {centerLabel}
      </SvgText>
    </Svg>
  );
}
