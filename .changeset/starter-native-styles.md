---
"create-bake-app": patch
---

New apps from the shadcn and blank starters look the same on native as on the web in three places. In the shadcn starters, lines between rows and beside the sidebar use the border color instead of the text color, and labels in buttons and badges use the Geist font. The blank starters follow the system color scheme.

An existing app does not change. To get the same result, move `@theme inline`, `@layer base` and `color-scheme` in `src/styles.css` out of the `@supports not (-bake-native: true)` block.
