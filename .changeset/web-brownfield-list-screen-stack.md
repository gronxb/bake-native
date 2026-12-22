---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

On the web, `<List>` without a fixed height now discovers and listens to its real scrolling ancestor element (falling back to `window` for full-page apps), and `<ScreenStack>` fills its host container instead of overflowing to `100vh`, using browser height only when the app owns the whole page.
