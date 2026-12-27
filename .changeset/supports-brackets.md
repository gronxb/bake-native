---
"@bake-native/core": patch
"@bake-native/compiler": patch
"bake-native": patch
---

`bake dev` builds the shadcn starter for iOS, Android, macOS and Windows again. Tailwind puts brackets around the condition in development, `@supports (not (-bake-native: true))`, and the native build read the web-only rules behind it as native ones.
