---
'@bake-native/core': patch
---

On iOS, a dark page hears every change between light and dark around it. Its `prefers-color-scheme` kept the old answer when a controller above it got another style, when the page moved to a controller with another style, and when the style changed while the page was hidden.
