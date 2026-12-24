---
'@bake-native/core': patch
---

Upgrade your copy of the Markdown module: run `bake module upgrade enriched-markdown`.

- **macOS and Windows:** a right click on a link now calls `onLinkLongPress`. It never did before.
- **Every native target:** older copies use `onContextMenu`, which a native build no longer accepts.
