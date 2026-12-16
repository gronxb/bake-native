---
'@bake-native/core': patch
'@bake-native/react': patch
'@bake-native/toolchain-win32-x64': patch
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-darwin-x64': patch
'@bake-native/toolchain-linux-x64': patch
---

A popover shown with `showPopover({ source })` or `togglePopover({ source })` now treats its source as part of it, as the web does: a press on the trigger of an open menu reaches the trigger, whose handler closes the menu, instead of the light dismiss closing it first. On the desktop hosts, a press on another menubar trigger now opens that menu; before, the new menu was light-dismissed by the same press. A `popovertarget` button now shows, hides or toggles its popover on every native target (`popovertargetaction` is respected), with the button as the source. Native hosts get the source through the new `bake_node_show_popover_from(node, light_dismiss, source)`.
