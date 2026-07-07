import { getMpOAuthCredentials } from "./mercadoPagoClient";
import { getPublicOrigin } from "./origin";

/**
 * Mercado Pago OAuth (authorization_code) helpers for the teacher connect flow.
 *
 * We talk to the documented OAuth endpoints directly (stable, well-documented)
 * rather than via the SDK so the token shape is explicit.
 */

const MP_AUTHORIZE_URL = "https://auth.mercadopago.com/authorization";
const MP_OAUTH_TOKEN_URL = "https://api.mercadopago.com/oauth/token";

/** Redirect URI the teacher returns to after authorizing on Mercado Pago. */
export function getConnectRedirectUri(): string {
  return `${getPublicOrigin()}/api/teachers/connect/mercadopago/callback`;
}

/** Builds the Mercado Pago OAuth authorization URL for the connect flow. */
export function buildAuthorizationUrl(state: string): string {
  const { clientId } = getMpOAuthCredentials();
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    platform_id: "mp",
    state,
    redirect_uri: getConnectRedirectUri(),
  });
  return `${MP_AUTHORIZE_URL}?${params.toString()}`;
}

export type MpTokenResponse = {
  access_token: string;
  refresh_token: string;
  user_id: number;
  expires_in: number;
  scope?: string;
  live_mode?: boolean;
  token_type?: string;
  public_key?: string;
};

async function postOAuth(
  body: Record<string, string>,
): Promise<MpTokenResponse> {
  const res = await fetch(MP_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Mercado Pago OAuth request failed (${res.status}): ${text}`);
  }
  return (await res.json()) as MpTokenResponse;
}

/** Exchanges an authorization code for seller access/refresh tokens. */
export async function exchangeCodeForTokens(
  code: string,
): Promise<MpTokenResponse> {
  const { clientId, clientSecret } = getMpOAuthCredentials();
  return postOAuth({
    grant_type: "authorization_code",
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: getConnectRedirectUri(),
  });
}

/** Refreshes a seller access token using its refresh token. */
export async function refreshAccessToken(
  refreshToken: string,
): Promise<MpTokenResponse> {
  const { clientId, clientSecret } = getMpOAuthCredentials();
  return postOAuth({
    grant_type: "refresh_token",
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
  });
}
