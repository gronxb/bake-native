---
"@bake-native/core": minor
---

**Breaking change.** On macOS, text uses the fonts its `font-family` names. `Georgia` and other installed fonts, and `serif`, `sans-serif`, `monospace`, `cursive`, `fantasy` and `math`, are now measured and drawn in the font a browser takes, with their bold and italic faces. Before, only fonts from `@font-face` worked and any other name gave the default font. `sans-serif` is Helvetica on macOS: write `system-ui` to keep the system font. A character that a font lacks comes from the next name in the list. Italic text in the default font is also measured as italic now. A text field uses the first name of the list that is available.

An emoji in text with a bundled or installed font keeps its own colours. A family without an italic or bold face is drawn upright or regular; a browser would slant or thicken it.
