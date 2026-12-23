---
'bake-native': minor
'@bake-native/core': minor
'@bake-native/compiler': minor
'@bake-native/bundler-vite': minor
'create-bake-app': minor
---

**Breaking change.** The look of the ready-made parts (`Switch`, `Slider` and everything in `@bake-native/react/ui` and `@bake-native/octane/ui`) is now in the cascade layer `bake-ui`, on web and native. An app that uses `@layer` and one of these parts must name that layer. Until it does, `bake check`, `bake build` and `bake dev` stop with `css-parts-layer` and print the line for your app.

An app made from the shadcn starter changes the `@layer` line at the top of `src/styles.css` to:

```css
@layer theme, preflight, base, bake-ui;
```

With the layer order of Tailwind's documentation, the line is:

```css
@layer theme, base, bake-ui, components, utilities;
```

- A reset such as Tailwind's preflight no longer removes a part's look. On the web, `Switch` had lost its track, and the thumb of `Slider` was 12 pixels off and had no border.
- Your own classes win over a part's look, also Tailwind utilities in a layer.
- On native targets, a rule of your app for `*` or for an element now wins over a part's look when it is in no layer, as on the web.

An app without `@layer` needs no change.
