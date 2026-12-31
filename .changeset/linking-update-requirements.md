---
'bake-native': patch
---

Keep calls to built-in methods such as `Linking.openURL` in update requirements even when the build host declares them. `bake release check` now rejects those updates if the installed app lacks the method.
