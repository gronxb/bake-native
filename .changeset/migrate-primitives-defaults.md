---
"bake-native": minor
"@bake-native/compiler": patch
---

Preserve source tag default styles in `bake migrate-primitives` when converting HTML tags and React Native `View` to BakeNative primitives, resolving inline styles, Tailwind utilities, `<style>` blocks, and CSS resets (including Tailwind Preflight) first and leaving uncertain dynamic expressions untouched with a report.
