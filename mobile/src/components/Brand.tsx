import React from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Defs, G, LinearGradient, Path, Stop } from "react-native-svg";

import { APP_NAME } from "../constants/config";
import { colors } from "../constants/theme";

const HEART =
  "M32 58 C32 58 6 41 6 25 C6 15 14 9 22 9 C27 9 30 11.5 32 15 C34 11.5 37 9 42 9 C50 9 58 15 58 25 C58 41 32 58 32 58 Z";
const MINI_HEART =
  "M0 0 C0 0 -5 -3 -5 -7 C-5 -10 -2.5 -12 0 -9.5 C2.5 -12 5 -10 5 -7 C5 -3 0 0 0 0 Z";

/**
 * Original, hand-authored mark: a neon couple silhouette inside a heart.
 * Drawn in code so it is free of third-party copyright and scales cleanly.
 */
export function BrandMark({ size = 42 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Defs>
        <LinearGradient id="pagalHeart" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0%" stopColor="#FF4FA3" />
          <Stop offset="55%" stopColor="#FF1684" />
          <Stop offset="100%" stopColor="#D6006E" />
        </LinearGradient>
      </Defs>

      {/* soft neon glow */}
      <Path d={HEART} fill="#FF2E91" opacity={0.18} transform="translate(32 33) scale(1.12) translate(-32 -33)" />

      {/* main heart */}
      <Path d={HEART} fill="url(#pagalHeart)" stroke={colors.white} strokeWidth={2.4} />

      {/* couple silhouettes */}
      <Path d="M14 52 C14 42 18 36 24 36 C30 36 34 42 34 52 Z" fill="#3B0A4D" />
      <Circle cx="24" cy="27" r="6" fill="#3B0A4D" />
      <Path d="M18 26 C18 19 30 19 30 26 L27.5 22.5 L24 21 L20.5 24 Z" fill="#3B0A4D" />

      <Path d="M33 52 C33 43 36 38 40 38 C45 38 48 43 49 52 Z" fill="#3B0A4D" />
      <Circle cx="40" cy="29" r="5.5" fill="#3B0A4D" />
      <Path d="M44.5 28 C49 29 49 36 45 38.5 L43 35 Z" fill="#3B0A4D" />

      {/* tiny heart between them */}
      <G transform="translate(32 33) scale(0.26)">
        <Path d={MINI_HEART} fill={colors.white} />
      </G>

      {/* floating hearts */}
      <G transform="translate(11 12) scale(0.45)" opacity={0.95}>
        <Path d={MINI_HEART} fill="#FF5FB0" />
      </G>
      <G transform="translate(55 10) scale(0.35)" opacity={0.9}>
        <Path d={MINI_HEART} fill="#FF5FB0" />
      </G>
    </Svg>
  );
}

export function BrandWordmark({
  size = 28,
  dark = false,
}: {
  size?: number;
  dark?: boolean;
}) {
  return (
    <View style={styles.wordmarkRow}>
      <BrandMark size={size + 16} />
    </View>
  );
}

export function BrandLockup({
  size = 28,
  dark = false,
  tagline = APP_NAME,
}: {
  size?: number;
  dark?: boolean;
  tagline?: string;
}) {
  return (
    <View style={styles.lockup}>
      <BrandWordmark size={size} dark={dark} />
      <Text
        style={[
          styles.tagline,
          { color: dark ? "rgba(255,255,255,0.72)" : colors.muted },
        ]}
      >
        {tagline}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wordmarkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  wordmark: {
    fontWeight: "800",
    letterSpacing: -1.1,
  },
  lockup: {
    alignItems: "flex-start",
  },
  tagline: {
    marginLeft: 3,
    marginTop: 1,
    fontSize: 9.5,
    fontWeight: "600",
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
});
