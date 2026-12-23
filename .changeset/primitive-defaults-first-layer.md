---
'bake-native': minor
'@bake-native/compiler': minor
---

**Breaking change.** Every style rule of an app now wins over the default styles of the primitives (`View`, `Text`, `Pressable`, `TextInput`, `Image`), also a rule in a cascade layer (`@layer`). It is so on web and native, with React and Octane. Before, a layered rule could lose, for example Tailwind's `p-4` on a `Pressable`.

An app whose stylesheet has no `@layer` does not change. In an app with layers, a rule that had no effect before can now apply, for example a reset like `* { padding: 0 }` in `@layer base`. Remove such a rule if you do not want it.
