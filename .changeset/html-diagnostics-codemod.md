---
"@bake-native/compiler": minor
"@bake-native/core": patch
"@bake-native/octane": minor
"bake-native": minor
---

**Breaking change.** Native builds refuse HTML tags such as `<div>`, `<span>`, `<button>`, `<img>`, `<table>` and `<video>`, which 0.12.0 accepted. Web builds refuse them in shared code too; `*.web.*` files keep them. Use the primitives: `<div>` becomes `<View>` or `<view>`, text goes in `<Text>` or `<text>`, and `<button onClick>` becomes `<Pressable onPress>`. The error names the replacement for each tag.

Show suggested BakeNative primitives and examples for unsupported HTML tags in shared web and native code. Run `bake migrate-primitives --root <path>` to preview conversions and find cases that need manual changes. Add `--write` to apply the conversions.
