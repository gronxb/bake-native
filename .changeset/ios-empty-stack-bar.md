---
"@bake-native/core": patch
---

On iOS a page of a `ScreenStack` without a `<Header>` has no empty navigation bar any more, and a page that opens over one with a `<Header>` no longer keeps its bar.
