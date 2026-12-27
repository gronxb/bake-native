---
"bake-native": minor
"@bake-native/core": minor
"@bake-native/codegen": minor
"@bake-native/compiler": patch
---

**Breaking change.** Every native module and view that an app adds with `bake add` is now in the app, used or not. An over-the-air update brings JavaScript only, so it can call them later. Before, a build left out the ones that the code did not use yet.

An iOS build now needs the usage text of every installed module. Without it the build stops and names the line to add to `bake.config.ts`, for example `permissions: { microphone: 'Record a voice note.' }`. Write `microphone: false` when the app will not ask for it. On Android the same case is a warning.

An error in the native code of an installed module now stops the build before the app calls the module. `bake package ios` and `bake package spm` stop when the app has its own views in `native/views`, also when no screen shows them, and name the views to remove. On macOS and Windows the app's own copy of a built-in module, such as `Linking`, is compiled in when it has methods that the host lacks. Its methods then replace the built-in ones. A view in Rust or a module that the prebuilt desktop host cannot take stops `bake package`.

`bake package ios`, `android` and `spm` now warn when the package does not hold the native code of a module in `native/<name>`, and name it. The host app must compile and register it, as before.

Android apps get the `VIBRATE` permission with the built-in haptics, and `ACCESS_NETWORK_STATE` with the `Network` module. Neither shows a prompt.

`@bake-native/codegen` no longer exports `FIRST_PARTY`, `moduleUnits`, `FirstPartyModule` and `ModuleUnit`: `Clipboard`, `Linking` and `Share` are in every host and have no build unit. The new `installedViews` gives the views that are in a binary. In `@bake-native/compiler`, the text of the rule `permission-missing` names the installed modules and the way out with `false`.
