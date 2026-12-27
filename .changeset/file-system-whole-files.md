---
"@bake-native/core": patch
---

Upgrade your copy of the `file-system` module: run `bake module upgrade file-system`. The app owns its copy, so a new BakeNative version alone does not change it. The command merges your own edits.

`copy`, `move` and `downloadFile` removed or emptied the old file first. When the call then failed, or the app was killed, the old file was gone or incomplete. On Android and Windows, `writeAsString` had the same gap. Now the new file takes its place only when it is complete, and calls for the same file wait for each other.

- On Android and Windows, a download whose connection breaks is now an error. Before, the incomplete file could count as a success.
- On Windows, several calls that write the same file at the same time no longer fail with error 5. When another program has the file open and does not allow to replace it, the call fails with `E_FAILED` after about half a second and the old file stays. Before, a write could go into such a file when the other program allowed writing.
- On iOS and macOS, a move that changes only the case of a name keeps the files.
- `copy` and `move` refuse to replace a folder by something in it, with `E_ARGUMENT`. Before, this deleted what was copied.
- `readDirectory` leaves out names that start with `.bake-part-`. The module uses them for files that are not complete yet.
- Replacing a folder takes two steps. An app that is killed between them leaves the old folder under such a name.
