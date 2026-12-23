---
'bake-native': minor
'@bake-native/core': minor
'@bake-native/compiler': minor
'@bake-native/bundler-vite': minor
'create-bake-app': minor
---

**Breaking change.** The look of the ready-made parts (`Switch`, `Slider` and everything in `@bake-native/react/ui` and `@bake-native/octane/ui`) is now in the cascade layer `bake-ui`, on web and native. An app that has cascade layers (`@layer`, or Tailwind CSS, which brings them) and uses one of these parts must name that layer. Until it does, `bake check`, `bake build` and `bake dev` stop with `css-parts-layer` and print the line for your app.

With `@import "tailwindcss"`, as in an app made from the shadcn starter, write this line above it:

```css
@layer theme, base, bake-ui, components, utilities;
```

If your stylesheet already has a line with the order, add `bake-ui` to it, after your reset and before your own classes.

- A reset such as Tailwind's preflight no longer removes a part's look. On the web, `Switch` had lost its track, and the thumb of `Slider` was 12 pixels off and had no border.
- Your own classes win over a part's look, also Tailwind utilities in a layer.
- On native targets, a rule of your app for `*` or for an element now wins over a part's look when it is in no layer, as on the web.

An app without cascade layers needs no change.
