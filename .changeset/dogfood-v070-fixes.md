---
"bake-native": minor
"@bake-native/core": minor
---

Fix standalone React `bake dev` bundling, iOS text overflow redraws, CSS color transition inheritance, and prebuilt iOS Simulator live HMR:

- Match standalone `~node_modules/...` and `~refresh-*.js` module IDs in `DEV_ONLY_MODULE` so `bake dev` succeeds on scaffolded React apps.
- Invalidate `BakeOverflowTextView` on iOS `BakeText` fast paths when text changes with an unchanged style `bake_text_meta`.
- Propagate CSS `color` transitions and `@keyframes` color animations on container elements (e.g. `<button class="transition-all">`) to child text runs and child SVGs (`currentColor`), including `.dark` theme toggles and `fill-mode: none` restoration.
- Enable `BakeDevClient` in the prebuilt iOS Simulator `BakeNative.xcframework` slice so standalone iOS Simulator apps support live framed-TCP HMR and native error modals.
