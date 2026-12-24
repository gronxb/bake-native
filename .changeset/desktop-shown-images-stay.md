---
"@bake-native/core": patch
---

macOS and Windows: an image on screen no longer goes blank after the app has loaded more than 256 others, for example in a long feed. When the image cache is full, the images not used for the longest time go first, and never one that is on screen. A remote image that was thrown out is loaded again when it comes back.
