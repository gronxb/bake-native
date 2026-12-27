---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** iOS and Android use a font of the app only when `font-family` names it or `setDefaultFontFamily` made it the default font. An unnamed font is never used, as on the web.

- **Name the icon font or the font of a second script.** Write `font-family: "Brand", "Brand Hebrew", "Brand Icons"`. Until now a character that the named fonts lack, also an icon, could be drawn in any other font of the app. Now the app's default font or a system font draws it, and an icon usually becomes an empty box.
- **The font of `setDefaultFontFamily` comes after the named ones**, before the system's fonts.
- **`system-ui` is the system's font on iOS and Android, also after `setDefaultFontFamily`.** With `setDefaultFontFamily`, a React `<Text>` for which you set no font now uses the system's font, because its default is `system-ui`. Set `:root { --font-sans: "Brand" }`. The same way, the font of an existing host app reaches React text. Your own text in `system-ui` and a text field without `font-family` also use the system's font now. Write `font-family: "Brand"` there. Before, `system-ui` meant the default font on iOS, and so did `sans-serif`. Android ignored it, so the next font of the list or the default font drew the text.
- **On iOS a font named after `system-ui`, another system font, or a default font that the bundle does not declare is used** for the characters that the first one lacks. It was skipped before.
- **On Android a font with a `unicode-range` draws only the characters of that range.** Before, a family with one `@font-face` ignored its range, and a family with several could draw characters outside all of their ranges.
- **On Android 10 and later a bold or italic text gets bold or italic system characters** behind an `@font-face` font that has its own bold or italic file, such as Korean behind a bold Latin font. They were regular before.
