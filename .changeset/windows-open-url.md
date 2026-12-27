---
"@bake-native/core": patch
---

On Windows, `Linking.openURL` hands the whole link to Windows, so links with `&` open completely.
