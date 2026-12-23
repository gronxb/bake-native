---
'@bake-native/core': minor
'@bake-native/octane': minor
'@bake-native/react': minor
---

`disabled:` classes now work on a `Pressable` on iOS, Android, macOS and Windows, as they do on the web. `:disabled` and `:enabled` match it there, also for `group-disabled:` and `peer-disabled:`.

`:checked` no longer matches a `Switch` that is off on those targets.

**Visible change:** an app that already has such classes looks different on native targets now. A disabled button gets its `disabled:` styles, and a `Switch` that is off loses its `checked:` styles.
