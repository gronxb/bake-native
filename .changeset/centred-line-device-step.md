---
'@bake-native/core': patch
---

On a screen with more than one device pixel per CSS pixel, a centred line of several styles starts where Chromium puts it, on a step of 1/64 device pixel. The desktop also measures and breaks its lines in these steps. The step was 1/64 CSS pixel.
