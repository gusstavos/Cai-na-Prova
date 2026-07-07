---
name: Expo Metro crashes on stale pnpm temp dirs at workspace root
description: Why the cai-na-prova Expo bundler can crash with ENOENT watch after installing root deps
---

# Stale pnpm _tmp dirs under root node_modules crash Metro's watcher

Installing a non-Expo dependency at the workspace root (e.g. `stripe` for the api-server) can leave behind partially-extracted temp dirs like `node_modules/.pnpm/<pkg>@x/node_modules/<pkg>_tmp_<n>/` — especially if an install was interrupted.

Metro (the Expo bundler for `artifacts/cai-na-prova`) watches the whole monorepo's node_modules. When it tries to watch a temp dir that has since been removed, it crashes the workflow with `Error: ENOENT: no such file or directory, watch '.../<pkg>_tmp_<n>/...'` and exits.

**Fix:** delete the stale temp dirs (`rm -rf node_modules/.pnpm/<pkg>@*/node_modules/<pkg>_tmp_*`) and restart the Expo workflow. The dirs are install garbage; removing them is safe.

**How to apply:** if the Expo workflow fails with ENOENT on a `*_tmp_*` path right after a root-level install, this is it.
