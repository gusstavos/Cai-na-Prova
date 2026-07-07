/**
 * Reputation-based lesson pricing — the SINGLE source of truth for how a
 * teacher's price is derived from their average rating.
 *
 * Every teacher starts at the same fixed base price (R$60,00). Teachers do NOT
 * set their own price. As their average rating climbs above the configured
 * thresholds, the price rises by the band's percentage. This module is consumed
 * by BOTH the API server (which charges the authoritative price at checkout) and
 * the Expo app (which displays it), so the displayed price always matches the
 * charged price.
 *
 * The price the server charges is computed from the server-side rating
 * aggregate (Postgres), never from any client-written value.
 */

export interface PricingBand {
  /** Inclusive minimum average rating for this band to apply. */
  minRating: number;
  /** Percentage increase over the base price (e.g. 10 = +10%). */
  increasePct: number;
}

export interface PricingConfig {
  /** Base lesson price in integer cents. R$60,00 = 6000. */
  basePriceCents: number;
  /**
   * Rating bands. The highest band whose `minRating` the teacher meets wins.
   * Edit these to tune the progression (percentages and thresholds).
   */
  bands: PricingBand[];
}

/**
 * Default pricing: fixed R$60,00 up to a 4.0 average; it only starts rising once
 * a teacher consistently rates above 4.0.
 *   < 4.3        -> R$60,00  (base)
 *   4.3 – 4.49   -> +10%  = R$66,00
 *   4.5 – 4.79   -> +15%  = R$69,00
 *   >= 4.8       -> +25%  = R$75,00
 */
export const DEFAULT_PRICING_CONFIG: PricingConfig = {
  basePriceCents: 6000,
  bands: [
    { minRating: 4.3, increasePct: 10 },
    { minRating: 4.5, increasePct: 15 },
    { minRating: 4.8, increasePct: 25 },
  ],
};

/**
 * Returns the lesson price in integer cents for a given average rating. A
 * missing/invalid rating (e.g. a teacher with no reviews) yields the base price.
 */
export function calculatePriceCents(
  rating: number | null | undefined,
  config: PricingConfig = DEFAULT_PRICING_CONFIG,
): number {
  const safeRating =
    typeof rating === "number" && Number.isFinite(rating) ? rating : 0;

  let increasePct = 0;
  for (const band of config.bands) {
    if (safeRating >= band.minRating && band.increasePct > increasePct) {
      increasePct = band.increasePct;
    }
  }

  return Math.round(config.basePriceCents * (1 + increasePct / 100));
}

/** Convenience wrapper returning the price in reais (e.g. 66 for R$66,00). */
export function calculatePriceReais(
  rating: number | null | undefined,
  config: PricingConfig = DEFAULT_PRICING_CONFIG,
): number {
  return calculatePriceCents(rating, config) / 100;
}
