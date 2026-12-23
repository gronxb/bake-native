---
"@bake-native/compiler": major
"bake-native": major
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

**Breaking change.** An app that uses `WebView` or `CameraView` for macOS or Windows no longer builds, because the desktop hosts have neither. Put the use behind an `import.meta.env.BAKE_TARGET` branch, or implement the view for that desktop target in your app.

The build also refuses two native views with the same name or type number on every target, and names both files. A view the host did not register is now an error in a checked build and a log entry in release, instead of an empty box. Register each view before the app loads the bundle. Registering the factory is enough. The build warns when `resumable: 'interaction'` meets `onWheel` on a baked screen.
