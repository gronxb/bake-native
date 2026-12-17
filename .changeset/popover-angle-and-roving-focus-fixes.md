---
"@bake-native/core": patch
"@bake-native/react": patch
---

Fix case-insensitive `<input type>` and default `<button type="submit">` form-submission precedence in declarative `popovertarget` activation, fix CSS `grad` angle parsing in `composeBakeTransformMatrix`, emit synthetic `focus`/`blur` events for programmatic `focus()`/`blur()` on non-text elements on mobile hosts, and simplify native `RovingFocusGroup` ref and slot wiring.
