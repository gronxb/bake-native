---
'@bake-native/core': patch
---

When the stylesheets, the height of the window or the safe area change, the host gets only the texts that changed for it. At a start, a restored screen with 1,000 texts no longer sends them all again when JavaScript registers its CSS, and a line with a hidden part is no longer sent each time. Text that changes while it is hidden is new when a media query, a stylesheet or a class shows it. A text that stands in a box without an element of its own follows the font family, `font-synthesis` and `display: flex` of the box: when these change, when the text moves to another box, and on a page without a stylesheet also when the box gets or loses its `style` attribute. A text keeps its tab stops, `word-break: break-all` and balanced lines after a color transition. On iOS, text that is on the screen takes a font that the app registers with CoreText later, and its box takes the new width.
