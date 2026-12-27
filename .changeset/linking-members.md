---
"@bake-native/core": minor
"bake-native": minor
---

The built-in `Linking` has every member of the `linking` module on each native target. New on iOS: `getInitialURLSync` and `openNotificationSettings`. New on macOS and Windows: `openSettings` and `openNotificationSettings`. An app that calls them needs no `native/linking` of its own.

On iOS and Android, the built-in `Linking` refuses `file:` links. On iOS it now also refuses `javascript:`, `data:`, `blob:` and `about:` links, as on Android.

On macOS and Windows, an app's own `native/linking` still replaces the built-in one.

When `openURL` of the built-in `Linking` fails, the error has a code: `E_ARGUMENT` for a link that is not a URL or is refused, `E_UNAVAILABLE` when no app opens it.

On macOS and Windows, the built-in `Linking` also opens a link with capital letters in its scheme, such as `HTTPS://example.com`.
