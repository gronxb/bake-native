---
'@bake-native/react': patch
'@bake-native/octane': patch
---

The `Slider` from `@bake-native/react/ui` and `@bake-native/octane/ui` now exposes its value to assistive technology (`aria-valuemin`, `aria-valuemax`, `aria-valuenow`) and takes focus, so the arrow, Page Up/Down, Home and End keys move it by its step like a range input. A screen reader on the desktop hosts read 0 for every slider before.
