---
"@bake-native/core": patch
---

Android: `setDefaultFontFamily` finds a font of a bundle that ships in the APK. Text kept the system font before, also text that named the family in CSS. Fonts of such a bundle now also fill missing characters, as fonts of a bundle in a folder do.
