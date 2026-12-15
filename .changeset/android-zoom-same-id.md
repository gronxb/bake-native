---
'bake-native': patch
---

Android `zoom` now morphs when both screens use the same `id` (`sourceId` without `destinationId`), and the source element shows again once the zoom ends, so it no longer disappears from a screen you return to without a reverse morph.
