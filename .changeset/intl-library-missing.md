---
'bake-native': minor
---

**Breaking change.** `bake package android` and `bake run android` stop with an error when `intl` names an `Intl` API (`PluralRules`, `ListFormat`, `Segmenter` or another) and the package does not contain the app's Intl library. Before, the build passed, and the first use threw on the phone.

As long as the FormatJS packages are not on npm, a build with `intl` stops earlier, with the message that the package is not on npm.

To keep a fallback of your own, leave the API out of `intl` and ask first: `if (typeof Intl.PluralRules !== 'undefined')`. The build then goes on without the API. It does not go on for `try { new Intl.PluralRules() } catch { … }`.
