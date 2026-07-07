import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

const GOLD = "#F59E0B";
const EMPTY = "#CBD5E1";

/**
 * Subtle high/low color cue for an aggregate rating (Uber/iFood style): warm
 * green for excellent, gold for good, amber for fair, red for poor, and a
 * neutral grey for "new" (no ratings yet). Returns a foreground + background
 * pair so the pill reads clearly in light and dark themes.
 */
export function ratingTone(rating: number, hasRatings = true): {
  fg: string;
  bg: string;
} {
  if (!hasRatings) return { fg: "#64748B", bg: "rgba(100,116,139,0.12)" };
  if (rating >= 4.5) return { fg: "#15803D", bg: "rgba(22,163,74,0.12)" };
  if (rating >= 4.0) return { fg: "#B45309", bg: "rgba(245,158,11,0.14)" };
  if (rating >= 2.5) return { fg: "#C2410C", bg: "rgba(249,115,22,0.14)" };
  return { fg: "#B91C1C", bg: "rgba(239,68,68,0.12)" };
}

/**
 * Interactive 1–5 star picker. Reports an integer rating (matches the server's
 * integer 0–5 validation).
 */
export function StarRating({
  value,
  onChange,
  size = 36,
  disabled = false,
}: {
  value: number;
  onChange: (rating: number) => void;
  size?: number;
  disabled?: boolean;
}) {
  return (
    <View style={styles.row}>
      {[1, 2, 3, 4, 5].map((star) => (
        <Pressable
          key={star}
          onPress={() => onChange(star)}
          disabled={disabled}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`${star} ${star === 1 ? "estrela" : "estrelas"}`}
        >
          <Ionicons
            name={star <= value ? "star" : "star-outline"}
            size={size}
            color={star <= value ? GOLD : EMPTY}
          />
        </Pressable>
      ))}
    </View>
  );
}

/** Read-only star display rounded to the nearest whole star. */
export function StarsDisplay({
  rating,
  size = 14,
  color = GOLD,
}: {
  rating: number;
  size?: number;
  color?: string;
}) {
  const rounded = Math.round(rating);
  return (
    <View style={styles.rowTight}>
      {[1, 2, 3, 4, 5].map((star) => (
        <Ionicons
          key={star}
          name={star <= rounded ? "star" : "star-outline"}
          size={size}
          color={star <= rounded ? color : EMPTY}
        />
      ))}
    </View>
  );
}

/**
 * Compact rating badge: a single star + the numeric average, tinted by a subtle
 * high/low color cue, with an optional review count. Falls back to a neutral
 * "Novo" pill when the subject has no ratings yet. Shared across the marketplace
 * card, teacher detail hero, and both home screens for a consistent look.
 */
export function RatingPill({
  rating,
  reviewCount,
  size = 13,
  onDark = false,
}: {
  rating: number;
  reviewCount?: number;
  size?: number;
  /** Render a solid white pill (with tinted content) for colored/dark backgrounds. */
  onDark?: boolean;
}) {
  const hasRatings = reviewCount == null ? rating > 0 : reviewCount > 0;
  const tone = ratingTone(rating, hasRatings);
  const bg = onDark ? "#FFFFFF" : tone.bg;
  return (
    <View style={[styles.pill, { backgroundColor: bg }]}>
      <Ionicons name="star" size={size} color={tone.fg} />
      <Text style={[styles.pillText, { color: tone.fg, fontSize: size }]}>
        {hasRatings ? rating.toFixed(1) : "Novo"}
      </Text>
      {hasRatings && reviewCount != null && reviewCount > 0 && (
        <Text style={[styles.pillCount, { color: tone.fg, fontSize: size - 2 }]}>
          ({reviewCount})
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 10 },
  rowTight: { flexDirection: "row", gap: 2 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 100,
    alignSelf: "flex-start",
  },
  pillText: { fontWeight: "700", fontFamily: "Inter_700Bold" },
  pillCount: { fontWeight: "500", fontFamily: "Inter_500Medium", opacity: 0.85 },
});
