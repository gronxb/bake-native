---
"bake-native": patch
"@bake-native/compiler": patch
"@bake-native/octane": patch
"@bake-native/react": patch
---

`bake check` and `bake build` report every tag, `input` type and `createElement('…')` that is not allowed, in all files and together with the CSS errors. Before, they stopped at the first one. A primitive as a CSS selector now has the rule `css-primitive-selector` and is reported at its line and column.
