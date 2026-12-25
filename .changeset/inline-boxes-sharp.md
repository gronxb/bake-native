---
"@bake-native/core": patch
---

A background or border inside a line of text has sharp edges on iOS and Android, as in Chromium. It was drawn at a fraction of a pixel, which left a pale row or column beside it. The text of such a paragraph also starts at its exact place now; it could be up to half a device pixel off.
