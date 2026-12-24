---
'@bake-native/core': minor
'@bake-native/compiler': minor
'@bake-native/react': minor
'@bake-native/octane': minor
'bake-native': minor
---

**Breaking change.** Universal UI inside a `<Host>` has a new look on macOS: it draws the same buttons, switches, pickers and text fields as on Windows and the web, and a `<Checkbox>` is a box with a check mark, no longer a switch. Before, `style` on a component inside a `<Host>` took only the keys that SwiftUI draws; on macOS it now takes any supported CSS. `KeyboardController` also reaches the fields inside a `<Host>` on macOS.
