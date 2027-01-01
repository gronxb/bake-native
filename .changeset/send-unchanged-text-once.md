---
'@bake-native/core': patch
---

When the stylesheets, the height of the window or the safe area change, the host gets only the texts that changed for it. At a start, a restored screen with 1,000 texts no longer sends them all again when JavaScript registers its CSS, and a line with a hidden part is no longer sent each time. Text that changes while it is hidden is new when a media query, a stylesheet or a class shows it. A text that stands in a box without an element of its own follows a new font family, `font-synthesis` or `display: flex` of the box when a class changes it. A line that is an `@container` itself follows a rule for one of its parts, also on the first screen: until now that line could keep the old letters, height or places of the words, or show a hidden part. A text keeps its tab stops, `word-break: break-all` and balanced lines after a color transition.
