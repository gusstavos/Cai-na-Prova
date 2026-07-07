import { db, teacherAccountsTable, eq } from "@workspace/db";
import { getAdminFirestore } from "./firebaseAdmin";
import { encryptSecret, decryptSecret } from "./tokenCrypto";
import {
  exchangeCodeForTokens,
  refreshAccessToken,
  type MpTokenResponse,
} from "./mercadoPagoOAuth";

/**
 * Teacher ⇄ Mercado Pago account mapping. Seller OAuth tokens are stored
 * encrypted; only safe flags are mirrored to Firestore. Postgres is the source
 * of truth.
 */

export type ConnectStatus = {
  connected: boolean;
  mpUserId: string | null;
  onboardingStatus: "not_started" | "connected";
};

export type SellerContext = { accessToken: string; mpUserId: string };

/** Margin before token expiry at which we proactively refresh. */
const REFRESH_SKEW_MS = 5 * 60 * 1000;

async function getStoredAccount(firebaseUid: string) {
  const rows = await db
    .select()
    .from(teacherAccountsTable)
    .where(eq(teacherAccountsTable.firebaseUid, firebaseUid))
    .limit(1);
  return rows[0] ?? null;
}

function expiryFromNow(expiresInSeconds: number): Date {
  const safe = Number.isFinite(expiresInSeconds) ? expiresInSeconds : 0;
  return new Date(Date.now() + safe * 1000);
}

async function persistTokens(
  firebaseUid: string,
  tok: MpTokenResponse,
): Promise<void> {
  const accessTokenEnc = encryptSecret(tok.access_token);
  const refreshTokenEnc = tok.refresh_token
    ? encryptSecret(tok.refresh_token)
    : null;
  const tokenExpiresAt = expiryFromNow(tok.expires_in);
  const mpUserId = String(tok.user_id);
  const scope = tok.scope ?? null;
  const liveMode =
    typeof tok.live_mode === "boolean" ? String(tok.live_mode) : null;

  await db
    .insert(teacherAccountsTable)
    .values({
      firebaseUid,
      mpUserId,
      accessTokenEnc,
      refreshTokenEnc,
      tokenExpiresAt,
      scope,
      liveMode,
      onboardingStatus: "connected",
    })
    .onConflictDoUpdate({
      target: teacherAccountsTable.firebaseUid,
      set: {
        mpUserId,
        accessTokenEnc,
        refreshTokenEnc,
        tokenExpiresAt,
        scope,
        liveMode,
        onboardingStatus: "connected",
        updatedAt: new Date(),
      },
    });
}

async function mirrorConnectFlags(
  firebaseUid: string,
  connected: boolean,
  mpUserId: string | null,
): Promise<void> {
  try {
    await getAdminFirestore()
      .collection("teachers")
      .doc(firebaseUid)
      .set(
        {
          paymentsProvider: "mercado_pago",
          paymentsConnected: connected,
          paymentsOnboardingStatus: connected ? "connected" : "not_started",
          mercadoPagoUserId: mpUserId,
        },
        { merge: true },
      );
  } catch {
    // Best-effort mirror; Postgres remains the source of truth for payments.
  }
}

/** Exchanges the OAuth code, stores encrypted tokens, mirrors safe flags. */
export async function connectTeacherFromCode(
  firebaseUid: string,
  code: string,
): Promise<void> {
  const tok = await exchangeCodeForTokens(code);
  await persistTokens(firebaseUid, tok);
  await mirrorConnectFlags(firebaseUid, true, String(tok.user_id));
}

/** Connection status for the authenticated teacher. */
export async function getConnectStatus(
  firebaseUid: string,
): Promise<ConnectStatus> {
  const account = await getStoredAccount(firebaseUid);
  if (!account) {
    return {
      connected: false,
      mpUserId: null,
      onboardingStatus: "not_started",
    };
  }
  return {
    connected: true,
    mpUserId: account.mpUserId,
    onboardingStatus: "connected",
  };
}

/**
 * Returns a valid (decrypted) seller access token plus the MP user id for a
 * teacher, transparently refreshing the token when near expiry. Returns null if
 * the teacher never connected their Mercado Pago account.
 */
export async function getSellerContext(
  firebaseUid: string,
): Promise<SellerContext | null> {
  const account = await getStoredAccount(firebaseUid);
  if (!account) return null;

  const expiresAt = account.tokenExpiresAt
    ? account.tokenExpiresAt.getTime()
    : 0;
  const nearExpiry = expiresAt > 0 && Date.now() > expiresAt - REFRESH_SKEW_MS;

  let accessToken: string;
  if (nearExpiry && account.refreshTokenEnc) {
    try {
      const tok = await refreshAccessToken(decryptSecret(account.refreshTokenEnc));
      await persistTokens(firebaseUid, tok);
      accessToken = tok.access_token;
    } catch {
      accessToken = decryptSecret(account.accessTokenEnc);
    }
  } else {
    accessToken = decryptSecret(account.accessTokenEnc);
  }

  return { accessToken, mpUserId: account.mpUserId };
}

/** Convenience wrapper returning just the seller access token (or null). */
export async function getValidSellerAccessToken(
  firebaseUid: string,
): Promise<string | null> {
  const ctx = await getSellerContext(firebaseUid);
  return ctx?.accessToken ?? null;
}

/** Looks up a teacher (by firebase uid) from their Mercado Pago user id. */
export async function getTeacherByMpUserId(mpUserId: string) {
  const rows = await db
    .select()
    .from(teacherAccountsTable)
    .where(eq(teacherAccountsTable.mpUserId, mpUserId))
    .limit(1);
  return rows[0] ?? null;
}
