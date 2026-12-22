---
"@bake-native/octane": patch
"@bake-native/core": patch
"@bake-native/react": patch
---

In Octane apps, scoped `<style>` rules now apply to imported PascalCase primitives (`View`, `Text`, `Pressable`, etc.) just like lowercase tags — rules that were previously ignored may now take effect. Web `<Header>` also adapts its default surface and border to dark mode.
