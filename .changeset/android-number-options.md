---
'@bake-native/core': patch
---

Fix `Intl.NumberFormat` on Android below API 37: `signDisplay`, `narrowSymbol`, engineering notation, and compact or scientific currency and percent now show what Chromium shows. `formatToParts` gives the parts of a unit instead of one literal. Before, these options were left out, so `{ style: 'percent', notation: 'compact' }` showed `123` for 123.45 instead of `12K%`. Text and separators still come from the phone's locale data, so they can differ between Android versions and from the web: an amount in `en-DE` is `1.234,50` on Android 9 and `1,234.50` in Chromium. Still wrong until the next fix: on Android 9, 5 petabytes show as `5`; an option the code does not know gives an empty text; scientific and engineering notation of a currency can have the wrong number of digits; and the units `microsecond` and `nanosecond` throw.
