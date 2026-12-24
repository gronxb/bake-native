---
"@bake-native/core": patch
---

macOS and Windows: a large SVG that turns or changes its size no longer fills the main memory. An SVG keeps pixels there only while a blurred box is above it, and all of them together stay within 64 MiB. Before, up to 129 drawings were kept, whatever their size.
