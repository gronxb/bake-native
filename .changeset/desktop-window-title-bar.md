---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"bake-native": minor
"create-bake-app": minor
"@bake-native/toolchain-darwin-arm64": minor
"@bake-native/toolchain-darwin-x64": minor
"@bake-native/toolchain-win32-x64": minor
---

On macOS and Windows, set `app.desktop.window.titleBar` to `'overlay'` in `bake.config.ts` and place `<Window.TitleBar>` at the top of your React or Octane app. Use its `Leading`, `Center` and `Trailing` sections for navigation, a title and actions. The window keeps its native controls and you can drag it by the empty space. Rebuild your desktop app to use the new host.
