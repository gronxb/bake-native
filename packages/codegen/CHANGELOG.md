# @bake-native/codegen

## 0.17.0

### Patch Changes

- Updated dependencies [8571692]
- Updated dependencies [8c93f4e]
- Updated dependencies [bf8796a]
- Updated dependencies [577a8e5]
- Updated dependencies [339c5bf]
- Updated dependencies [e490619]
- Updated dependencies [e9f9df8]
- Updated dependencies [0c8de7a]
- Updated dependencies [9724c79]
- Updated dependencies [883f12d]
- Updated dependencies [92b7b56]
- Updated dependencies [c7101e8]
- Updated dependencies [2ce545f]
- Updated dependencies [2b96f6c]
- Updated dependencies [404e885]
  - @bake-native/core@0.17.0
  - @bake-native/compiler@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [f781624]
- Updated dependencies [606cc0a]
- Updated dependencies [3663801]
- Updated dependencies [cd70695]
- Updated dependencies [ce4cbd4]
- Updated dependencies [b417d4b]
- Updated dependencies [43cb452]
- Updated dependencies [2295787]
- Updated dependencies [3aa81a2]
- Updated dependencies [aa61ba7]
- Updated dependencies [f63b7e0]
- Updated dependencies [18b9f8b]
- Updated dependencies [8c31f2a]
- Updated dependencies [e2e8d9a]
- Updated dependencies [aa61ba7]
- Updated dependencies [2eb08e8]
- Updated dependencies [ce02212]
- Updated dependencies [994f96a]
- Updated dependencies [b35829b]
- Updated dependencies [4a48f34]
  - @bake-native/compiler@0.16.0
  - @bake-native/core@0.16.0

## 0.15.0

### Patch Changes

- 3e34e22: Expose Android's SDK level through `AppInfo.androidApiLevel` while preserving the release string in `osVersion`. Native specs can use `nullIfMissing` for nullable constants that older hosts lack.
- Updated dependencies [3e34e22]
- Updated dependencies [c985b90]
- Updated dependencies [c985b90]
- Updated dependencies [c985b90]
- Updated dependencies [182b1ea]
- Updated dependencies [da2d58e]
- Updated dependencies [da2d58e]
  - @bake-native/core@0.15.0
  - @bake-native/compiler@0.15.0

## 0.14.0

### Minor Changes

