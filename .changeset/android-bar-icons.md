---
"@bake-native/core": patch
---

On Android, the icons of the status bar and the navigation bar no longer turn white when a `Modal` or a sheet opens over a page with dark icons, and the starter app sets them to fit the page on Android 9 and 10 too.

If an app has dark icons and turns both bars white only through `WindowInsetsController`, Android 11 to 14 do not report that, so a `Modal` or a sheet still gets dark icons there. `WindowInsetsControllerCompat` has no such limit.
