---
"create-bake-app": patch
---

In a new shadcn app, a text field on native now has the text color of the theme and a transparent background, as on the web. Before, a `TextInput` with shadcn's classes showed black text on a dark theme, which could not be read.

An app you created earlier does not change. Add this rule inside the `@layer base` block in `src/styles.css`, or put `text-foreground` on the field. Outside the layer, the rule would win over your own classes. The block must not be inside `@supports not (-bake-native: true)`.

```css
@layer base {
  .bake-textinput {
    color: inherit;
    background-color: transparent;
  }
}
```
