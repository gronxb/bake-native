---
'bake-native': patch
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-win32-x64': patch
---

`Switch` no longer draws a grey frame around the native switch. It took the user-agent styles of a text field (padding, a 2px inset border, a field background); it now takes a checkbox's, as `<input type="checkbox" role="switch">` does on the web.
