---
'@bake-native/core': patch
---

Symbolic links no longer cost a file in the `file-system` module. Run `bake module upgrade file-system`: the app owns its copy, so a new BakeNative version alone does not change it. Versions up to 0.13.0 have these errors:

- On Android, `delete` of a folder also deleted what the links in it name, and so did `delete` of a link to a folder. Now only the link goes. The same holds for a folder that `copy` or `move` replaces, and for `move` to another disk.
- On iOS and macOS, `copy` and `move` of a link to the very file or folder that it names put the link in its place, and the content was lost. Now they change nothing.
- On iOS and macOS, a plain path with `..` behind a link was checked at one place and written at another. Now both are the place where the system goes.
- On Android, iOS and macOS, `copy` and `move` refuse to put a folder into itself with `E_ARGUMENT` also when the other path names it in another way. Before, the call failed later, or left copies in the folder.
