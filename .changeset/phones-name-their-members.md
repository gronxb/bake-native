---
'bake-native': minor
'@bake-native/compiler': minor
'@bake-native/core': minor
---

iOS and Android apps now tell JavaScript which methods their native modules have, as macOS and Windows apps do. Before, `hasNative('Linking.anything')` was `true` on a phone for every method of a module that the app has.

- `hasNative('Storage.keys')` is now `false` on iOS, and reading such a method from `NativeModuleRegistry` gives `undefined` or throws `E_UNKNOWN_FUNCTION`.
- It covers the built-in modules and the app's own typed modules. A copy such as `native/linking` replaces the whole list of the built-in module. A module that the app registers with only a handler has no list: every name stays `true`. On Android, constants that the app registers for a name replace the module of that name, so only the names of the constants are `true`.
- Each root has its own list, read when its bundle starts.
- `bake release check` now counts `hasNative` on iOS and Android too: a call of a built-in method behind it no longer needs the method in the installed app.
- An app from 0.13.0 has no list. An update for it carries the names of the built-in methods that came after 0.13.0, so `hasNative` is `false` for those. Limit: such an app that registers its own `Linking` by hand, and does not name it in `native-modules.json`, also answers `false` for those, even when its module has them.
- `Linking.openURL`, `Linking.openSettings` and `Share.share` print one console warning when the app has no native part for them. Before, they did nothing without a word. What they return is unchanged, and a call behind `hasNative` stays silent.
