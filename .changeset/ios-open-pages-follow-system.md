---
"@bake-native/core": patch
---

On iOS, every open page follows a switch between light and dark: the page in front, the pages under it, pages in other tabs, and an open modal or sheet. Before, a pushed page kept the background it had when it was pushed.

A page with only `color-scheme: dark` is now painted dark, as in a browser. Before, its white text stood on a white page. A page that loses its background when the system switches no longer keeps the old color.

If your app gives `BakeNativeRootView` a `backgroundColor` of its own, it stays until the page paints a background.

A partly transparent background on `html` or `body` counts as the color it is painted with, also for the text of the header and the status bar. On Android that color no longer mixes a second time with the host app's views behind the page.
