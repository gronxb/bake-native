---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"@bake-native/compiler": minor
"bake-native": minor
---

iOS: a SwiftUI `Menu` can open from a view of your app. Put the view in `<Menu.Label>` (or `MenuLabel`), as in `ContextMenu.Trigger`: `<Menu label="More"><Menu.Label><BakeView>…</BakeView></Menu.Label>…</Menu>`. The `label` of the `Menu` is then what VoiceOver reads, so a missing or empty one is a build error. Nothing inside the label takes a touch of its own. A `systemImage` on such a `Menu` would not be seen, so it is a build error too.
