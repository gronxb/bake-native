---
"bake-native": patch
"@bake-native/compiler": patch
---

Stop the build when a package uses a BakeNative tag such as `<text>` without the renderer in its `peerDependencies`. The error names the file, the package and the missing peer on every target. On the web such a tag showed nothing.
