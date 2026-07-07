# Cai na Prova

A Brazilian tutoring marketplace (Expo/React Native + Express API) where parents (Responsável) book paid lessons with teachers (Professor). Students pay up front via Mercado Pago; the platform takes a 20% commission via an immediate marketplace split, and refunds are issued automatically when a lesson is declined or cancelled.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm --filter @workspace/cai-na-prova run dev` — run the Expo app
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL`, `SESSION_SECRET`, `FIREBASE_SERVICE_ACCOUNT`
- Required Mercado Pago secrets: `MERCADO_PAGO_ACCESS_TOKEN`, `MERCADO_PAGO_CLIENT_ID`, `MERCADO_PAGO_CLIENT_SECRET`, `MERCADO_PAGO_WEBHOOK_SECRET`
- Shared non-secret config: `MP_COMMISSION_RATE` (e.g. `0.20`)

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- Mobile: Expo / React Native (`artifacts/cai-na-prova`)
- API: Express 5 (`artifacts/api-server`)
- Auth: Firebase Auth (ID tokens verified server-side); api-server mirrors safe docs to Firestore
- Payments: Mercado Pago marketplace (Checkout Pro preference created with the seller's token + `marketplace_fee`; immediate split, clawed back on refund)
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- API booking/payment/refund state machine: `artifacts/api-server/src/lib/bookings.ts`
- Mercado Pago client + commission rate: `artifacts/api-server/src/lib/mercadoPagoClient.ts`
- MP OAuth onboarding (authorization_code, encrypted tokens): `artifacts/api-server/src/lib/teacherAccounts.ts`, `mercadoPagoOAuth.ts`
- Payment helpers (refundSellerPayment, logPaymentEvent): `artifacts/api-server/src/lib/payments.ts`
- Webhook (HMAC `x-signature` validation, raw body): `artifacts/api-server/src/webhooks/mercadoPagoWebhook.ts`
- DB schema (source of truth): `lib/db` package (bookings, teacherAccounts, payments, payment_transaction_logs, reviews)
- API contract (source of truth): `lib/api-spec` OpenAPI → Orval codegen
- Server-authoritative pricing (base + reputation bands): `lib/pricing` package (`@workspace/pricing`)
- Reviews/ratings (validate + aggregate + mirror): `artifacts/api-server/src/lib/reviews.ts`
- Profile photo upload (Firebase Storage): `artifacts/cai-na-prova/app/(main)/profile.tsx`, `lib/firebase.ts`
- Firestore security rules: `artifacts/cai-na-prova/firestore.rules`; Storage rules: `artifacts/cai-na-prova/storage.rules`

## Architecture decisions

- **api-server owns all state.** Postgres is the source of truth; Firestore only receives mirrored, safe (non-sensitive) docs. Clients cannot create or mutate paid bookings directly — they go through authenticated API endpoints.
- **Immediate marketplace split, no escrow.** The Checkout Pro preference is created with the seller's MP access token and a `marketplace_fee`; money splits at payment time and is clawed back on refund. No payout-release step.
- **Booking state machine:** `awaiting_payment` (draft) → `awaiting_teacher_confirmation` (MP approved) → `confirmed` (teacher accepts + Meet link) | `cancelled` | `refunded` | `completed`.
- **Teacher MP tokens encrypted at rest (AES-256-GCM)** with a key derived from `SESSION_SECRET` (no extra secret needed). Tokens are never mirrored to Firestore or logged; refreshed on expiry/401.
- **Active-slot partial unique index** on (teacherId, date, time) over the active status set; webhook slot conflicts refund the later payment.
- **Refunds never roll back a state claim.** See Gotchas + memory.
- **Pricing is server-authoritative and reputation-based.** Base R$60/hour for all teachers (teachers do NOT set price); the rate rises in bands above a 4.0-star average. The charged amount is computed at booking-draft time from the Postgres review aggregate via `@workspace/pricing` — the client never supplies it. The UI displays price through the same lib, and the teacher detail screen uses the server review aggregate (`GET /teachers/{id}/reviews` → `ratingAvg`) rather than the mirrored Firestore `rating`, so the displayed price matches the charge.
- **Ratings are server-owned.** Parents rate a teacher 0–5 (optional comment) only after a completed lesson; stored in the Postgres `reviews` table (one per booking). The teacher average/`reviewCount` is recomputed server-side and mirrored (with `pricePerHour`) to the Firestore teacher doc for display; clients cannot write those fields.

## Product

- Teachers onboard their own Mercado Pago account via OAuth ("Conectar conta Mercado Pago").
- Parents pay before a booking exists ("Pagar aula"); only an approved payment creates a real lesson awaiting teacher confirmation.
- Teachers accept (lesson confirmed + Google Meet link generated) or decline (automatic refund).
- Both parent and teacher can cancel; paid lessons are auto-refunded and shown clearly as "Cancelada".
- Pricing is fixed at R$60/hour and rises with the teacher's star rating (≥4.0); teachers no longer set their own price.
- After a completed lesson the parent rates the teacher 0–5 stars with an optional comment; the average shows on the teacher's card and detail page.
- Teachers and parents can upload a profile photo (Firebase Storage); cards fall back to initials.
- Status labels in PT-BR: aguardando pagamento / aguardando professor / confirmada / cancelada / reembolsada.

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

- **Webhook redirect URI** the user must register in the Mercado Pago app: `https://<api-domain>/api/teachers/connect/mercadopago/callback`.
- **Never refund before winning an atomic state claim** (compare-and-set on booking status). Refund AFTER the claim; never roll the claim back on a refund failure (that would re-activate a refunded booking). Stranded refunds self-heal via idempotent repair on the next retry.
- **All MP refunds use deterministic idempotency keys** (`refund_<id>`, `refund_cancelled_<id>`, `refund_conflict_<id>`) so concurrent webhooks / retries cannot double-refund.
- **Audit logs are gated on conditional-update `RETURNING`** — only log when a row actually transitioned, to avoid duplicate audit entries.
- Webhook handler reads the raw body BEFORE the JSON parser to validate the HMAC signature.
- **Never create a partial `teachers/{uid}` Firestore doc.** Profile-photo upload only writes `photoUrl` to the teacher doc when it already exists (`getDoc` gate); a doc with only `photoUrl` (no name/subjects) would break the marketplace listing/card.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
- See `.agents/memory/mercadopago-refund-concurrency.md` for the full money-integrity model
