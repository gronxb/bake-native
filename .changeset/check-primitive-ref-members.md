---
"@bake-native/core": patch
"@bake-native/compiler": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

Report unsupported members on primitive refs and event targets during native builds. View refs expose transform, opacity and window measurement methods. Event targets retain the native element APIs.
