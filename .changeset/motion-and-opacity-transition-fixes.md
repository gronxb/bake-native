---
"@bake-native/core": patch
---

Fix native CSS transition and motion interpolation edge cases:

- Trigger the native host motion loop on inline-only CSS `transform` and `opacity` transitions even when Frame 0 emits no immediate host mutations, ensuring transitions advance to their target values and fire `transitionend`.
- Prevent semi-transparent elements from flashing opaque (`1.0`) during CSS `opacity` transitions across `bake-core`, Android, and iOS by guarding transition startup against `display: none` reveals, canceling active transitions on hidden subtrees, preserving inline opacity after non-`forwards` `@keyframes` completion, and suppressing implicit CoreAnimation layer actions during motion ticks.
- Handle `Dim::Math` lengths in CSS motion interpolation so nested and mixed percentage math values step discretely instead of aliasing `0px`.
