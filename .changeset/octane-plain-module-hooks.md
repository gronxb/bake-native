---
"bake-native": patch
---

Run Octane hooks in plain `.ts` and `.js` modules on native targets. The build no longer stops with `"hookSlots" is not exported`, and `bake dev` reloads such a module without losing state.
