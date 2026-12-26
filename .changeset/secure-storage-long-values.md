---
'@bake-native/core': minor
'@bake-native/codegen': minor
---

**Breaking change.** On Windows, two keys of the module `secure-storage` 2.0.0 that differ only in letter case, such as `Token` and `token`, are now two keys, as on the other platforms. Before, one replaced the other. A value that was saved as `Token` stays, and only `getItem('Token')` finds it.

Values may now have any length on Windows. Before, `setItem` failed with `E_ARGUMENT` above 2,560 bytes, because Credential Manager holds no more. A longer value is now in a file in the app's own folder, encrypted for the user. Shorter values stay in Credential Manager.

The errors of the module no longer name the key on Windows, because texts of errors reach logs.

**What you do:** run `bake module upgrade secure-storage`. If your app writes a key as `Token` and reads it as `token`, read it as `Token`, the letters that it was written with. A program that `bake` did not build has no app id and no folder that lasts: there, a long value fails with `E_FAILED`.
