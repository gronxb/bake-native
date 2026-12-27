---
"@bake-native/core": minor
---

**Breaking change.** `Linking.openURL` of the `linking` module refuses `file:` links with `E_ARGUMENT`, and `Linking.canOpenURL` answers `false` for them. An app that opens `file:` links gets a rejection after the upgrade.

Upgrade your copy of the module: run `bake module upgrade linking`. The app owns its copy, so a new BakeNative version alone does not change it.
