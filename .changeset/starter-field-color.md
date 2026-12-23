---
"create-bake-app": patch
---

In a new shadcn app, a text field on native now has the text color of the theme and a transparent background, as on the web. Before, a `TextInput` with shadcn's classes showed black text on a dark theme, which could not be read.

An app you created earlier does not change. Add this rule to the `@layer base` block in `src/styles.css`, or put `text-foreground` on the field:

```css
.bake-textinput {
  color: inherit;
  background-color: transparent;
}
```
