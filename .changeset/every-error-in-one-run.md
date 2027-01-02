---
"bake-native": patch
"@bake-native/compiler": patch
"@bake-native/octane": patch
"@bake-native/react": patch
---

`bake check` and `bake build` report every tag, `input` type and `createElement('…')` that is not allowed, in all files and together with the CSS errors. Before, they stopped at the first one. A primitive as a CSS selector now has the rule `css-primitive-selector` and is reported at its line and column, also in a file that only an `@import` loads. Two equal CSS errors in one line are both reported. In an Octane app, an error in the file of the first screen is printed once, not twice. Other CSS errors now name the right column in a `<style>` of Octane and after a letter outside ASCII. A column counts UTF-16 code units, as `String.length` does: an emoji such as 😀 counts as two. An error in an inline `style={{…}}` of React is reported at the start of the style object, not at the property.

An Octane app that is checked or built for the web only can be refused now although it passed before: in a file with a `<style>`, the web check missed inline styles of `<view>` and `<text>` that native targets do not support, such as `style={{ filter: 'blur(1px)' }}`. In a file without a `<style>` it reported them already.

An app that is opened through a link, or on Windows by a short folder name such as `RUNNER~1`, now gets the same checks as from its real folder: errors name `src/…`, and its native calls are checked.
