---
'@bake-native/core': minor
'bake-native': minor
'@bake-native/codegen': minor
---

**Breaking change.** On macOS and Windows, the modules `file-system` 2.0.0 and `sqlite` 2.0.0 keep the files of each app in folders of its own. Before, on macOS `documentDirectory` was the user's own Documents folder and `cacheDirectory` the user's own Caches folder, and all apps shared one folder for their databases. On Windows all apps shared one folder for everything. An app could read, replace and delete files of the user and of other apps.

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
