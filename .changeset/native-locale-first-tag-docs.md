---
'@bake-native/core': patch
'bake-native': patch
---

Correct the documentation of `locales`, `locale()` and `setLocale()`: on iOS, Android, macOS and Windows, `locale()` is always the first tag of `locales`, the first screen is baked in that tag, and `setLocale()` saves nothing. Only the web follows the user's languages and a saved choice.
