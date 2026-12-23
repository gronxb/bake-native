---
"create-bake-app": patch
---

New apps from the shadcn and blank starters now look the same on native as on the web. In the shadcn starters, lines between rows and beside the sidebar use the border color instead of the text color, text uses the Geist font, and the page has no 8px edge. The blank and router starters follow the system color scheme.

In the shadcn starters, CSS that you paste as `@layer base { … }` now also decides in a production web build. Before, Tailwind's preflight could reset it there, although it was right in `bake dev`.

An app you created earlier does not change. To fix it, edit `src/styles.css`.

In a blank or router app, replace the first `@supports not (-bake-native: true)` block with this line:

```css
:root { color-scheme: light dark; }
```

In a shadcn app:

1. Give the preflight its own layer. Change both lines together, because one alone lets the preflight reset your rules:

```css
@layer theme, preflight, base;
@import "tailwindcss/preflight.css" layer(preflight) supports(not (-bake-native: true));
```

2. Move `@theme inline { … }` and `@layer base { … }` out of their `@supports not (-bake-native: true)` blocks, and add `margin: 0;` to the `body` rule.

If your `src/styles.css` already has an `@layer app { … }` block, it keeps working. Its rules win over `@layer base`. Write `@layer theme, preflight, base, app;` in step 1.
