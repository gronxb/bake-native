---
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-win32-x64': patch
---

VoiceOver and UI automation now reach the navigation chrome in the desktop host (macOS and Windows). The `<TabBar>` tabs show up as tabs (`AXRadioButton`/`AXTabButton` on macOS, `TabItem` on Windows) with their name, selected and disabled state. Pressing one selects that tab, the same as a click. The `<Header>` title, subtitle and bar buttons are exposed too, and the header is a banner landmark as on the web. Before, the tab bar was an empty `AXTabGroup` with no children and the header title was missing, so tabs could only be clicked by screen position.
