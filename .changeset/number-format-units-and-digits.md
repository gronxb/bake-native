---
'@bake-native/core': patch
---

Fix `Intl.NumberFormat` on Android and Windows. A currency in scientific or engineering notation has the digits that Chromium shows: `$1.235E7` instead of `$1.23E7`. The units `microsecond` and `nanosecond` work; they threw. `resolvedOptions()` has `numberingSystem`, and a numbering system that is not ten digits, such as `roman`, is left out of `locale` too. On Android 9, three units throw a `RangeError` that names them: petabyte, which showed `5` for 5 petabytes, a unit per percent, and the long form of a percent per unit. The short and narrow forms of a percent per unit, such as `percent-per-second`, show `5%` on every version, as in Chromium (ICU 78.3): Android 11 showed `5`, and Android 10 showed `5%/s`. `format()` asks Android for the text alone, no longer for its parts.
