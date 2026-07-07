---
name: Stripe Connect for a Brazilian marketplace
description: Why payouts to Brazilian teachers need a Stripe Brasil platform, and how to keep the code portable.
---

# Stripe Connect + Brazil (Cai na Prova marketplace)

A US Stripe platform account **can charge customers in BRL** (BRL is in the US
`supported_payment_currencies`, settles to USD) but **cannot pay out / Transfer to
Brazilian connected accounts** — `BR` is NOT in a US account's
`supported_transfer_countries` (120 countries, Brazil excluded). The earlier
"BR countrySpec exists" check was a false positive; the authoritative signal is
`countrySpecs.retrieve('US').supported_transfer_countries.includes('BR')` → false.

**Decision (user picked):** build BRL-native, domestic marketplace. Real payouts
require a **Stripe Brasil platform account** (Brazilian entity). User will connect one.

**How to apply (keep code portable so swapping platforms "just works"):**
- Do NOT hard-code `country` on `stripe.accounts.create` — let connected accounts
  default to the platform's country. Stripe Brasil platform → BR teachers = domestic
  (no cross-border), charge BRL + Transfer BRL, exact commission math.
- Use a single currency constant (`brl`) for charges and transfers.
- Connected accounts only need `capabilities: { transfers: { requested: true } }` —
  the platform charges the customer (separate charges + transfers escrow), the
  connected account only receives Transfers.
- On the current US sandbox: onboarding, BRL charge, refund (T002–T005) are
  testable; the BRL Transfer payout (T006) needs the Brasil platform.

**Why:** picking the wrong currency/country up front would force rework across the
whole payment + escrow flow.
