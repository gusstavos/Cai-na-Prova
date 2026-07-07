import { MercadoPagoConfig } from "mercadopago";

/**
 * Central Mercado Pago configuration.
 *
 * The PLATFORM client (our own access token) is used for operations that belong
 * to the marketplace itself: reading payment details from webhooks, issuing
 * refunds, and validating webhook signatures.
 *
 * The SELLER client (a teacher's OAuth access token) is used to create Checkout
 * Pro preferences so the money lands in the teacher's account, with the
 * platform commission collected via `marketplace_fee`.
 */

function getPlatformAccessToken(): string {
  const token = process.env.MERCADO_PAGO_ACCESS_TOKEN;
  if (!token) {
    throw new Error("MERCADO_PAGO_ACCESS_TOKEN is not set.");
  }
  return token;
}

/** Platform-owned client (marketplace access token). */
export function getPlatformMpClient(): MercadoPagoConfig {
  return new MercadoPagoConfig({ accessToken: getPlatformAccessToken() });
}

/** Per-seller client built from a teacher's decrypted OAuth access token. */
export function getSellerMpClient(sellerAccessToken: string): MercadoPagoConfig {
  return new MercadoPagoConfig({ accessToken: sellerAccessToken });
}

/** OAuth application credentials used for the teacher connect flow. */
export function getMpOAuthCredentials(): {
  clientId: string;
  clientSecret: string;
} {
  const clientId = process.env.MERCADO_PAGO_CLIENT_ID;
  const clientSecret = process.env.MERCADO_PAGO_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error(
      "MERCADO_PAGO_CLIENT_ID / MERCADO_PAGO_CLIENT_SECRET are not set.",
    );
  }
  return { clientId, clientSecret };
}

/** Webhook signing secret configured in the Mercado Pago dashboard. */
export function getMpWebhookSecret(): string {
  const secret = process.env.MERCADO_PAGO_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error("MERCADO_PAGO_WEBHOOK_SECRET is not set.");
  }
  return secret;
}

/**
 * Platform commission rate (fraction, e.g. 0.20 = 20%). Configurable via
 * `MP_COMMISSION_RATE`; defaults to 0.20 and is clamped to a sane range.
 */
export function getCommissionRate(): number {
  const raw = process.env.MP_COMMISSION_RATE;
  const parsed = raw ? Number(raw) : 0.2;
  if (!Number.isFinite(parsed) || parsed < 0 || parsed >= 1) {
    return 0.2;
  }
  return parsed;
}
