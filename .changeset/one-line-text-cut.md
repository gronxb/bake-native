---
"@bake-native/core": patch
---

One line of text that ends in "…" is cut inside a word that is too wide for it at the same character as in Chromium. On iOS an address was cut after a slash before ("github.com/sponsors/…"). A `Text` with a fixed width and a fixed height is still cut as before.
