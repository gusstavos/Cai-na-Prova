---
name: Metro cache after codegen
description: Why Expo shows "Unable to resolve ./generated/api" after running OpenAPI codegen
---
After `pnpm --filter @workspace/api-spec run codegen` creates brand-new generated
files (e.g. `lib/api-client-react/src/generated/api.ts`), the Metro bundler keeps
serving "Unable to resolve './generated/api'" even though the file exists and
`tsc` resolves it fine. Restarting the Expo workflow alone does NOT fix it —
Metro reloads its persistent cache from disk.

**Fix:** delete the Metro caches, then restart the Expo workflow:
`rm -rf /tmp/metro-cache /tmp/metro-file-map-* /tmp/haste-* artifacts/<app>/node_modules/.cache`

**Why:** Metro caches the module-resolution graph; a path that did not exist when
the cache was first built stays "unresolvable" until the cache is cleared.
**How to apply:** any time codegen ADDS a new generated module (not just edits an
existing one) and Expo then can't resolve it, clear the cache before debugging
imports — the import is almost certainly fine.
