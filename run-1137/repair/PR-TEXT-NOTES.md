# For the PR text of #1137 (Audit: who pays, when, about how much, and that `zh-HK` still does)

- Who: an app that names a language with its region and without its script, where the system lists several scripts for it: `zh-HK`, `zh-MO`, `sr-RS`, `uz-UZ`. 11 names on Android 9, 25 on Android 15, 24 on Windows. `zh-TW`, `zh-CN`, `ko-KR` and `en-US` do not pay. iOS and macOS never ask.
- When: once per process, at the first formatter with such a name, on the JS thread. A baked first screen does not pay: it is drawn before JS, and `Intl` in the first render fails the build.
- About how much: FILL IN from `device-cost.sh` (API 28). Until then only one process on API 37 without a control: 4.7 ms for the whole first `zh-TW` formatter and number at `adc2e2573`, not for the question alone. Not to be quoted as a measurement.
- Names before and after the repair equal: Android 28, 29, 30, 33, 34, 35 (743 to 891 names), Windows (909), macOS (the list, 1,122).
