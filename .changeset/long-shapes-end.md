---
'@bake-native/core': patch
---

A very long `<svg>` no longer freezes the app: a rounded `<rect>`, an `<ellipse>` or a closed `<path>` taller than 32,767 device pixels never finished drawing. Shapes longer than 8,191 device pixels are now also drawn in the right place, on iOS, Android, macOS and Windows.
