---
"bake-native": minor
"@bake-native/bundler-vite": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

Publish shared React JSX under the `bake-react` export condition with a `bakeNative.intrinsics` range. BakeNative checks the range and supplies the app's primitives on web and native. Libraries with a renderer peer can also use lowercase tags.
