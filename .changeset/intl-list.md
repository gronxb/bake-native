---
'@bake-native/core': minor
'@bake-native/compiler': minor
'bake-native': minor
---

**Breaking change.** `bake.config.ts` now names the `Intl` APIs that the native binary gets, beside `locales`: `intl: ['PluralRules', 'ListFormat']`. Before, the build took them from the code, so a later over-the-air update could call an API that the shipped app did not have.

- To migrate, add `intl` with the APIs your app and its packages use. A native build that finds one that is not named stops and shows the complete list for that target. Build every native target and name them all. The web build is unchanged.
- The binary holds every named API with the data of all `locales`, also when no code calls it yet.
- An API that the installed app does not have is now `undefined` instead of an error at the first read, so a `typeof` check takes its fallback. The log says it once.
- `bake release check` compares the `Intl` APIs and languages on iOS, macOS and Windows too, not only on Android, and refuses an update with `intl` for an app built with 0.13.0. With `intl`, a new language in `locales` needs a new version of the app too, also when the code only asks with `typeof`. A package always lists what it has.

`bake run ios`, `bake package ios` and `bake package spm` stop when `intl` names an API, because a standalone iOS app and an iOS package cannot hold it yet. An iOS project of your own has the APIs when it links the product `BakeNativeAppModules` that `bake native link --target ios --bakenative <checkout>` writes. An Android project of your own with the published runtime does not have them: they are `undefined`, and `bake build` warns.

Until the FormatJS packages are on npm, a build with `intl` stops. Leave `intl` out until then, and use the replacement that the error names, or a fallback behind a `typeof` check.
