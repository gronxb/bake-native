---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** iOS and Android use a font of the app only when `font-family` names it or `setDefaultFontFamily` made it the default font. An unnamed font is never used, as on the web.

- **Name the icon font or the font of a second script.** Write `font-family: "Brand", "Brand Hebrew", "Brand Icons"`. Until now a character that the named fonts lack, also an icon, could be drawn in any other font of the app. Now the app's default font or a system font draws it, and an icon usually becomes an empty box.
- **The font of `setDefaultFontFamily` comes after the named ones**, before the system's fonts.
- **On iOS a font named after the default font, `system-ui` or another system font is used** for the characters that the first one lacks. It was skipped before.
- **On Android `system-ui` is the system's font**, as `sans-serif` is. It was ignored before, so the next font of the list drew the text.
- **On Android 10 and later a bold or italic text gets bold or italic system characters** behind an `@font-face` font that has its own bold or italic file, such as Korean behind a bold Latin font. They were regular before.
