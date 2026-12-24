---
"@bake-native/octane": minor
---

**Breaking change.** On the web, a `Switch` with `accessibilityRole="radio"` stays a checkbox input, as in React. Before, Octane turned it into a radio input, which iOS, Android, macOS and Windows never did. The role still reaches screen readers.

**What to do:** draw a radio button with a `Pressable`, and put the ring and the dot in it:

```tsx
<Pressable accessibilityRole="radio" accessibilityLabel="Compact" accessibilityState={{ checked: compact }} onPress={() => setCompact(true)}>
```

The browser no longer clears the other buttons of the same `name`, so the app's own state decides which one is checked. In a form that the browser submits, put the chosen value in the request yourself.
