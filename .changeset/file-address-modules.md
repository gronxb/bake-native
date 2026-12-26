---
'@bake-native/core': minor
'@bake-native/codegen': minor
---

**Breaking change.** `file-system`, `audio`, `activity-result` and the image picker of macOS and Windows write and read `file:` addresses in one way on every target. A returned `uri` has its name encoded, so `a#b 50%.txt` gives `a%23b%2050%25.txt`, and each target used to do this in its own way. When you build an address from a name, encode the name: `documentDirectory + encodeURIComponent(name)`. A raw `#` or `?` in an address is refused with `E_ARGUMENT`. An address that your app saved earlier on Windows with a raw `%` now means the decoded name. A plain path is still taken as it is.

A native module of your own can use the same rule: `BakeFileAddress.path(of:)`, `address(of:)` and `isAddress(_:)` in Swift on iOS and macOS, `BakeFileAddress.path`, `address` and `isAddress` in Kotlin, and `bake_runtime::file_address` in Rust on Windows. They need `bake: ">=0.14.0"`.
