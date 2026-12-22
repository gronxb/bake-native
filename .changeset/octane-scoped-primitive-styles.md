---
"@bake-native/octane": patch
"@bake-native/core": patch
"@bake-native/react": patch
---

In Octane apps, scoped `<style>` rules now apply to imported PascalCase primitives (`View`, `Text`, `Pressable`, etc.) just like lowercase tags — rules that were previously ignored may now take effect. Web `<Header>` also adapts its default surface and border to dark mode and now sets its own default title color (dark text in light mode, light text in dark mode) instead of inheriting it, so an app that sets `backgroundColor` should set `titleColor` as well (matching native behavior).
