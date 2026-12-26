---
"@bake-native/core": minor
---

On iOS a `<TabBar>` tab with `disabled` is dimmed and ignores presses, as on the other targets. With `labeled={false}` VoiceOver still gets each tab's name. A `<TabBar>` deep inside the page sits at the bottom of the root too, and a hidden `<TabBar>` no longer keeps a second one from showing.
