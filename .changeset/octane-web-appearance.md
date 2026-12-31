---
"@bake-native/compiler": patch
"bake-native": patch
---

Native builds now warn when Octane Picker or Slider uses `appearance="native"`. This option selects a browser control on the web and has no effect on iOS, Android, macOS or Windows.
