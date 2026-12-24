---
'bake-native': minor
'@bake-native/compiler': minor
---

`bake package android` now adds the feature's own Intl library when its code uses `Intl.PluralRules`, `ListFormat`, `Segmenter` or another of the `Intl` APIs that `locales` adds. The AAR carries `lib<prefix>_intl.so` for `arm64-v8a` and `armeabi-v7a`, and the host app builds nothing. Before, such a build stopped.

- The build needs the Android NDK 28.2.13676358, and only for such code. Without it, the build stops and names the place in the source.
- An update for such a feature has to come from `bake package android` too. `bake release check` refuses an update that does not fit the library in the shipped package.
- `bake build --target android` with such code stops when `package.json` declares the package (`bakenative.package`), and warns in any other project: its bundle does not name the library, so the first use would throw in the feature.
- `bake package check` refuses an Intl library that needs `libc++_shared.so`.

As long as the FormatJS packages are not on npm, a build with such code stops earlier, as before. A feature that uses none of these APIs gets the same AAR as before.
