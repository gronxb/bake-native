---
'bake-native': patch
'@bake-native/core': patch
'@bake-native/router-core': patch
'@bake-native/screens': patch
'@bake-native/react-router': patch
'@bake-native/octane-router': patch
---

Keep the native bottom tab bar attached to the first stack page during `hideTabBarOn` push, pop, and interactive swipe-back transitions on iOS and Android instead of snapping it hidden. Fix Android `PageFade` transitions leaving `BakeView` / `BakeScroll` screens blank white, add the Material back button ("Navigate up") to Android native headers on pushed screens, and skip dead web-only `universalIf` branches in Octane CJS HMR dev builds (`Header` `attribute-title`).
