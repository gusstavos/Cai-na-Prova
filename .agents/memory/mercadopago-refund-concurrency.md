---
name: Mercado Pago refund & booking concurrency model
description: Money-integrity invariants for the Cai na Prova MP marketplace — claim-before-refund, idempotency keys, stranded-refund healing, cancelled-draft race.
---

# Mercado Pago refund & booking concurrency model

The rules below are the result of several architect review rounds that kept
surfacing money-loss / double-refund races. They are NOT obvious from a casual
read of `bookings.ts` and must be preserved across any future change to the
booking/payment lifecycle.

## Rule 1 — Never refund without first winning an atomic state claim
Every refund entrypoint (teacher decline, either-side cancel, manual refund,
webhook slot-conflict, webhook cancelled-draft) does a compare-and-set on the
booking status (`UPDATE ... WHERE id AND status IN (<refundable set>) RETURNING`)
BEFORE calling Mercado Pago. If 0 rows come back, another path already claimed it
→ do NOT refund.

**Why:** without the claim, two concurrent requests (e.g. webhook + user cancel)
both call MP and/or both mutate state, double-refunding or double-settling.

## Rule 2 — Never roll back a state claim on a refund failure
If `refundSellerPayment` throws AFTER the claim succeeded, do NOT revert the
booking back to its prior (active) status. That would re-activate a booking whose
money is mid-refund. Instead leave it `refunded` and let the stranded-refund
repair path heal it.

**Why:** a rollback re-opens a refunded booking, which can then be completed/paid
out — money leaves twice.

## Rule 3 — Stranded refunds self-heal idempotently
`repairRefundIfStranded(booking)` runs whenever a refund entrypoint observes an
already-`refunded` booking (both the early-return path and the lost-claim
`!final` path of decline/cancel/refundPayment). It looks for an `approved`
payment; if found, re-issues the refund with the SAME idempotency key and settles
the payment row. No approved payment → no-op. Teacher MP account unavailable →
throws 409 so the stranded state surfaces instead of silently persisting.

## Rule 4 — Deterministic idempotency keys per refund reason
- normal refund: `refund_<bookingId>`
- cancelled-draft refund: `refund_cancelled_<bookingId>`
- slot-conflict refund: `refund_conflict_<bookingId>`

MP dedupes on these, so concurrent webhook redeliveries + a user action cannot
double-refund the same payment.

## Rule 5 — Log audit events only on an actual row transition
`settleBookingRefund` / `refundCancelledDraft` write the payment-transaction log
ONLY when the conditional payment-row update returns a row (i.e. it actually
transitioned `approved`/`pending` → `refunded`). Repeat calls (idempotent
retries) update 0 rows → no duplicate audit log.

## Rule 6 — Cancelled-draft-then-approved race
A webhook can read a booking as `awaiting_payment`, then a concurrent in-app
cancel flips it to `cancelled`, yet the approval transaction still commits the
payment row as `approved` (the booking update matches 0 rows and returns null
WITHOUT throwing, so the tx commits). The `!transitioned` branch of
`handleApprovedPayment` therefore reloads booking + payment and, if the booking
is now `cancelled`, calls `refundCancelledDraft`. The same helper also serves the
initial `booking.status === 'cancelled'` read path. Without this, a student is
charged + split for an aula that no longer exists.

## Rule 7 — Refunded webhook cannot overwrite a terminal booking
`handleRefundedPayment` guards its booking update with
`WHERE id AND status IN (awaiting_payment, awaiting_teacher_confirmation,
confirmed)` so a late/duplicate refunded webhook can never flip a `completed`
booking back to `refunded`.
