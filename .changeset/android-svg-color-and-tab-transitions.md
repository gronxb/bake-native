---
"bake-native": patch
"@bake-native/core": patch
---

Fix Android inline SVG `currentColor` tinting, restore Android tab transition animation after tab switches, and match `react-native-screens` Android 13+ default screen motion:

- Pass inherited `currentColor` ARGB directly into Android's `nativeRasterizeSvgViewport` JNI entry (`bake_svg::rasterize`), matching iOS so inline `<svg style={{ color: 'light-dark(...)' }}>` elements keep their resolved tint instead of falling back to black.
- Restore `isLaidOut` when re-attaching hidden (`display: none`) Android `BakeView`, `BakeTabFragment`, and `BakePageContainer` views so AndroidX `FragmentManager` continues animating push/pop transitions after switching tabs.
- Match `react-native-screens` Android 13+ default motion (`rns_default_enter/exit_*`: 450ms `fast_out_extra_slow_in` ±10% slide and 83ms linear cross-dissolve) in `PageFade`.
- Strengthen Android/router E2E checks (`assertBrandLogoColored`, `assertAnimatedTransition`, and tab round-trip push/pop coverage) to catch both regressions.
