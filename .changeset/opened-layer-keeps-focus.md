---
"@bake-native/core": patch
---

Fix the focus of a `<Modal>`, `<Overlay>` or sheet that opens on Android, and of the first `<Modal>` that opens on iOS. The control that got the focus lost it at once, because the system takes the focus from a view that moves out of its window, and a `<TextInput>` there told `onBlur` and opened no keyboard. The control now keeps the focus without an extra event, and the keyboard opens as soon as the new window can show it. The keyboard also comes back when a `<Modal>` closes and gives the focus back to a field.

So a `<Modal>` whose first control is a `<TextInput>` now opens with the keyboard up, on both systems, and on Android a `BottomSheet` does too. On iOS a `BottomSheet` inside a `Host` is a SwiftUI sheet: it still opens without the keyboard, which comes when the user taps the field. The keyboard covers the lower part of the screen. A layer whose first field stands there, such as a `<Modal>` with its content at the bottom or a `BottomSheet`, opens with that field behind the keyboard, so wrap its content in `KeyboardAvoidingView`. Only the SwiftUI sheet on iOS makes room by itself. To open a layer without the keyboard, put another control first, such as a close button. To start in another field, give that field `autoFocus`.
