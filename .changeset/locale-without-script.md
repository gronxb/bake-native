---
'@bake-native/core': patch
---

Fix `Intl` on iOS, macOS and Android for a language with its region that the system lists only with its script. `zh-TW` and `zh-HK` were read as `zh`, so `Intl.DateTimeFormat` and `Intl.Collator` used Simplified Chinese: Monday was `周一` instead of `週一`. On Android `Intl.NumberFormat` did too: 12,345,678 in compact form was `1235万` instead of `1235萬` for `zh-TW`. Now each such name has the script that belongs to the region, also `sr-ME` or `uz-AF`, and `resolvedOptions().locale` keeps the region: `zh-CN`, not `zh`. `supportedLocalesOf()` answers as before. On Windows `resolvedOptions().locale` keeps the region too; the texts there are not checked yet.
