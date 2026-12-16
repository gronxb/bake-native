---
"@bake-native/core": minor
"bake-native": minor
---

Add `decodeBaked` (fail-closed binary `.baked` decoder matching Rust `BakedError`) to `@bake-native/core/host` and `bake inspect baked <path>` to inspect offline `.baked` snapshots and built bundle directories (header, section breakdown, view tree, styles, embedded CSS, `bn:param` placeholders, `app.hbc` / `manifest.json` pairing, diagnostics, and `--json`).
