---
"@bake-native/react": patch
"@bake-native/octane": patch
---

Apply the zero-specificity view layout marker (`bake-view` in React, `data-bn-view` in Octane) to `KeyboardAwareScrollView` outer and inner wrappers on Web so `box-sizing: border-box` matches native hosts while still letting author CSS override `box-sizing`.
