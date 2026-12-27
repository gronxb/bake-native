---
'bake-native': minor
'@bake-native/compiler': minor
---

`bake package android` now adds the feature's own Intl library when `intl` in `bake.config.ts` names `PluralRules`, `ListFormat`, `Segmenter` or another `Intl` API. The AAR carries `lib<prefix>_intl.so` for `arm64-v8a` and `armeabi-v7a`, and the host app builds nothing. Before, such a build stopped.

- The build needs the Android NDK 28.2.13676358, and only with `intl`. Without it, the build stops and names the APIs.
- An update for such a feature has to come from `bake package android` too. `bake release check` refuses an update that does not fit the library in the shipped package.
- `bake build --target android` with `intl` stops when `package.json` declares the package (`bakenative.package`), and warns in any other project: its bundle does not name the library, so the APIs would be missing in the feature.
- `bake package check` refuses an Intl library that needs `libc++_shared.so`.

As long as the FormatJS packages are not on npm, a build with `intl` stops earlier. A feature that names none of these APIs gets no Intl library and needs no NDK.
