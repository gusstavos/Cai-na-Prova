---
name: api-server integration tests
description: How to write/run integration tests for the Express api-server (vitest + supertest + real Postgres, mocked Firebase/Mercado Pago).
---

The api-server is tested with **vitest + supertest** driving the real exported
Express `app` against the **real Postgres** (the source of truth), mocking only
the external boundaries: Firebase (`src/lib/firebaseAdmin`) and the Mercado Pago
refund call (`refundSellerPayment` in `src/lib/payments`) + seller token
(`src/lib/teacherAccounts`).

**Run:** `pnpm --filter @workspace/api-server run test` (script: `vitest run`).
Test files live in `artifacts/api-server/test/**/*.test.ts`.

**Why these specific setup choices (don't undo them without reason):**
- The artifact tsconfig has `include: ["src"]`, so `test/` and `vitest.config.ts`
  are intentionally NOT typechecked by `pnpm typecheck`/build. The test uses
  top-level `await import(...)` (after `vi.mock`) which esbuild handles at runtime.
- vitest config sets `env: { NODE_ENV: "production", LOG_LEVEL: "silent" }`.
  NODE_ENV=production stops the pino logger from spawning the pino-pretty worker
  thread (would otherwise keep the process alive / add noise); LOG_LEVEL=silent
  quiets request logs.
- `fileParallelism: false` because all files share one Postgres DB.
- Auth is mocked by making the bearer token equal the caller uid
  (`verifyIdToken` returns `{ uid: token }`). The review + cancel routes are
  guarded by `requireAuth` only (no role gate) — authorization is by booking
  ownership — so no Firestore role docs are needed for those.
- Mock firebaseAdmin **fully** (it needs real creds at call time); mock
  payments/teacherAccounts **partially** via `importActual` so other real
  exports still register their routes at import time (a fully-stubbed module
  would make some route handlers `undefined` and crash Express registration).
- The fake Firestore records mirrored docs so tests can assert exactly what the
  mobile UI reads (booking `status`, `reviewed`, teacher `pricePerHour`).

**Unrelated pre-existing breakage:** `artifacts/mockup-sandbox` (Canvas) fails
`pnpm typecheck` with React 19 `@types/react` mismatches in `calendar.tsx` /
`spinner.tsx`. Not caused by api-server work; ignore it for api-server changes.
