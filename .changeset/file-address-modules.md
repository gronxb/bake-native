---
'@bake-native/core': minor
'@bake-native/codegen': minor
---

**Breaking change.** `file-system`, `audio`, `activity-result` and the image picker of macOS and Windows write and read `file:` addresses in one way on every target. A returned `uri` has its name encoded, so `a#b 50%.txt` gives `a%23b%2050%25.txt`, and each target used to do this in its own way. When you build an address from a name, encode the name: `documentDirectory + encodeURIComponent(name)`. A raw `#` or `?` in an address is refused with `E_ARGUMENT`. An address that your app saved earlier on Windows with a raw `%` now means the decoded name. A plain path is still taken as it is. A file that has no address, such as one on a network drive of Windows, is returned as its plain path. On Windows, an address is also refused when Windows reads a name in it as another file: with a space or a dot at its end, a `:` in it, or the name of a device such as `NUL`.

On the web, `copy` and `move` of `file-system` no longer delete a folder when you copy something in it to the folder itself, as `a/b` to `a`. They refuse it with `E_ARGUMENT`, as the other targets do. Versions up to 0.13.0 have this error.

A native module of your own can use the same rule: `BakeFileAddress.path(of:)`, `address(of:)`, `isAddress(_:)`, `addressOrPath(of:)` and `url(of:)` in Swift on iOS and macOS, `BakeFileAddress.path`, `address`, `isAddress` and `addressOrPath` in Kotlin, and `bake_runtime::file_address` in Rust on Windows. They need `bake: ">=0.14.0"`.
