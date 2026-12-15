---
'@bake-native/core': patch
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-darwin-x64': patch
'@bake-native/toolchain-linux-x64': patch
'@bake-native/toolchain-win32-x64': patch
---

Fix the `bake dev` error modal on iOS, Android, macOS and Windows in apps whose CSS resets every element, such as Tailwind's Preflight in shadcn/ui apps and `create-bake-app`'s shadcn templates. The app's CSS removed the modal's padding and changed its line height, so its layout collapsed. The modal now renders in its own style scope, the native counterpart of the shadow root it uses on the web: only its own stylesheet applies and it inherits nothing from the app, so it looks the same whatever CSS the app ships.
