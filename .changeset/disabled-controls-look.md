---
"@bake-native/core": minor
---

**Breaking:** a disabled text field and a disabled switch look as they do on the web.

- **Text fields, on iOS, Android, macOS and Windows:** a disabled `TextInput` without colors of its own gets the browser's: gray text, a faint background and a faint border. Your own `color`, `background-color` and `border-color` win, each by itself. Until now iOS and Android showed no difference.
- **macOS and Windows:** a disabled `TextInput` is no longer drawn at 45 % on top of your styles, so its text and placeholder keep their color.
- **macOS and Windows:** a disabled `Switch` is drawn at 40 %, as on the web. `disabled:opacity-50` replaces that; before, the two were multiplied.
- **macOS and Windows:** `disabled` no longer dims a progress bar or a meter. In a browser it changes nothing there.

To dim a disabled field with colors of its own, say so in your styles, for example with `disabled:opacity-50`.
