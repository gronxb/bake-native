---
'@bake-native/core': patch
'@bake-native/react': patch
'@bake-native/octane': patch
---

- The error message that an invalid field's `aria-errormessage` points to becomes part of the field's accessible description, as in Chromium. iOS and the desktop hosts expose it (VoiceOver, AXHelp, UI Automation HelpText); the Android host does not yet expose a description.
- `offsetWidth`/`offsetHeight`, `clientWidth`/`clientHeight` and `scrollWidth`/`scrollHeight` are whole pixels, as in browsers.
- Typing into an uncontrolled field, or a field whose text no `value` prop tracks, no longer blanks it on the next render.
- On macOS, `BottomSheet` renders as a `<dialog>`, as on Windows.
