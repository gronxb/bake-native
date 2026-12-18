---
"@bake-native/core": patch
---

Fix `backdrop-filter` visibility during transitions and eliminate blur edge bleed across Android, iOS, and desktop GPUI:

- Keep elements appearing via CSS `transition` visible on screens with `backdrop-filter` by refreshing backdrop blur layers, snapshots, and caches on motion ticks and opacity, transform, clip, or image-ready updates.
- Clamp `backdrop-filter: blur()` capture bounds strictly to the element's border box intersected with the viewport and apply mirror-edge padding so surrounding root background pixels do not bleed white halos into blurred edges.
