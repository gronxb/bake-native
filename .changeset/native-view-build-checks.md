---
"bake-native": major
"@bake-native/compiler": minor
"@bake-native/codegen": minor
"@bake-native/bundler-vite": patch
---

**Breaking change.** A build now stops when a screen shows a view made with `bake view new` that has no implementation for the target. The error names the view, the line and the file to add. Before, the screen had an empty box there. To show a view on some platforms only, put it behind `import.meta.env.BAKE_TARGET` or `Platform.OS`. A view that is never shown does not stop a build. A build also stops when the spec file of a shown view breaks the spec rules, for example a prop that is not optional: correct the line that the error names.

`manifest.json` lists these views with their signatures in `requires.views`, and `bake release check` refuses a bundle whose package lacks a view or has another version of it: rebuild the host app with the same version of the app. Hosts do not make this check themselves, so run it before you ship an update. The fingerprint of `bake release fingerprint` now includes these views, so an app that shows one gets a new fingerprint: release a new app build before the next update.

`bake package` and `bake native link` accept apps with such views. A package names the views its host app must register. `bake native link` stops when a bundle was built with another spec of a view: rebuild the bundle. It also stops when two apps declare different specs for one view name: rename one view, or give both the same spec.

`Platform.OS` is written into the bundle at build time, so a comparison removes the code of other platforms. An app file that exports `App` or a default no longer keeps its unused exports in the bundle.
