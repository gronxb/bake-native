---
"@bake-native/core": patch
"bake-native": patch
---

Stop naming the first-screen snapshot format by its magic letters: decodeBaked() reports `header.magic` as the number `BAKED_MAGIC`, and `bake inspect baked` prints `binary .baked format 2`. The retired name is now rejected in tracked text by `tools/check-legacy-names.ts`.
