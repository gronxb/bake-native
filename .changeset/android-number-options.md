---
'@bake-native/core': patch
---

Fix `Intl.NumberFormat` on Android below API 37: `signDisplay`, `narrowSymbol`, engineering notation, and compact or scientific currency and percent now show what Chromium shows. `formatToParts` gives the parts of a unit instead of one literal. Before, these options were left out, so `{ style: 'percent', notation: 'compact' }` showed `123` for 123.45 instead of `12K%`.
