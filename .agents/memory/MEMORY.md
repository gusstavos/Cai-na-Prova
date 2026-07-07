# Memory index

- [api-server esbuild externals](api-server-esbuild-externals.md) — packages with `__dirname`-relative runtime assets (SQL migrations) must be esbuild `external` or they silently break.
- [Expo Metro root deps](expo-metro-root-deps.md) — stray `_tmp_*` dirs under root `node_modules/.pnpm` crash Metro's watcher with ENOENT; remove them.
- [Stripe Connect + Brazil](stripe-connect-brazil.md) — US platform can charge BRL but can't pay out to Brazil; build domestic/BRL, don't hard-code account country, payouts need Stripe Brasil. (Cai na Prova migrated OFF Stripe to Mercado Pago for this reason.)
- [Orval query hook options](orval-query-options-querykey.md) — generated useGetX `query` options are non-Partial, so passing `{ enabled }` also needs `queryKey: getGetXQueryKey(...)`.
- [Mercado Pago refund concurrency](mercadopago-refund-concurrency.md) — money-integrity invariants: claim-before-refund, never roll back a claim, idempotency keys per reason, stranded-refund healing, cancelled-draft race.
- [api-server integration tests](api-server-integration-tests.md) — vitest+supertest drive real app against real Postgres, mock only Firebase/MP; NODE_ENV=production to kill pino-pretty worker; test/ excluded from tsconfig.
