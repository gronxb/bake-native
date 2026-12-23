# Plan for #667 (code only after #654 and haptics are merged)

1. **Red run:** `test/667-number-options` on API 28 and one level from 30 to 36. Every difference is sorted into "our bug" or "older language data".
2. **API 30 to 36:** build Android's `NumberFormatter` from our option tokens (`with()`, `unit`, `perUnit`, `unitWidth`, `notation`, `precision`, `roundingMode`, `integerWidth`, `grouping`, `sign`, `scale`). The token reader is a pure Kotlin file with unit tests. An unknown token is an error, never skipped. API 37 keeps `forSkeleton`.
3. **API 28 and 29:** `DecimalFormat` for signs, percent, currency, accounting and exponents; compact currency and compact percent put the compact number into the currency or percent pattern. Parts of a unit come from splitting the text at the number. `percent` and `petabyte` are not offered as units there.
4. **Errors:** Hermes asks the provider once when the formatter is created. If it refuses, the constructor throws a `RangeError` naming the option. This changes `tools/build-hermes/intl/PlatformIntlBake.cpp`, which Windows uses too, so new Hermes builds are needed for Android and Windows. That file is at its line limit (2,521), so the new code goes into its own file.
5. **Green run** with the same list. Remaining language-data differences are listed one by one in the test.

Open: `narrowSymbol` on API 28 and 29. Android offers the narrow symbol only from API 30.
