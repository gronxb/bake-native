---
"@bake-native/core": patch
---

Upgrade your copy of the `linking` module: run `bake module upgrade linking`. The app owns its copy, so a new BakeNative version alone does not change it.

`Linking.openURL` refuses `file:` links with `E_ARGUMENT`, and `Linking.canOpenURL` answers `false` for them.
