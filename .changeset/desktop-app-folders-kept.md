---
'@bake-native/core': minor
'@bake-native/codegen': minor
---

**Breaking change.** In the module `file-system` 2.1.0, no call takes away a folder that the app has from the start, on every platform. `delete` and `move` refuse `documentDirectory`, `cacheDirectory`, `tempDirectory` and each folder above them with `E_ARGUMENT`. `copy`, `move`, `writeAsString` and `downloadFile` refuse to put something in the place of one. Before, `FileSystem.delete(FileSystem.documentDirectory)` deleted all files of the app, and `writeAsString` to that address put a file in the place of the folder on phones and desktops.

To empty a directory, call `delete(directory + name)` for each name of `readDirectory(directory)`. On Android, that list no longer has the temporary directory in it, which is inside `cacheDirectory` there. To bring back a saved copy, copy its entries one by one.

On macOS and Windows, three more modules use only folders of the app:

- `kv-storage` 1.1.0 keeps its stores under the app id. On Windows they are in `%LOCALAPPDATA%\BakeNative\apps\<id>\kv-storage\`. Before, the folder had the name of the program. A packaged app copies its old stores once, before the first call, and changes nothing in the old folder. If it cannot copy them, the call fails and the next call tries again. A packaged macOS app keeps its stores. Apps that run with `bake dev` start with empty stores once, and no longer share them on macOS.
- `activity-result` 1.1.3 and `audio` 1.1.4 put copied documents and recordings in the temporary folder of the app.

Run `bake module upgrade` to get these versions. The app owns its copies, so a new BakeNative version alone does not change them.
