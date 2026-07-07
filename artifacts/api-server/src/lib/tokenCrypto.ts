import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

/**
 * Symmetric encryption + signed-state helpers for the Mercado Pago integration.
 *
 * The AES key is DERIVED from the existing `SESSION_SECRET` (via scrypt) so no
 * new secret is required. Seller OAuth tokens are encrypted at rest with
 * AES-256-GCM; the OAuth `state` is a short-lived stateless HMAC token, so the
 * connect flow needs no extra DB table.
 */

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error("SESSION_SECRET is not set; cannot secure Mercado Pago tokens.");
  }
  return secret;
}

let cachedKey: Buffer | null = null;

/** Derives a stable 32-byte AES key from SESSION_SECRET. */
function getEncryptionKey(): Buffer {
  if (cachedKey) return cachedKey;
  cachedKey = scryptSync(getSessionSecret(), "cai-na-prova:mp-token:v1", 32);
  return cachedKey;
}

/** AES-256-GCM encrypt → base64(iv(12) || authTag(16) || ciphertext). */
export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

/** Reverse of {@link encryptSecret}. Throws if the payload was tampered with. */
export function decryptSecret(payload: string): string {
  const buf = Buffer.from(payload, "base64");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const enc = buf.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", getEncryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
}

type StatePayload = { uid: string; exp: number };

/**
 * Signs a short-lived, stateless OAuth `state` token binding the connect flow to
 * a teacher uid. Format: base64url(payload).base64url(hmac).
 */
export function signState(uid: string, ttlMs = 10 * 60 * 1000): string {
  const payload = Buffer.from(
    JSON.stringify({ uid, exp: Date.now() + ttlMs } satisfies StatePayload),
  ).toString("base64url");
  const sig = createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

/** Verifies a state token from {@link signState}; returns the uid or null. */
export function verifyState(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expected = createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const data = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as StatePayload;
    if (typeof data.uid !== "string" || typeof data.exp !== "number") {
      return null;
    }
    if (Date.now() > data.exp) return null;
    return data.uid;
  } catch {
    return null;
  }
}
