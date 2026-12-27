---
'bake-native': minor
'@bake-native/compiler': minor
'@bake-native/core': minor
---

iOS and Android apps now tell JavaScript which methods their native modules have, as macOS and Windows apps do. Before, `hasNative('Linking.anything')` was `true` on a phone for every method of a module that the app has.

- `hasNative('Storage.keys')` is now `false` on iOS, and reading such a method from `NativeModuleRegistry` gives `undefined` or throws `E_UNKNOWN_FUNCTION`.
- It covers the built-in modules and the app's own modules that are registered as an object: with a contract from `.native.ts`, or written with `ModuleDefinition`. A copy such as `native/linking` replaces the whole list of the built-in module. A module that the app registers with only a handler, such as `registerModule("Greeter") { … }`, has no list: every name stays `true`. A module that is only constants names those. The values of constants are read when they are registered. A later change of the map is not seen.
- Each root has its own list. A module that you register again while its page runs changes its methods and constants for that page at once. On Android, a handler can also be registered from another thread. A name that is new after the page has started is known only in a new root view, as before.
- `bake release check` counts `hasNative` on iOS and Android as on macOS and Windows: a call of a built-in method behind it does not need the method in the installed app.
- An app from 0.13.0 has no list. An update built with this release carries the names of the built-in methods that came after 0.13.0, so `hasNative` is `false` for those. Every other name stays `true`, also a misspelled one and a method that the platform never had, such as `Storage.keys` on iOS. Limit: when such an app registers its own handler as `Linking`, the methods that came after 0.13.0 answer `false` even when the handler has them. Ship a new app version before an update calls them.
- `Linking.openURL`, `Linking.openSettings` and `Share.share` print one console warning when the app has no native part for them. Before, they did nothing without a word. What they return is unchanged, and a call behind `hasNative` stays silent.
