---
'@bake-native/core': minor
'@bake-native/codegen': minor
---

**Breaking change.** On Windows, the module `secure-storage` 2.0.0 keeps values of any length. Before, `setItem` failed with `E_ARGUMENT` for a value above 2,560 bytes, because Credential Manager holds no more; iOS, Android and macOS kept it. Such a value is now in a file in the app's own folder, encrypted for the user. Shorter values stay in Credential Manager, and the module reads the values that it wrote there before.

Two keys that differ only in letter case, such as `Token` and `token`, are now two keys on Windows, as on the other platforms. Before, one replaced the other.

**What you do:** run `bake module upgrade secure-storage`. If your app wrote a key as `Token` and reads it as `token`, use the same letters in both places. A program that `bake` did not build has no app id and no folder that lasts: there, a long value fails with `E_FAILED`.
