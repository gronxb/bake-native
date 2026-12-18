---
"@bake-native/octane": patch
---

Guard the web-only `node.scrollTop` assignment in `@bake-native/octane`'s `<List>` (`syncDomScroll`) with `import.meta.env.BAKE_TARGET === 'web'` so native builds (`ios`, `android`, `mac`, `windows`) pass the `element-scroll-write` fail-closed check while preserving web timeline scrolling behavior.
