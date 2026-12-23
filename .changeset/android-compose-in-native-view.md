---
"@bake-native/core": patch
---

On Android, a native view that uses Jetpack Compose no longer crashes the app when its page loads before it is in a window, when it is a row of a list, or when it is in a modal or a sheet. The activity must be a `ComponentActivity`; if it is not, the error now says so.
