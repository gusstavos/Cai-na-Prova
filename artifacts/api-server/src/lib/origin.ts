/**
 * Resolves the public HTTPS origin this server is reachable at, used to build
 * Mercado Pago redirect URLs (OAuth connect callback, Checkout back URLs, and
 * the webhook notification URL).
 *
 * In production `REPLIT_DOMAINS` is a comma-separated list of published domains;
 * in development `REPLIT_DEV_DOMAIN` holds the dev preview domain.
 */
export function getPublicOrigin(): string {
  const domains = process.env.REPLIT_DOMAINS;
  if (domains) {
    const first = domains.split(",")[0]?.trim();
    if (first) {
      return `https://${first.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
    }
  }

  const dev = process.env.REPLIT_DEV_DOMAIN;
  if (dev) {
    return `https://${dev.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  }

  throw new Error(
    "No public domain available (REPLIT_DOMAINS / REPLIT_DEV_DOMAIN unset).",
  );
}
