---
'@bake-native/core': minor
'@bake-native/react': minor
'bake-native': minor
---

**Breaking change.** `@media` and `matchMedia` answer `prefers-reduced-motion`, `hover`, `pointer`, `any-hover` and `any-pointer` for the device. Every target said `no-preference`, `hover` and `fine` before.

- **Phones have no hover.** `(hover: hover)` is false on iOS and Android, so Tailwind's `hover:` classes no longer apply there, as in a mobile browser. Use `active:` for the pressed look. For a rule that also has to hold on a phone with a mouse, write `[@media(any-hover:hover)]:`. iOS always answers for a finger, also with a mouse on an iPad.
- **`prefers-reduced-motion: reduce`** is true when the user turned motion off in the system. A running app follows the change on every target, a desktop window within a second. A `.baked` first screen already opens with it.
- On macOS and Windows a mouse stays the main pointer beside a touch screen. A Windows tablet without its keyboard answers for a finger. A mouse plugged in later counts after a restart of the app.
