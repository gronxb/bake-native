---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** iOS and Android use a font of the app only when `font-family` names it or it is the app's default font, as on the web.

- **Name the icon font or the font of a second script.** Write `font-family: "Brand", "Brand Hebrew", "Brand Icons"`. Until now a character that the named fonts lack, also an icon, could be drawn in any other font of the app. Now a system font draws it.
- **The app's default font comes after the named ones**, before the system's fonts, on iOS, Android and macOS too.
- **On iOS a font named after the default font or after a system font is used** for the characters that the first one lacks. It was skipped before.
