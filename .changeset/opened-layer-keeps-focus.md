---
"@bake-native/core": patch
---

Fix the focus of a `<Modal>`, `<Overlay>` or sheet that opens on Android. The control that got the focus lost it at once, because Android takes the focus from a view that moves to another window, and a `<TextInput>` there told `onBlur` and opened no keyboard. The control now keeps the focus without an extra event, and the keyboard opens as soon as the new window can show it. So a `<Modal>` whose first control is a `<TextInput>` opens with the keyboard up, as on iOS, and the keyboard comes back when a `<Modal>` closes and gives the focus back to a field.
