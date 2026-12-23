---
"@bake-native/debugger-frontend": patch
"bake-native": patch
"@bake-native/react": patch
"create-bake-app": patch
---

`@bake-native/debugger-frontend` no longer contains Lighthouse and React DevTools, which no BakeNative page uses, and its notices list the third-party code that is in it. The notices of `@bake-native/react`, `create-bake-app`, the Android runtime and the desktop hosts name the copied sources and icons that were missing. For code under MPL-2.0, the notices say where its source is.
