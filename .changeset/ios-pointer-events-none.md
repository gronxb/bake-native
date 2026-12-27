---
'@bake-native/core': patch
---

iOS: `pointer-events: none` now works on every view. `Image`, `Svg`, `TextInput`, `List`, charts, headers, tab bars, `WebView`, the camera, SwiftUI views and your own native views used to take the touch, so what lay under them heard nothing. So did a `Switch` or `Slider` with a pointer listener. A field with `pointer-events: none` can still get the focus from your code, and VoiceOver still finds every view.
