---
'@bake-native/core': patch
---

Upgrade your copy of the Markdown module: run `bake module upgrade enriched-markdown`.

- **iOS and Android:** the height of `EnrichedMarkdown` now has the space below its last block in it, as on the web: the block's own `marginBottom` in `markdownStyle`, else the web's default. For text without this space, set `markdownStyle.paragraph.marginBottom` to `0`.
