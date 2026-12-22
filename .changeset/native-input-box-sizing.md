---
"@bake-native/core": patch
"@bake-native/octane": patch
"@bake-native/react": patch
---

Octane `<TextInput>` now uses `box-sizing: border-box` on Web and native, matching React `<TextInput>` for both single-line and multiline fields. On Web, fields with an explicit `width` or `height` now render smaller because padding and borders fit inside that dimension. For example, the `scroll` field with a 36px height and a 1px border on each side shrinks from 38px to 36px tall. Set `box-sizing: content-box` to keep the previous Web size.

On native, raw HTML `<input>` elements of types such as `text`, `date`, `time`, and `datetime-local` now default to `box-sizing: content-box`, matching Chromium. Padding and borders now add to an explicit `width` or `height`, making the field larger. Set `box-sizing: border-box` to keep the previous native size. Search inputs still default to `border-box`.
