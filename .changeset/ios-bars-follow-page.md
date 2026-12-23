---
"@bake-native/core": patch
---

On iOS, the text of the header, tab bar and status bar, and the keyboard, follow the page they are over instead of the system's light or dark mode. A light page in a dark system no longer gets a white title. A navigation bar the host app styled itself keeps its background, title color and button tint over light and dark pages; before, a dark page replaced them while it was open.
