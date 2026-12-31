---
"@bake-native/core": patch
---

A text with `white-space: nowrap` and `text-overflow: ellipsis` is cut at a letter on iOS and Android, as in a browser: "Cache the pro…" and no longer "Cache the…" with room left. On iOS, Android, macOS and Windows an emoji or a letter with marks stays whole at the cut, the first letter stays in a very narrow box, and the cut line starts at the start edge whatever `text-align` says. A line that `line-clamp` cuts still ends behind a word, unless its first word is wider than the box, and together with `white-space: nowrap` it adds no "…" of its own. On macOS and Windows the "…" of a cut right-to-left line stands on its left, also under `line-clamp`, and a line wider than its box runs out to the left.
