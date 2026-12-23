---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"@bake-native/compiler": minor
"@bake-native/bundler-vite": minor
"create-bake-app": minor
---

**Breaking change.** Choose which content moves when the keyboard opens.

```diff
- import { Keyboard, TextInput, View } from '@bake-native/react';
- Keyboard.setAvoidanceMode('auto');
- export const Composer = () => <View><TextInput /></View>;
+ import { KeyboardStickyView, TextInput } from '@bake-native/react';
+ export const Composer = () => (
+   <KeyboardStickyView><TextInput /></KeyboardStickyView>
+ );
```

Remove `KeyboardAvoidanceMode` imports and all setter calls, including manual mode. BakeNative leaves unwrapped pages, modals and sheets in place.
Use the same components from `@bake-native/octane` in Octane. Wrap short forms in `KeyboardAvoidingView` or use `KeyboardAwareScrollView` for longer forms. Reserve 44 px with `bottomOffset` when adding `KeyboardToolbar`.

Existing Android activities should set `android:windowSoftInputMode="adjustNothing"` to prevent window resizing or panning.
