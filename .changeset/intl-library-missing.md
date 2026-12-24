---
'bake-native': minor
---

**Breaking change.** `bake package android` and `bake run android` stop with an error when the app uses an `Intl` API that needs the app's Intl library (`Intl.PluralRules`, `ListFormat`, `Segmenter` and the others that `locales` adds) and the package does not contain it. Before, the build passed and the first use threw on the phone.

This also stops an app that caught that error, as in `try { new Intl.PluralRules() } catch { … }`, and ran on its own fallback. To keep the fallback, ask first: `if (typeof Intl.PluralRules !== 'undefined')`. The build then leaves the API out and does not stop. Otherwise write what the error names in place of the API.
