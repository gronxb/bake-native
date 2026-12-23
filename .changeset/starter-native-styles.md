---
"create-bake-app": patch
---

New apps from the shadcn and blank starters now look the same on native as on the web. In the shadcn starters, lines between rows and beside the sidebar use the border color instead of the text color, text uses the Geist font, and the page has no 8px edge. The blank and router starters follow the system color scheme.

An app you created earlier does not change. To fix it, edit `src/styles.css`.

In a blank or router app, replace the first `@supports not (-bake-native: true)` block with this line:

```css
:root { color-scheme: light dark; }
```

In a shadcn app:

1. Change the layer line at the top to `@layer theme, base, app;`.
2. Move `@theme inline { … }` out of its `@supports not (-bake-native: true)` block.
3. Delete the `@layer base { … }` rules from the last `@supports not (-bake-native: true)` block, and add these at the end of the file:

```css
@layer app {
  * {
    @apply border-border outline-ring/50;
  }
  body {
    margin: 0;
    @apply bg-background text-foreground;
  }
  html {
    @apply font-sans;
  }
}
```

Keep these rules out of `@layer base`: Tailwind's preflight would reset them on the web. Utilities such as `border-red-500` still win over them.
