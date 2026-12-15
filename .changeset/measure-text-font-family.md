---
'@bake-native/core': patch
'@bake-native/toolchain-win32-x64': patch
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-darwin-x64': patch
'@bake-native/toolchain-linux-x64': patch
---

`measureText` and `createMeasureContext().measureText` on native targets measure in the font's own family list and style (`15px "Helvetica Neue", Arial, sans-serif`, `italic 16px Inter`), as the page lays that text out. Before, every native measure used the host's default font, so text laid out from the measured widths (Pretext, shrink-wrapped chat bubbles) wrapped one word early where the default font was narrower than the page's. Native hosts get it through the new `bake_doc_measure_font_text`.
