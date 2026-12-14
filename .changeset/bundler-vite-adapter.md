---
"@bake-native/bundler-vite": patch
"bake-native": patch
---

Extract the Vite bundler adapter (`@bake-native/bundler-vite`) out of `bake-native` into its own modular workspace package so web, native, worker, and dev server bundling live behind a dedicated bundler dependency ready for future bundler adapters.
