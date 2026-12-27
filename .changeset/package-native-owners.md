---
"bake-native": minor
---

**Breaking change.** `bake package ios`, `android` and `spm` stop when nobody brings the native code of a module or view in `native/<name>`. Before, the package left it out without a word, and `bake release check` counted it as present.

- **The host app brings it:** name it in `package.json`, for example `"bakenative": { "package": { "id": "com.example.checkout", "requires": ["Greeter"] } }`. The error prints this line with your names, and with your current id if the block is new. `bake release check` prints which of these modules an update uses.
- **The iOS package brings it:** `"modules": ["native/greeter"]`. `modules` takes a list of folders now, and leaves out tests, macOS files and generated contracts. A folder that does not exist is an error.
- **The iOS package registers the modules it compiles in,** before `configure` runs. Until now the host had to register them as well. A host that still does keeps its own. A class whose `init` needs arguments stops the build, unless `requires` names its module.

`bake release check` refuses an update that shows a view of `native/<name>` which the installed app does not have. Before, it passed. Against a package from an older version it can only warn.

`bake package android` now stops for the app's own views in `native/views`, as `ios` and `spm` do.
