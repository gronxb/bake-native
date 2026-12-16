---
'@bake-native/codegen': patch
---

A registry view can implement its renderer-element fallback in JSX: `*.portable.tsx` counts as an implementation on every target, like `*.portable.ts`, and a desktop app registers no Rust view for it. The `enriched-markdown` view (1.0.4) uses it to render Markdown on macOS and Windows.
