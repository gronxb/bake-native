---
"@bake-native/core": patch
---

macOS and Windows: a small picture that is drawn larger than its pixels no longer shows a thin line of another picture's colours at its edges. This holds for pictures of up to 256 × 256 pixels, as an `Image` or a `background-image`. A larger picture that is enlarged can still show such a line, and so can a page with very many enlarged pictures.
