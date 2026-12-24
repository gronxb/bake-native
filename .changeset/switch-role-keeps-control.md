---
"@bake-native/core": minor
"@bake-native/octane": minor
"@bake-native/react": minor
"bake-native": minor
---

**Breaking change.** The role of a `Switch` never changes how it looks. With `accessibilityRole="radio"` or `"checkbox"` it is drawn as a switch and takes the room of a switch on every target. Before, the web showed the browser's own checkbox, and Octane a radio button; iOS, Android, macOS and Windows drew a switch in the box of a checkbox. The role still reaches screen readers.

**What to do:** draw a radio button with a `Pressable`, and put the ring and the dot in it:

```tsx
<Pressable accessibilityRole="radio" accessibilityLabel="Compact" accessibilityState={{ checked: compact }} onPress={() => setCompact(true)}>
```

The browser no longer clears the other buttons of the same `name`, so the app's own state decides which one is checked. In a form that the browser submits, put the chosen value in the request yourself. To keep the browser's own checkbox on the web, give the `Switch` the class `native`.

A plain `<input type="checkbox" role="switch">` on a web page is no longer drawn as a switch. Use `Switch`.

`bake migrate` reports `<input type="radio">` as manual work. Before, it wrote a `Switch`.

A checkbox that `bake migrate` turned into a `Switch` now looks like a switch on the web too, as it already did on native. The migration of a checkbox stays as it is.
