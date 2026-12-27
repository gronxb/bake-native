---
"@bake-native/core": minor
"@bake-native/compiler": minor
"bake-native": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** A native build now checks an object in the `style` of a component, and a CSS `filter` draws nothing.

- **The `style` of a component is read as CSS**, as on an element, with every rule: `<Card style={{ cornerRadius: 8 }} />` stops the build. Write the CSS name, here `borderRadius`. If your component uses `style` for something that is not CSS, give the prop another name. A web build does not check it.
- **A `filter` draws nothing on native targets, also when it comes at run time.** The build already refused one on an element, but one in the `style` of a component got through, and iOS, Android, macOS and Windows then drew it in software for each frame. In a release app such a `filter` is now ignored, and it makes no stacking context. `blur(0)` and other values that change no pixel are accepted as before, and such a box now lies above the box after it, as in browsers.
- **The style key `filterBlur` is refused.** No type or page named it. It drew the same blur.
