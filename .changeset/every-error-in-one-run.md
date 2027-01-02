---
"bake-native": patch
"@bake-native/compiler": patch
"@bake-native/octane": patch
"@bake-native/react": patch
---

`bake check` and `bake build` report every tag, `input` type and `createElement('…')` that is not allowed, in all files and together with the CSS errors. Before, they stopped at the first one. A primitive as a CSS selector now has the rule `css-primitive-selector` and is reported at its line and column, also in a file that only an `@import` loads. Two equal CSS errors in one line are both reported. In an Octane app, an error in the file of the first screen is printed once, not twice. Other CSS errors now name the right column in a `<style>` of Octane and after a letter outside ASCII. A column counts UTF-16 code units, as `String.length` does: an emoji such as 😀 counts as two. An error in an inline `style={{…}}` of React is reported at the start of the style object, not at the property.

The web check now reads the inline styles of `<view>` and `<text>` in an Octane file with a `<style>` as it does in a file without one. Before, it missed those that native targets do not support, such as `style={{ filter: 'blur(1px)' }}`, so an app that passed can be refused now. That is also so for a style that only the web uses, for example in `@if (import.meta.env.BAKE_TARGET === 'web') { … }`. To keep such a style, put the comment `{/* bake-allow css-filter-function */}` on the line before it, with the rule that the error names.

An app that is opened through a link, or on Windows by a short folder name such as `RUNNER~1`, now gets the same checks as from its real folder: errors name `src/…`, and its native calls are checked.
