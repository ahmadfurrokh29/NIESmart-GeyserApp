import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Rect, Text as SvgText } from 'react-native-svg';
import { theme } from '../constants/theme';

/**
 * Home screen dial.
 *
 * Geyser ON:
 *   - centre: the TARGET temperature
 *   - ring: progress of the water towards the target (current ÷ target),
 *     starting at 12 o'clock and going clockwise; full when current = target
 *   - a dot at the end of the progress, with the current temperature in a
 *     small label just outside the ring
 *   - water hotter than the target: full ring in orange
 * Geyser OFF:
 *   - centre: the CURRENT temperature; the ring is dimmed, no dot or label
 * No valid reading (sensor error, e.g. -127): "--", empty ring, no dot.
 */

interface TemperatureDialProps {
  /** Current water temperature, or null when there is no valid reading. */
  current: number | null;
  /** Target temperature set by the user or a schedule. */
  target: number;
  isOn: boolean;
  /** Ring colour (the app's temperature colour). */
  color: string;
  /** Diameter of the ring itself. */
  size?: number;
  strokeWidth?: number;
}

/** Ring colour when the water is hotter than the target. */
const OVER_TARGET_COLOR = '#F97316';
/** Space around the ring for the current-temperature label. */
const LABEL_SPACE = 36;

export const TemperatureDial: React.FC<TemperatureDialProps> = ({
  current,
  target,
  isOn,
  color,
  size = 150,
  strokeWidth = 8,
}) => {
  const canvas = size + LABEL_SPACE * 2;
  const center = canvas / 2;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  const hasReading = current !== null;
  const overTarget = hasReading && target > 0 && current > target;
  const progress = hasReading && target > 0 ? Math.max(0, Math.min(1, current / target)) : 0;

  const arcColor = !isOn ? theme.colors.textMuted : overTarget ? OVER_TARGET_COLOR : color;
  const showMarker = isOn && hasReading && progress > 0;

  // Point on the ring where the progress ends (0 = 12 o'clock, clockwise).
  const angle = progress * 2 * Math.PI;
  const dotX = center + radius * Math.sin(angle);
  const dotY = center - radius * Math.cos(angle);
  // The label sits a little further out, on the same line from the centre.
  const labelRadius = radius + strokeWidth / 2 + 16;
  const labelX = center + labelRadius * Math.sin(angle);
  const labelY = center - labelRadius * Math.cos(angle);
  const labelText = hasReading ? `${current}°` : '';
  const labelWidth = 10 + labelText.length * 6.5;

  const centreValue = isOn ? String(target) : hasReading ? String(current) : '--';
  const centreLabel = isOn ? 'Target' : 'Current';

  return (
    <View
      style={{ width: canvas, height: canvas }}
      accessible
      accessibilityLabel={
        isOn
          ? `Target ${target} degrees. Water is at ${hasReading ? `${current} degrees` : 'an unknown temperature'}.`
          : `Geyser off. Water is at ${hasReading ? `${current} degrees` : 'an unknown temperature'}.`
      }
    >
      <Svg width={canvas} height={canvas}>
        {/* Background ring */}
        <Circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={theme.colors.surface}
          strokeWidth={strokeWidth}
        />

        {/* Progress, from 12 o'clock clockwise */}
        {progress > 0 && (
          <G rotation="-90" origin={`${center}, ${center}`}>
            <Circle
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke={arcColor}
              strokeWidth={strokeWidth}
              strokeDasharray={`${circumference * progress} ${circumference}`}
              strokeLinecap="round"
              opacity={isOn ? 1 : 0.6}
            />
          </G>
        )}

        {/* Dot where the current temperature is, and its label outside the ring */}
        {showMarker && (
          <>
            <Circle cx={dotX} cy={dotY} r={strokeWidth} fill={arcColor} stroke="#FFFFFF" strokeWidth={2} />
            <Rect
              x={labelX - labelWidth / 2}
              y={labelY - 10}
              width={labelWidth}
              height={20}
              rx={10}
              fill="rgba(0,0,0,0.55)"
            />
            <SvgText
              x={labelX}
              y={labelY + 4}
              fill="#FFFFFF"
              fontSize={12}
              fontWeight="bold"
              textAnchor="middle"
            >
              {labelText}
            </SvgText>
          </>
        )}
      </Svg>

      <View style={[StyleSheet.absoluteFill, styles.centre]} pointerEvents="none">
        <Text style={styles.value} maxFontSizeMultiplier={1.2}>
          {centreValue}
        </Text>
        <Text style={styles.unit} maxFontSizeMultiplier={1.2}>
          °C
        </Text>
        <Text style={styles.label} maxFontSizeMultiplier={1.2}>
          {centreLabel}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  centre: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  value: {
    fontSize: 48,
    fontWeight: '800',
    color: theme.colors.text,
  },
  unit: {
    fontSize: 16,
    color: theme.colors.text,
    marginTop: -4,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text,
    // Keeps the label readable on the light parts of the photo background.
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginTop: 2,
  },
});
