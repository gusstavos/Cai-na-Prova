---
name: api-server esbuild externals for __dirname file readers
description: Why some packages must be externalized in artifacts/api-server/build.mjs instead of bundled
---

# Packages that read files relative to __dirname must be externalized

The api-server is bundled by esbuild into a single `dist/index.mjs`. Any dependency that locates non-JS resources at runtime via `path.resolve(__dirname, "...")` breaks when bundled, because `__dirname` becomes the api-server `dist/` folder, not the package's own folder.

**Symptom seen:** `stripe-replit-sync`'s `runMigrations` resolves its SQL files at `<pkg>/dist/migrations`. When bundled it looked under api-server `dist/migrations`, found nothing, and `connectAndMigrate` *silently skipped* — it logs "Migrations directory ... not found, skipping" and returns with NO error. Result: the `stripe` schema got created (CREATE SCHEMA IF NOT EXISTS) but ZERO tables, and webhook setup then failed with `relation "stripe.accounts" does not exist`.

**Fix:** add the package to the `external` array in `artifacts/api-server/build.mjs` so Node resolves it from node_modules at runtime with the correct `__dirname`. `firebase-admin` and `stripe-replit-sync` are externalized for this reason.

**How to apply:** if a newly added server dep reads sibling data files (SQL, .proto, templates, .node) relative to its own location, externalize it. A clean schema with no tables + a silent migration skip is the tell.
