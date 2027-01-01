---
"@bake-native/core": minor
---

On iOS and Android, CSS `@media` and `matchMedia()` now answer `hover: none` and `pointer: coarse`, as Chromium does on a phone. They answered `hover` and `fine` before, so styles for touch, such as Tailwind's `pointer-coarse:`, were missing. macOS and Windows still answer `hover` and `fine`. The answer comes from the installed app, not from the JavaScript bundle: a new build of the app can show touch styles with a bundle that did not change, and an older app with a new bundle stays as it was. A mouse at a tablet, a stylus and Mac Catalyst get the answers for touch too.
