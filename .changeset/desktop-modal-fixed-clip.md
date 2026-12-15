---
'@bake-native/core': patch
'@bake-native/toolchain-win32-x64': patch
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-darwin-x64': patch
'@bake-native/toolchain-linux-x64': patch
---

Fix the `bake dev` error modal on Windows (#69):

- The desktop host no longer cuts off the bottom of a `position: fixed` modal dialog. A modal covers the whole window, title bar included, but a fixed box was clipped to the page area below the title bar, so the modal's last 34px never painted. In the error modal that hid the Copy for AI, Reload and Dismiss buttons.
- The error modal no longer claims "App state kept" after a render error no error boundary caught. React unmounts the app in that case, so Dismiss shows an empty window. The modal now says "App unmounted" until an update renders the app again.
