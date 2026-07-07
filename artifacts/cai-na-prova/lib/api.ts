import { Platform } from "react-native";
import { setBaseUrl, setAuthTokenGetter } from "@workspace/api-client-react";
import { getAuth } from "@/lib/firebase";

function stripProtocol(value: string): string {
  return value.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

/**
 * Resolves the origin of the API server. The generated client already prefixes
 * request paths with `/api`, so this returns only the scheme + host.
 *
 * In development `EXPO_PUBLIC_DOMAIN` is set to the Replit dev domain; in a
 * production web build it is baked in at build time. On web we can fall back to
 * same-origin relative requests when it is missing.
 */
export function getApiOrigin(): string | null {
  const domain = process.env.EXPO_PUBLIC_DOMAIN;
  if (domain && domain.length > 0) {
    return `https://${stripProtocol(domain)}`;
  }
  // Same-origin relative requests work for the web build.
  if (Platform.OS === "web") {
    return null;
  }
  return null;
}

let configured = false;

/**
 * Configures the generated API client once: points it at the API server origin
 * and attaches a fresh Firebase ID token to every request.
 */
export function configureApiClient(): void {
  if (configured) {
    return;
  }
  configured = true;

  setBaseUrl(getApiOrigin());

  setAuthTokenGetter(async () => {
    try {
      const current = getAuth().currentUser;
      if (!current) {
        return null;
      }
      return await current.getIdToken();
    } catch {
      return null;
    }
  });
}
