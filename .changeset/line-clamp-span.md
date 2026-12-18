---
"@bake-native/compiler": patch
"@bake-native/core": patch
---

Propagate `-webkit-line-clamp` and `text-overflow: ellipsis` from clamping block containers through `<span>` and nested inline elements, clamp multi-run inline formatting contexts with trailing ellipsis truncation, and forward React inline `display: '-webkit-box'`, `WebkitLineClamp`, and `WebkitBoxOrient` styles on native targets.
