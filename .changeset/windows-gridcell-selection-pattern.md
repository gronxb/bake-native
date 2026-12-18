---
"@bake-native/core": patch
---

Expose Windows UI Automation `SelectionItem` pattern on `gridcell` and `Selection` pattern on `grid` so `aria-selected` gridcells report `SelectionItemPattern.IsSelected` accurately on Windows.
