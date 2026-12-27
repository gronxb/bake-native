---
"@bake-native/core": patch
---

On macOS and Windows, screen readers get the right place of everything on the page after the window changes its size. Before, they kept the places of the old size until the page changed. On a small screen this was so from the start, because the system opens a smaller window than the app asks for: a button at the lower end counted as not visible.
