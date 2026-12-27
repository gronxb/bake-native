---
"@bake-native/core": patch
"@bake-native/compiler": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

A CSS `filter` draws nothing on native targets, also when it comes at run time. The build has refused such a `filter` since it was dropped from the supported CSS, but one inside an object that you pass to your own component as `style` got through, and iOS, Android, macOS and Windows then drew it in software for each frame. Now the build checks that object like the `style` of an element, with every CSS rule. A `filter` that still arrives in a release build is ignored, and it makes no stacking context. `blur(0)` and other values that change no pixel are accepted as before.
