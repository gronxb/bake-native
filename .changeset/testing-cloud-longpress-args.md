---
"bake-native": patch
---

Fix `@bake-native/testing` cloud RPC bridge (`buildCliArgs`) to pass `longpress` `durationMs` positionally instead of emitting an invalid `--duration-ms` CLI flag.