- 921776d: **Breaking change.** In the module `file-system` 2.1.0, no call takes away a folder that the app has from the start, on every platform. `delete` and `move` refuse `documentDirectory`, `cacheDirectory`, `tempDirectory` and each folder above them with `E_ARGUMENT`. `copy`, `move`, `writeAsString` and `downloadFile` refuse to put something in the place of one. Before, `FileSystem.delete(FileSystem.documentDirectory)` deleted all files of the app, and `writeAsString` to that address put a file in the place of the folder on phones and desktops.
  
  To empty a directory, call `delete(directory + name)` for each name of `readDirectory(directory)`. On Android, that list no longer has the temporary directory in it, which is inside `cacheDirectory` there. To bring back a saved copy, copy its entries one by one.
  
  On macOS and Windows, three more modules use only folders of the app:
  
  - `kv-storage` 1.1.0 keeps its stores under the app id. On Windows they are in `%LOCALAPPDATA%\BakeNative\apps\<id>\kv-storage\`. Before, the folder had the name of the program. A packaged app copies its old stores once, before the first call, and changes nothing in the old folder. If it cannot copy them, the call fails and the next call tries again. A packaged macOS app keeps its stores. Apps that run with `bake dev` start with empty stores once, and no longer share them on macOS.
  - `activity-result` 1.1.3 and `audio` 1.1.4 put copied documents and recordings in the temporary folder of the app.
  
  Run `bake module upgrade` to get these versions. The app owns its copies, so a new BakeNative version alone does not change them.
- 1bfc244: **Breaking change.** On macOS and Windows, the modules `file-system` 2.0.0 and `sqlite` 2.0.0 keep the files of each app in folders of its own. Before, on macOS `documentDirectory` was the user's own Documents folder and `cacheDirectory` the user's own Caches folder, and all apps shared one folder for their databases. On Windows all apps shared one folder for everything. An app could read, replace and delete files of the user and of other apps.
  
  `<id>` is `app.appId` in `bake.config.ts`, or the `appId` of that platform if you set one.
  
  | macOS | Before | Now |
  | --- | --- | --- |
  | `documentDirectory` | `~/Documents/` | `~/Library/Application Support/<id>/Documents/` |
  | `cacheDirectory` | `~/Library/Caches/` | `~/Library/Caches/<id>/` |
  | `tempDirectory` | `$TMPDIR/` | `$TMPDIR/<id>/` |
  | `Sqlite.open(name)` | `~/Library/Application Support/bakenative-sqlite/` | `~/Library/Application Support/<id>/sqlite/` |
  
  | Windows | Before | Now |
  | --- | --- | --- |
  | `documentDirectory` | `%LOCALAPPDATA%\BakeNative\Documents\` | `%LOCALAPPDATA%\BakeNative\apps\<id>\Documents\` |
  | `cacheDirectory` | `%LOCALAPPDATA%\BakeNative\Cache\` | `%LOCALAPPDATA%\BakeNative\apps\<id>\Cache\` |
  | `tempDirectory` | `%TEMP%\bakenative-tmp\` | `%TEMP%\BakeNative\<id>\` |
  | `Sqlite.open(name)` | `%LOCALAPPDATA%\BakeNative\sqlite\` | `%LOCALAPPDATA%\BakeNative\apps\<id>\sqlite\` |
  
  iOS, Android, the web and sandboxed macOS apps keep their folders.
  
  **What you do:** run `bake module upgrade file-system` and `bake module upgrade sqlite`. Your app keeps the old folders until you do. BakeNative moves nothing, because the old folders also hold files of others. If your app already has files there, copy the ones that your app wrote. Copy a database together with its `-wal` and `-shm` files while no app has it open. In development, `Sqlite.open` writes one warning when the database is in the old folder and not in the new one.
  
  **Without an `appId`:** `bake dev` uses `com.bakenative.app.` and the name in your `package.json`, without its scope and punctuation. `@acme/my-app` becomes `com.bakenative.app.myapp`. Projects that get the same id share their folders, so set `app.appId`. A release build without an id is still refused. A program that was built without BakeNative's build uses a temporary folder and writes a warning that nothing is kept.
  
  A folder is now made by the first call that names something in it, not when the app starts.
  
  `module.json` can have `upgradeNotes`: `bake module upgrade` prints the text of each version that the app passes.
- bf3f405: **Breaking change.** `file-system`, `audio`, `activity-result` and the image picker of macOS and Windows write and read `file:` addresses in one way on every target. A returned `uri` has its name encoded, so `a#b 50%.txt` gives `a%23b%2050%25.txt`, and each target used to do this in its own way. When you build an address from a name, encode the name: `documentDirectory + encodeURIComponent(name)`. A raw `#` or `?` in an address is refused with `E_ARGUMENT`. An address that your app saved earlier on Windows with a raw `%` now means the decoded name. A plain path is still taken as it is. A file that has no address, such as one on a network drive of Windows, is returned as its plain path. On Windows, an address is also refused when Windows reads a name in it as another file: with a space or a dot at its end, a `:` in it, or the name of a device such as `NUL`.
  
  On the web, `copy` and `move` of `file-system` no longer delete a folder when you copy something in it to the folder itself, as `a/b` to `a`. They refuse it with `E_ARGUMENT`, as the other targets do. Versions up to 0.13.0 have this error.
  
  A native module of your own can use the same rule: `BakeFileAddress.path(of:)`, `address(of:)`, `isAddress(_:)`, `addressOrPath(of:)` and `url(of:)` in Swift on iOS and macOS, `BakeFileAddress.path`, `address`, `isAddress` and `addressOrPath` in Kotlin, and `bake_runtime::file_address` in Rust on Windows. They need `bake: ">=0.14.0"`.
- 12c95b7: **Breaking change.** Every native module and view that an app adds with `bake add` is now in the app, used or not. An over-the-air update brings JavaScript only, so it can call them later. Before, a build left out the ones that the code did not use yet.
  
  An iOS build now needs the usage text of every installed module. Without it the build stops and names the line to add to `bake.config.ts`, for example `permissions: { microphone: 'Record a voice note.' }`. Write `microphone: false` when the app will not ask for it. On Android the same case is a warning.
  
  An error in the native code of an installed module now stops the build before the app calls the module. `bake package ios` and `bake package spm` stop when the app has its own views in `native/views`, also when no screen shows them, and name the views to remove. On macOS and Windows the app's own copy of a built-in module, such as `Linking`, is compiled in when it has methods that the host lacks. Its methods then replace the built-in ones. A view in Rust or a module that the prebuilt desktop host cannot take stops `bake package`.
  
  Android apps get the `VIBRATE` permission with the built-in haptics, and `ACCESS_NETWORK_STATE` with the `Network` module. Neither shows a prompt.
  
  `@bake-native/codegen` no longer exports `FIRST_PARTY`, `moduleUnits`, `FirstPartyModule` and `ModuleUnit`: `Clipboard`, `Linking` and `Share` are in every host and have no build unit. The new `installedViews` gives the views that are in a binary. In `@bake-native/compiler`, the text of the rule `permission-missing` names the installed modules and the way out with `false`.
