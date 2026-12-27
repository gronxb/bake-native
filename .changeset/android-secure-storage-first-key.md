---
"@bake-native/core": patch
---

Upgrade your copy of the `secure-storage` module: run `bake module upgrade secure-storage`. The app owns its copy, so a new BakeNative version alone does not change it. The command merges your own edits; you can also take over the change in `SecureStorage.kt` and `SecureStorage.swift` by hand.

On Android, two first `setItem` calls at the same time could each create the key of the store. The second key replaced the first, so one of the two values could never be read again, although both calls succeeded. Now they share one key. A value that was lost this way stays lost, and `getItem` returns `null` for it: the app has to store it again.

On iOS and macOS, a `deleteItem` during a `setItem` of the same name could make the write fail with `E_FAILED`. Now one waits for the other.
