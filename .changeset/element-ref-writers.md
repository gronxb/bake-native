---
"@bake-native/compiler": patch
"@bake-native/core": patch
---

Reserve `setTransform` and `setOpacity` for `ViewRef`. Native checks now flag both methods on ordinary element refs and event targets.