- a631b52: An Android app's `Intl` library (`Intl.PluralRules`, `ListFormat`, `Segmenter` and the other APIs that `intl` names) now brings its own copy of JSI, so it no longer needs symbols that a released host does not export. The Android host refuses a library built from another JSI version and names both versions.
- 5676b35: **Breaking change.** On Windows, two keys of the module `secure-storage` 2.0.0 that differ only in letter case, such as `Token` and `token`, are now two keys, as on the other platforms. Before, one replaced the other. A value that is saved stays. Only a call with the letter case that its key was first written with finds it, and with the same `service`: the default `service` changes in this version too.
  
  Values may now have any length on Windows. Before, `setItem` failed with `E_ARGUMENT` above 2,560 bytes, because Credential Manager holds no more. A longer value is now in a file in the app's own folder, encrypted for the user. So is a value whose key differs only in letter case from one that is there. All others stay in Credential Manager.
  
  The errors of the module no longer name the key on Windows, because texts of errors reach logs.
  
  **What you do:** run `bake module upgrade secure-storage`. If your app writes a key as `Token` and reads it as `token`, use one letter case in both places. Read an old value with the letter case that its key was first written with; without a `service` of your own, pass `{ service: 'bakenative.secure-storage' }` for it. A program that `bake` did not build has no app id and no folder that lasts: there, a value that needs a file fails with `E_FAILED`.

### Patch Changes

- a8858ee: Android apps now pass the view's `Context` to native modules that declare their Kotlin primary constructor with `constructor`, `public constructor` or `internal constructor`. This fixes a build failure when the generated registry tried to call a missing no-argument constructor.
- 0f2ecb1: Source-built macOS and Windows apps can now display frames from a native module that exports the four desktop surface functions. Put `// bake:desktop-surface-v1` on the first line of an implementation file for each desktop target and rebuild with the matching GPUI host. Modules without that header keep their existing registration.
- de93cbe: A build no longer asks for the permissions of native methods that the app may never call. An app that only picks photos with `ActivityResult` stopped with "permission camera is required", because `StatusBar` and `Linking` called their native modules by a computed name, and the build counted that as a call to every method of every module. `permissions: { camera: false }` did not help.
  
  Now only a call that names its method stops the build, or a call that names a module which needs the permission for every method, such as `native.Location[name]()`. For a call with a computed module or method name, `permissions: { camera: false }` settles it. Without an answer, Android builds warn and say where the call is, and iOS builds ask for the text as for every installed module. The manifest lists such permissions in `unclearPermissions`, and `bake release check` warns when the installed app does not have them.
  
  Such a call also no longer stops the build with "the bundle calls X" for an installed module that has no code for the target.
  
  **The build now checks permissions for each target on its own.** A permission that one target declares also counted for the other, even when the other one sets it to `false`. So `{ target: 'android', permissions: { camera: false } }` beside a shared `camera` built an Android app that calls the camera without its permission. Such a call now stops the build. A package states only the permissions of its own target in `provides.permissions`, so `bake release check` refuses an update that needs another one. Version 0.13.0 has this fault for direct calls. iOS wants no text for `notifications`, so an iOS build no longer asks for that entry; `false` still refuses them.
  
  A call to a method whose permission is set to `false` still stops the build, and the message now names the call. `bake package` no longer refuses a module that the code checks for first, for example with `hasNative('StatusBar')`.
  
  The build now names `StatusBar` in `optionalNativeModules` of the manifest when the app uses it, so the update fingerprint of such an app changes once.
  
  A view in `native/<name>`, such as `CameraView` from `bake add camera-view`, now needs its permission when the app shows it. Without one, or with `false`, both the iOS and the Android build stop and name the place. The manifest lists it in `requires.permissions`, so `bake release check` refuses an update that shows the scanner in an installed app without the camera.
