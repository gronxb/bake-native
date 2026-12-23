---
'bake-native': minor
---

`bake package android` and `bake run android` stop with an error when the app uses an `Intl` API that needs the app's Intl library and the package does not contain it. Before, the build passed and the first use threw on the phone.
