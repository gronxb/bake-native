---
'@bake-native/core': patch
'@bake-native/react': patch
'@bake-native/octane': patch
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-win32-x64': patch
---

`ActivityIndicator` draws in its `color` on every target. iOS also follows `size`: a 36-point box shows the large system spinner. The web, macOS and Windows draw a turning ring where they drew nothing.
