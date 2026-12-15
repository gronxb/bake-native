---
"bake-native": patch
---

Fix `@bake-native/testing` cloud RPC bridge (`buildCliArgs`) to pass `longpress` `durationMs` positionally instead of emitting an invalid `--duration-ms` CLI flag, and fix the Android `About` tab locator in `tests/e2e/catalog/context-menu.e2e.ts`.
