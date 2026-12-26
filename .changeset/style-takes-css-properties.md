---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** A `style` prop and `StyleSheet.create` take every CSS property that native draws, such as `boxShadow`, `touchAction`, `paddingInline` or `borderTop`. Until now React knew a shorter list: `bake build` and a development app refused the other names, and a release app dropped them without a word.

- **Look at your release app once.** A property that it dropped starts to apply. For example, a `boxShadow` in a style that a component gets at run time now draws its shadow. Remove the ones you do not want.
- Text properties on a `View`, such as `color` or `fontWeight`, apply to the text inside it, as in CSS. React's `Text` keeps its own `fontSize`, `fontFamily` and `whiteSpace`. The types allow them too: `TextStyle` and `ViewStyle` are the same now.
- A native release app logs one warning for each property name that has no effect. The warning holds the name and never the value. The warning about a CSS variable that cannot be read no longer holds its value either.
- `mask`, `maskImage` and `verticalAlign` in a style are errors in development, as they are in a class. Native never drew them.
- `WebkitFlex`, `WebkitFlexGrow` and `WebkitFlexShrink` as a number have no unit. They got `px`.
