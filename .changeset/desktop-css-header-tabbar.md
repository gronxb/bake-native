---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
"@bake-native/compiler": patch
"bake-native": patch
---

Move desktop `<Header>` and `<TabBar>` (macOS and Windows) to the shared CSS implementation in `@bake-native/core/ui.css`, deleting GPUI's custom header/tabbar chrome painting, hit-testing, and synthetic a11y code, and replacing GPUI's titlebar header check with an incremental `DocCore::has_visible_banner()` flag.
