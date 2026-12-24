---
'@bake-native/core': patch
---

On Android, an app's own native view (`com.bakenative.NativeView`) is laid out again when it asks for it. Content that grew after the page was shown, such as a label that goes from one line to two, no longer stays cut off. The children of a `ViewGroup` registered with a factory now get a size too.