- fc6b4a7: Run Windows native module tests through the same argument checks and method implementations as the desktop plugin.
- Updated dependencies [e1c7a6d]
- Updated dependencies [d38877a]
- Updated dependencies [a9e01db]
- Updated dependencies [4617487]
- Updated dependencies [e97262f]
- Updated dependencies [afa3d8c]
- Updated dependencies [e97262f]
- Updated dependencies [51a0adf]
- Updated dependencies [07d5cf2]
- Updated dependencies [7fce243]
- Updated dependencies [ef99e45]
- Updated dependencies [9ce8682]
- Updated dependencies [69c364a]
- Updated dependencies [334bb9c]
- Updated dependencies [d297aa7]
- Updated dependencies [55c8dfc]
- Updated dependencies [ad4dba3]
- Updated dependencies [4617487]
- Updated dependencies [197284b]
- Updated dependencies [8f164db]
- Updated dependencies [251900d]
- Updated dependencies [782ef24]
- Updated dependencies [f7a1c5b]
- Updated dependencies [c77a35b]
- Updated dependencies [289b768]
- Updated dependencies [79541c5]
- Updated dependencies [cb0bc11]
- Updated dependencies [ce312bf]
- Updated dependencies [289b768]
- Updated dependencies [d6992d6]
- Updated dependencies [d6992d6]
- Updated dependencies [a680e79]
- Updated dependencies [7d1fe41]
- Updated dependencies [51a0adf]
- Updated dependencies [e69e9ea]
- Updated dependencies [d8f39f8]
- Updated dependencies [e69e9ea]
- Updated dependencies [0314dd4]
- Updated dependencies [a680e79]
- Updated dependencies [344a6ec]
- Updated dependencies [7fce243]
- Updated dependencies [d297aa7]
- Updated dependencies [c0b47f4]
- Updated dependencies [7fce243]
- Updated dependencies [fd3aa95]
- Updated dependencies [7680237]
- Updated dependencies [07d5cf2]
- Updated dependencies [12df91c]
- Updated dependencies [a89eb4a]
- Updated dependencies [3e90048]
- Updated dependencies [4afb3c6]
- Updated dependencies [857686e]
- Updated dependencies [4afb3c6]
- Updated dependencies [d38877a]
- Updated dependencies [857686e]
- Updated dependencies [f7a1c5b]
- Updated dependencies [e69e9ea]
- Updated dependencies [ebbc9d2]
- Updated dependencies [f753b67]
- Updated dependencies [5fc38fe]
- Updated dependencies [d6992d6]
- Updated dependencies [913a1a8]
- Updated dependencies [f0c1a92]
- Updated dependencies [ae57282]
- Updated dependencies [b22e949]
- Updated dependencies [7e69b58]
- Updated dependencies [580d476]
- Updated dependencies [55c8dfc]
- Updated dependencies [921776d]
- Updated dependencies [1bfc244]
- Updated dependencies [ad4dba3]
- Updated dependencies [b18ff28]
- Updated dependencies [b5e501a]
- Updated dependencies [11450cc]
- Updated dependencies [d6992d6]
- Updated dependencies [950271e]
- Updated dependencies [c791998]
- Updated dependencies [49f495c]
- Updated dependencies [0068cfa]
- Updated dependencies [a9e01db]
- Updated dependencies [86a2617]
- Updated dependencies [782ef24]
- Updated dependencies [55c8dfc]
- Updated dependencies [aed2281]
- Updated dependencies [baa5692]
- Updated dependencies [ad4dba3]
- Updated dependencies [ad4dba3]
- Updated dependencies [fd3aa95]
- Updated dependencies [f8ac9cd]
- Updated dependencies [d3f5a7b]
- Updated dependencies [49f495c]
- Updated dependencies [2367544]
- Updated dependencies [c931139]
- Updated dependencies [07ced82]
- Updated dependencies [bf3f405]
- Updated dependencies [12df91c]
- Updated dependencies [f753b67]
- Updated dependencies [7e69b58]
- Updated dependencies [55a2e5e]
- Updated dependencies [5676b35]
- Updated dependencies [8f164db]
- Updated dependencies [13ad5b7]
- Updated dependencies [05277da]
- Updated dependencies [f5fc4db]
- Updated dependencies [0314dd4]
- Updated dependencies [2528938]
- Updated dependencies [289b768]
- Updated dependencies [5438b33]
- Updated dependencies [daba179]
- Updated dependencies [f71bab7]
- Updated dependencies [97a3f80]
- Updated dependencies [9644335]
- Updated dependencies [f753b67]
- Updated dependencies [1c12327]
- Updated dependencies [4afb3c6]
- Updated dependencies [806b176]
- Updated dependencies [a1fb292]
- Updated dependencies [c855c86]
- Updated dependencies [ef01a2a]
- Updated dependencies [ad4dba3]
- Updated dependencies [c931139]
- Updated dependencies [2b4b781]
- Updated dependencies [11a5caf]
- Updated dependencies [99f3771]
- Updated dependencies [78d8f44]
- Updated dependencies [0773cba]
- Updated dependencies [12c95b7]
- Updated dependencies [a631b52]
- Updated dependencies [abf7102]
- Updated dependencies [3802f79]
- Updated dependencies [7c69509]
- Updated dependencies [f45241d]
- Updated dependencies [6f83dbf]
- Updated dependencies [e97262f]
- Updated dependencies [63ca4e3]
- Updated dependencies [8f164db]
- Updated dependencies [ba70d15]
- Updated dependencies [d8f39f8]
- Updated dependencies [806b176]
- Updated dependencies [2528938]
- Updated dependencies [4617487]
- Updated dependencies [a89eb4a]
- Updated dependencies [d297aa7]
- Updated dependencies [289b768]
- Updated dependencies [7779667]
- Updated dependencies [1bfc244]
- Updated dependencies [5be0c9b]
- Updated dependencies [c855c86]
- Updated dependencies [4128a8a]
- Updated dependencies [c287536]
- Updated dependencies [7c69509]
- Updated dependencies [d6992d6]
- Updated dependencies [11424f1]
- Updated dependencies [2213540]
- Updated dependencies [abf7102]
- Updated dependencies [ae57282]
- Updated dependencies [d8f39f8]
- Updated dependencies [d8a60f3]
- Updated dependencies [41e3468]
- Updated dependencies [1263316]
- Updated dependencies [c41b571]
- Updated dependencies [91a04d4]
- Updated dependencies [97a3f80]
- Updated dependencies [7d1fe41]
- Updated dependencies [424e96d]
- Updated dependencies [41e3468]
- Updated dependencies [cb0bc11]
- Updated dependencies [79bf953]
- Updated dependencies [3bc5a22]
- Updated dependencies [ef01a2a]
- Updated dependencies [6b9d98a]
- Updated dependencies [d3f5a7b]
- Updated dependencies [341e6ab]
- Updated dependencies [297decc]
- Updated dependencies [ebbc9d2]
- Updated dependencies [5d94bfd]
- Updated dependencies [0e07d3e]
- Updated dependencies [7e69b58]
- Updated dependencies [ddd3abf]
- Updated dependencies [1263316]
- Updated dependencies [ddd3abf]
- Updated dependencies [bfa06cc]
- Updated dependencies [daba179]
- Updated dependencies [7c69509]
- Updated dependencies [3bc5a22]
- Updated dependencies [6b9d98a]
- Updated dependencies [5fc38fe]
- Updated dependencies [6ee4dfa]
- Updated dependencies [d515f63]
- Updated dependencies [2213540]
- Updated dependencies [6ee4dfa]
- Updated dependencies [a631b52]
- Updated dependencies [ad4dba3]
- Updated dependencies [08007e3]
- Updated dependencies [aed2281]
- Updated dependencies [ae57282]
- Updated dependencies [f69358a]
- Updated dependencies [de93cbe]
- Updated dependencies [a89eb4a]
- Updated dependencies [ddd3abf]
- Updated dependencies [7fce243]
- Updated dependencies [f67fe14]
- Updated dependencies [0314dd4]
- Updated dependencies [07ced82]
- Updated dependencies [7c69509]
- Updated dependencies [7fce243]
- Updated dependencies [7fce243]
- Updated dependencies [b22e949]
- Updated dependencies [2367544]
- Updated dependencies [aed2281]
- Updated dependencies [4458bce]
- Updated dependencies [1a71a41]
- Updated dependencies [344a6ec]
- Updated dependencies [0773cba]
- Updated dependencies [a642ab7]
- Updated dependencies [ae57282]
- Updated dependencies [8da12a1]
- Updated dependencies [2528938]
- Updated dependencies [ae57282]
- Updated dependencies [913a1a8]
- Updated dependencies [1263316]
- Updated dependencies [5676b35]
- Updated dependencies [0773cba]
- Updated dependencies [daba179]
- Updated dependencies [9ef8293]
- Updated dependencies [820ab47]
- Updated dependencies [525249a]
- Updated dependencies [abf7102]
- Updated dependencies [4050586]
- Updated dependencies [7c69509]
- Updated dependencies [d3f5a7b]
- Updated dependencies [49f1101]
- Updated dependencies [de7b91b]
- Updated dependencies [86a2617]
- Updated dependencies [806b176]
- Updated dependencies [bfddae1]
- Updated dependencies [297decc]
- Updated dependencies [4afb3c6]
- Updated dependencies [1d34e46]
- Updated dependencies [3802f79]
- Updated dependencies [d6992d6]
- Updated dependencies [d297aa7]
- Updated dependencies [c287536]
- Updated dependencies [857686e]
- Updated dependencies [857686e]
- Updated dependencies [6ee4dfa]
- Updated dependencies [08007e3]
- Updated dependencies [c287536]
- Updated dependencies [642b827]
- Updated dependencies [de93cbe]
- Updated dependencies [950271e]
- Updated dependencies [857686e]
- Updated dependencies [806b176]
- Updated dependencies [12df91c]
- Updated dependencies [fc6b4a7]
- Updated dependencies [9c5cf95]
- Updated dependencies [8762e65]
- Updated dependencies [8762e65]
- Updated dependencies [8762e65]
- Updated dependencies [2213540]
- Updated dependencies [d150e20]
- Updated dependencies [9ce8682]
- Updated dependencies [daba179]
  - @bake-native/core@0.14.0
  - @bake-native/compiler@0.14.0

