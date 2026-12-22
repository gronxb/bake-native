---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
"bake-native": patch
---

Refuse two native views with the same name or type number at build time on every target, and name both files. A view the host did not register is now an error in a checked build and a log entry in release, instead of an empty box. An app may register a view while the bundle runs, until the view is first shown. `WebView` and `CameraView`, which the desktop hosts do not have, now fail a macOS or Windows build. The build also warns when `resumable: 'interaction'` meets `onWheel` on a baked screen.
