---
"@bake-native/core": patch
---

On Android, a dark background could leave a thin line along the outside of a light rounded border. For solid, opaque borders of uniform width and color at least one device pixel wide, the background now ends under the middle of the stroke. Gradients keep their original position.
