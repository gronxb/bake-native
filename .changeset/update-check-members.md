---
'bake-native': minor
'@bake-native/compiler': minor
---

`bake release check` now refuses an over-the-air update that calls a method of a built-in object from `@bake-native/core`, `/react` or `/octane` (`Linking`, `Share` and `Keyboard`) which the installed app does not have. Before, it compared the names of the modules only, so the update passed and the call failed in the app.

- The refusal names the method: `` `Linking.openSettings`: the package does not have it ``. A package from 0.13.0 counts as having the methods of 0.13.0.
- When the build cannot tell which method a call means (`Linking[name]`, or the whole object handed on), the update needs every method that the call could mean. If the app lacks one, the refusal names the file and line.
- A `typeof` check of `Linking.openSettings` does not count: that object is JavaScript and comes with the update. `hasNative('Linking.openSettings')` counts on macOS and Windows. On iOS and Android it answers `true` for a missing method too, so there the update is refused if the app lacks the method.
- Calls of the app's built-in native modules through `NativeModuleRegistry` are compared in the same way.
- A module copied into `native/<name>` is compared by its own method signatures, as before. `hasNative` does not count for it on any target. With such a copy of `Linking`, a call through the object from `@bake-native/react` still needs every method of the copy.
- For the built-in objects and modules only names are compared, not the arguments of a method.
- It also refuses an update that was built for another target than the package. Before, an Android bundle passed against an iOS package. For a bare folder or `BakeNativePackage.json` of a phone package from 0.13.0 it prints that it cannot compare the target.
- `bake build` warns about a call of a method that the module does not have on that target, with file and line: it throws there, or does nothing.
- `bake package ios`, `bake package android` and `bake build` of a feature package end with the command that checks an update.
