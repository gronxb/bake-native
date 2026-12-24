---
'@bake-native/core': patch
---

Fix `Intl.NumberFormat` on Android and Windows. A currency in scientific or engineering notation has the digits that Chromium shows: `$1.235E7` instead of `$1.23E7`. The units `microsecond` and `nanosecond` work; they threw. `resolvedOptions()` has `numberingSystem`, and a numbering system that is not ten digits, such as `roman`, is left out of `locale` too. On Android 9, a unit that the phone does not have throws a `RangeError` that names it: 5 petabytes showed as `5`. `percent-per-second` shows `5%` on Android 11, as in Chromium; it showed `5`. `format()` asks Android for the text alone, no longer for its parts.
