---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

A button inside a button can keep its press. The event of `onPress` has `stopPropagation()`:

```tsx
<Pressable onPress={openMessage}>
  <Pressable onPress={(event) => { event.stopPropagation(); openMenu(); }} />
</Pressable>
```

After a handled `onLongPress`, no `onPress` follows, neither on the button nor on one around it. Before, the outer button was pressed when the finger lifted.
