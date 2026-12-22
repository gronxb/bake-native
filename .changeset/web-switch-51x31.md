---
"@bake-native/core": patch
---

Web `<Switch>` (and Octane `<switch>`) now renders and measures as a `51×31` pill switch with `margin: 0` instead of a bare browser checkbox, matching native hosts across unchecked, checked, disabled, and `:focus-visible` states. All baseline rules use zero-specificity `:where(...)` selectors inside `@supports not (-bake-native: true)` so author classes, inline styles, and third-party switch components (such as shadcn/ui and Base UI) override or remain untouched cleanly; add `class="native"` to opt back into the browser's default checkbox.