## 0.13.0

### Minor Changes

- 1ed63b8: Build Android apps for 32-bit ARM phones: the CLI, the generated Gradle module and the runtime AAR accept `armeabi-v7a` next to `arm64-v8a` and `x86_64`. `bake package android --standalone` still builds `arm64-v8a` and `x86_64` by default; choose the ABIs with `BAKE_ANDROID_ABIS`. A host that compiles the generated Android module for an app that needs the FormatJS `Intl` library stops with a clear message for an ABI its FormatJS SDK has no library for. An app bundle still delivers one architecture to each phone.

  **32-bit ARM is experimental:** the AAR now also has an `armeabi-v7a` library. Its core tests pass as a 32-bit program, but no complete app has run on a 32-bit system yet (#489). A host app without `abiFilters` packs this library: its universal APK grows by about 8 MB, and phones that were refused before may be able to install it. Until it is proven, leave it out with `ndk { abiFilters += listOf("arm64-v8a") }`. The lowest Android version is still 10 (API 29).
- e1f87b9: **Breaking change.** An app that uses `WebView` or `CameraView` for macOS or Windows no longer builds, because the desktop hosts have neither. Put the use behind an `import.meta.env.BAKE_TARGET` branch and offer something else there, such as `Linking.openURL` or a text input, or implement the view for that desktop target in your app.
  
  The build also refuses two native views with the same name or type number on every target, and names both files: rename one of them. A view the host did not register is now an error in a checked build and a log entry in release, instead of an empty box. Register each view before the app loads the bundle. Registering the factory is enough. In a starter app, rebuild the app. The build warns when `resumable: 'interaction'` meets `onWheel` on a baked screen: set `resumable: true` in `bake.config.ts` if the wheel must work first. A node with more than 65,535 styles on a baked screen stops the build: give it fewer.

### Patch Changes

- Updated dependencies [18bc62e]
- Updated dependencies [a8f25be]
- Updated dependencies [55a7192]
- Updated dependencies [55a7192]
- Updated dependencies [f82a20f]
- Updated dependencies [ddb8ead]
- Updated dependencies [55a7192]
- Updated dependencies [2f1c968]
- Updated dependencies [8a3f6c3]
- Updated dependencies [52e0fd3]
- Updated dependencies [6788003]
- Updated dependencies [55a7192]
- Updated dependencies [87994da]
- Updated dependencies [55a7192]
- Updated dependencies [2f1c968]
- Updated dependencies [4b15d25]
- Updated dependencies [e136dc2]
- Updated dependencies [8e95b21]
- Updated dependencies [f82a20f]
- Updated dependencies [a008b83]
- Updated dependencies [18bc62e]
- Updated dependencies [c71cbc3]
- Updated dependencies [363bba7]
- Updated dependencies [7a28dde]
- Updated dependencies [7a6d587]
- Updated dependencies [7d4d90f]
- Updated dependencies [dbb46be]
- Updated dependencies [07d7195]
- Updated dependencies [18bc62e]
- Updated dependencies [4571b1c]
- Updated dependencies [834c3b1]
- Updated dependencies [32a3872]
- Updated dependencies [cd2391e]
- Updated dependencies [eb2862a]
- Updated dependencies [31b3670]
- Updated dependencies [2a4fc42]
- Updated dependencies [92030e1]
- Updated dependencies [8e4cca8]
- Updated dependencies [d92a6cd]
- Updated dependencies [e360be3]
- Updated dependencies [5db3ba9]
- Updated dependencies [b00aa60]
- Updated dependencies [761d4b5]
- Updated dependencies [8c69520]
- Updated dependencies [92030e1]
- Updated dependencies [fe00f70]
- Updated dependencies [d4786fa]
- Updated dependencies [fb66628]
- Updated dependencies [54c5336]
- Updated dependencies [18bc62e]
- Updated dependencies [f14528d]
- Updated dependencies [89d5d2d]
- Updated dependencies [ade1ffa]
- Updated dependencies [8866952]
- Updated dependencies [3dcfed0]
- Updated dependencies [18bc62e]
- Updated dependencies [390b080]
- Updated dependencies [1cf6b50]
- Updated dependencies [291fc15]
- Updated dependencies [d5b860e]
- Updated dependencies [c06850d]
- Updated dependencies [2156fd4]
- Updated dependencies [f14528d]
- Updated dependencies [2f1c968]
- Updated dependencies [d4786fa]
- Updated dependencies [3e0b11c]
- Updated dependencies [d4786fa]
- Updated dependencies [d4786fa]
- Updated dependencies [33c8c67]
- Updated dependencies [8a3f6c3]
- Updated dependencies [87994da]
- Updated dependencies [e1f87b9]
- Updated dependencies [5db3ba9]
- Updated dependencies [c9bea34]
- Updated dependencies [d345b29]
- Updated dependencies [44d0fab]
- Updated dependencies [f82a20f]
- Updated dependencies [08ae073]
- Updated dependencies [7e85eb7]
- Updated dependencies [bff0c31]
- Updated dependencies [60e8a8a]
- Updated dependencies [d4786fa]
- Updated dependencies [87994da]
- Updated dependencies [8f07c74]
- Updated dependencies [2f1c968]
- Updated dependencies [52e0fd3]
- Updated dependencies [67ff857]
- Updated dependencies [577e803]
- Updated dependencies [1d9de8a]
- Updated dependencies [e56b79f]
- Updated dependencies [fe00f70]
- Updated dependencies [ef24eb6]
- Updated dependencies [5f819c1]
- Updated dependencies [8f4a0c5]
- Updated dependencies [b31bc32]
- Updated dependencies [b69fed4]
- Updated dependencies [d036724]
  - @bake-native/core@0.13.0
  - @bake-native/compiler@0.13.0

## 0.12.0

### Patch Changes

- b92151f: Qualify Kotlin `toJS()` record and union field reads (`this@<Type>.<field>`) inside `buildMap` so `MutableMap` properties like `size`, `keys`, `values`, and `entries` cannot shadow spec fields such as `FileInfo.size` or `PickedDocument.size`.
- 4284737: Remove the retired global `native` proxy and per-platform host bootstrap JS shims across C++, Android, iOS, and Desktop GPUI. `NativeModuleRegistry`, `hasNative`, `invoke`, and `viewCommand` now dispatch directly through the internal `__bn` JSI bridge and host metadata globals with zero host-prelude JS evaluation at Hermes boot.
- Updated dependencies [731504a]
- Updated dependencies [6976504]
- Updated dependencies [6976504]
- Updated dependencies [f64e6ff]
- Updated dependencies [e65af80]
- Updated dependencies [6976504]
- Updated dependencies [11dec8a]
- Updated dependencies [6976504]
- Updated dependencies [f547be5]
- Updated dependencies [25fc27c]
- Updated dependencies [5ba3b4c]
- Updated dependencies [1028a98]
- Updated dependencies [1364820]
- Updated dependencies [07c08d4]
- Updated dependencies [9ef3116]
- Updated dependencies [0807f1e]
- Updated dependencies [72f4e6b]
- Updated dependencies [6045174]
- Updated dependencies [e64e89a]
- Updated dependencies [6976504]
- Updated dependencies [dc62587]
- Updated dependencies [6516bea]
- Updated dependencies [963484e]
- Updated dependencies [f69c501]
- Updated dependencies [4284737]
- Updated dependencies [02b4655]
- Updated dependencies [fa97243]
- Updated dependencies [e5a9bc7]
- Updated dependencies [67516da]
- Updated dependencies [0bacc96]
- Updated dependencies [3e97393]
  - @bake-native/core@0.12.0
  - @bake-native/compiler@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [1ee0928]
- Updated dependencies [1ee0928]
- Updated dependencies [1ee0928]
- Updated dependencies [8f3c4f3]
- Updated dependencies [1ee0928]
  - @bake-native/core@0.11.0
  - @bake-native/compiler@0.11.0

## 0.10.0

### Patch Changes

- 468b733: Harden cross-platform runtime, host, and build parity:
  - Add `BackHandler` (`hardwareBackPress` over `CloseWatcher`), `Text.onPress`, `Pressable.onLongPress`/`delayLongPress`, and `Modal.onDismiss` across `@bake-native/react` and `@bake-native/octane`.
  - Serialize `Alert.alert` calls, add native `BakeDialogs.showAlert` support on desktop GPUI (macOS `NSAlert` and Windows `TaskDialogIndirect`), guard duplicate iOS `.cancel` alert actions, and preserve Android 2-button cancel placement.
  - Buffer early `Linking` URL events before listener mount, wire iOS `inactive`/`active` `AppState` notifications, reset `Dimensions` cache when listeners drop to zero, sync Octane `useWindowDimensions` on mount, and dispatch desktop resize events on DPR changes.
  - Fix top-layer modal `getBoundingClientRect()` and hit-testing under ancestor rotations and `direct_transform`, Android multiline `\n` text height measurement and surrogate-safe ellipsis clamping, iOS custom-font ellipsis re-measurement, multi-finger UIKit touch/back-swipe handling, iOS `layoutSubviews` safe-area change detection, Android modal safe-area insets on rotation, and SwiftUI `BottomSheet` `preferredColorScheme` inheritance.
  - Support nested iOS `Info.plist` dictionaries/arrays, emit greenfield iOS module dependencies into `settings.yml` without duplicating `Info.plist` keys, support binary `ExportOptions.plist`, wire Android greenfield `sources.txt` with Configuration Cache-safe Gradle reads, fix `var` hoisting and `switch`/`export` tracking in lexical `getComputedStyle` checks, and expand no-DOM `Element`/`HTMLElement` typings.
- ad0a6be: Fix iOS multi-touch pointer delivery, production `Dimensions` and safe-area rotation notifications, native `Alert.alert` / `AppState` / `Linking.addEventListener`, `getBoundingClientRect()` under CSS `rotate()` transforms, `ScrollView` intrinsic sizing, Android `Modal` first-frame safe-area insets and root Back routing, iOS SwiftUI `scrollsPage` cutout avoidance and `BottomSheet` `colorScheme` inheritance, inline `fontFamily` / Android generic `monospace` and `@font-face` font loading, iOS `@font-face` ellipsis measurement, `TextInput` `autoCapitalize`/`autoCorrect` and native border reset, lexical `getComputedStyle` scope checking, no-DOM `Element` pointer-capture typings, and greenfield iOS/Android native module linking and App Store Connect packaging.
- be47d31: A registry view can implement its renderer-element fallback in JSX: `*.portable.tsx` counts as an implementation on every target, like `*.portable.ts`, and a desktop app registers no Rust view for it. The `enriched-markdown` view (1.0.4) uses it to render Markdown on macOS and Windows.
- Updated dependencies [f32eed4]
- Updated dependencies [be47d31]
- Updated dependencies [c3df1a9]
- Updated dependencies [5b5632c]
- Updated dependencies [86d7aa0]
- Updated dependencies [b835cb0]
- Updated dependencies [be47d31]
- Updated dependencies [468b733]
- Updated dependencies [ad0a6be]
- Updated dependencies [be47d31]
- Updated dependencies [1e541d9]
  - @bake-native/core@0.10.0
  - @bake-native/compiler@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [1ad7553]
- Updated dependencies [3c4573d]
- Updated dependencies [0c621fe]
- Updated dependencies [50aa659]
- Updated dependencies [2fe7de9]
- Updated dependencies [afad935]
- Updated dependencies [2fe7de9]
- Updated dependencies [6e52d40]
- Updated dependencies [2fe7de9]
- Updated dependencies [9c4677c]
- Updated dependencies [0a0bc6c]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [6e52d40]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [cbb4d8d]
  - @bake-native/core@0.9.0
  - @bake-native/compiler@0.9.0

## 0.8.1

### Patch Changes

- e580eab: Load custom and registry desktop native modules dynamically in prebuilt `bakenative-app` without requiring `--bakenative`, Hermes source builds, or GPUI host recompilation:
  
  - Add the `bake_desktop_plugin_v1` C ABI dynamic plugin loader to `bake-host-gpui` / `bakenative-app` (`--plugin`, `BAKE_DESKTOP_PLUGINS`, `.app/Contents/Frameworks/libBakeAppModules.dylib`, and sibling `bake_app_modules.dll`), plus dynamic FormatJS desktop Intl library loading in `bake_jsi`.
  - Add `@bake-native/codegen` plugin generators (`desktopPluginFiles`) for self-contained macOS Swift `.dylib` plugins (compiled with `xcrun swiftc`, zero Rust/Cargo) and lightweight standalone Windows Rust `cdylib` plugins (zero `bake-host-gpui`/Hermes).
  - Automatically compile, cache, load, stage, and code-sign desktop native module plugins in `bake dev`, `bake run`, `bake package desktop`, and `bake native link --target windows`.
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [3f519e5]
- Updated dependencies [95dabd7]
- Updated dependencies [f6cd78e]
- Updated dependencies [e580eab]
  - @bake-native/core@0.8.1
  - @bake-native/compiler@0.8.1

## 0.8.0

### Patch Changes

- e55878b: Extract native module/view spec parsing, cross-platform codegen, linking, dependency and implementation checks, permissions, and registry operations into `@bake-native/codegen`.
- Updated dependencies [f3a2ff6]
- Updated dependencies [36203be]
- Updated dependencies [b84fb87]
- Updated dependencies [15ce4e6]
- Updated dependencies [2e155fd]
- Updated dependencies [3e07edf]
- Updated dependencies [9cb670a]
- Updated dependencies [6ff2607]
- Updated dependencies [f07c673]
  - @bake-native/compiler@0.8.0
  - @bake-native/core@0.8.0
