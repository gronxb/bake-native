---
"@bake-native/core": patch
---

On Windows, `Linking.openURL` hands the whole link to Windows, so links with `&` open completely. A link that no app can open now rejects the promise.
