---
"@bake-native/core": minor
---

**Breaking change.** On iOS and Android, CSS `@media` and `matchMedia()` now answer `hover: none` and `pointer: coarse`, as Chromium does on a phone. They answered `hover` and `fine` before, so styles for touch, such as Tailwind's `pointer-coarse:`, were missing. macOS and Windows still answer `hover` and `fine`.

Content that only `@media (hover: hover)` shows, without a `:hover`, disappears on phones, also in a new build of the app whose bundle did not change. To keep it, show it without the media query, or add the same style in `@media (hover: none)`.

The answer comes from the installed app, not from the JavaScript bundle: an older app with a new bundle stays as it was. A mouse at a tablet, a stylus and Mac Catalyst get the answers for touch too. Bake Studio answers for a mouse, also at the size of a phone.
