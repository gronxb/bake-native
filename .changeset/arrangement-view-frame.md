---
'@bake-native/core': patch
---

Upgrade your copy of the ArrangementView module: run `bake module upgrade arrangement-view`.

- **Web, macOS and Windows:** the panes of `ArrangementView` are in one more box, as they already are on iOS and Android. They keep their places and sizes.
- **iOS and Android:** padding on `ArrangementView` no longer moves or shrinks the panes. They fill it, as on the web, macOS and Windows. To keep the space, put the padding inside `Primary` and `Secondary`.
