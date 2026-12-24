---
'bake-native': minor
---

**Breaking change.** `bake package android` and `bake run android` stop with an error when the app uses an `Intl` API that needs the app's Intl library (`Intl.PluralRules`, `ListFormat`, `Segmenter` and the others that `locales` adds) and the package does not contain it.

This matters for an app that has the FormatJS packages (`@bake-native/formatjs-android`). Its build passed before, and the first use threw on the phone. As long as those packages are not on npm, every other app with such a use stops earlier, as before, with the message that the package is not on npm.

With the packages, the build also stops for an app that caught that error, as in `try { new Intl.PluralRules() } catch { … }`, and ran on its own fallback. To keep the fallback, ask first: `if (typeof Intl.PluralRules !== 'undefined')`. The build then leaves the API out and does not stop. Otherwise write what the error names in place of the API.
