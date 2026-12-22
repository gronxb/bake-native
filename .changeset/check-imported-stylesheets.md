---
"@bake-native/bundler-vite": patch
"@bake-native/compiler": patch
"bake-native": patch
---

The build checks every stylesheet that ends up in the app, not only the files the app imports from JavaScript. CSS that native targets cannot draw is now an error when it comes in through an `@import` (a file, a package, nested, with a layer or a media query), `composes … from`, a `.scss` or `.pcss` file, or a PostCSS plugin. The error names the file and line the rule is written on. `bake check`, the web build and the CSS reload of `bake dev` report the same. An app may no longer call `registerUniversalStyles` itself, because the build cannot check CSS that is added while the app runs.
