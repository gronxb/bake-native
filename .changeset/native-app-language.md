---
'@bake-native/core': major
'bake-native': major
---

iOS, Android, macOS and Windows apps open in the user's language. `locale()` is the first of the user's languages that `locales` in `bake.config.ts` has, and `setLocale()` saves the user's own choice for the next launch, as on the web. An app that embeds a BakeNative screen can give the language itself: `BakeNativeRootView.language` on iOS and Android, `DesktopAppConfig.language` on macOS and Windows.

**Breaking:** the writing direction follows the app's language, never the device. An app without a right-to-left language in `locales` stays left to right on an Arabic or Hebrew device. **What to do:** an app that translates by itself lists its languages in `locales`, for example `locales: ['en', 'ar']`, and picks its texts with `locale()`.

**Breaking:** `bake build` stops for a native target when an app with more than one language has no `name` in its `package.json`: the saved choice is stored under it. **What to do:** add a `name`. Apps made with `create-bake-app` have one.

`Intl` without a language follows the system on every target. Pass `locale()` to format in the app's language.

First screens are still baked in the first tag only. In another language the app shows its first screen when JavaScript has rendered it.
