---
"@bake-native/core": patch
---

On iOS the swipe back works on a screen of a `ScreenStack` or router whose navigation bar is hidden, with `<Header hidden>` or in a host app that hides its bar. UIKit refuses its own gesture there. A gesture delegate that the host app set itself stays in place.
