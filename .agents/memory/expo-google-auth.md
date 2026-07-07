---
name: Expo Google useAuthRequest client IDs
description: Why all platform client IDs must be passed to Google.useAuthRequest, and how native sign-in really gets enabled.
---

# Expo Google.useAuthRequest requires per-platform client IDs

`Google.useAuthRequest` (expo-auth-session/providers/google) runs at component
render and throws `Client Id property 'iosClientId' must be defined` on iOS
(and the android equivalent) whenever the platform-specific client ID is
undefined. Passing only `webClientId` crashes native at the hook call line.

**Rule:** always pass `webClientId`, `iosClientId`, and `androidClientId`. Use a
chained fallback (`platformId ?? webId ?? "not-configured"`) so the hook never
sees `undefined`.

**Why:** the fallback only prevents the *crash*. Real native Google OAuth still
fails validation until genuine iOS/Android OAuth client IDs (created in Google
Cloud Console) are set. A web client ID used as the native ID is crash-prevention
only, not a working native login.

**How to apply:** gate the Google button's `promptAsync()` on the *current
platform's* client ID (not just the web one) so native users get a clear
"configure EXPO_PUBLIC_GOOGLE_IOS/ANDROID_CLIENT_ID" message instead of a broken
OAuth round-trip. Env vars used here: `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`,
`EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID`.
