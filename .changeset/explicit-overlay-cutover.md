---
"@bake-native/core": minor
"@bake-native/compiler": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"bake-native": minor
---

**Breaking change.** Native builds refuse the HTML `popover` and `popovertarget` attributes, `<dialog>`, `showPopover()`, `showModal()` and `CloseWatcher`. Keep the open state in your app and use `Modal` or `Overlay` from `@bake-native/react` or `@bake-native/octane`.

```diff
- <dialog ref={dialog}>…</dialog>
- dialog.current.showModal();
+ <Modal visible={open} onRequestClose={() => setOpen(false)}>…</Modal>
+ setOpen(true);
```

Use `backdropColor` for the scrim. For a panel that is not a `Modal`, handle Back with `BackHandler`. A visible `Modal` locks background scrolling.
