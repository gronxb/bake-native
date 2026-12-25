---
"@bake-native/core": patch
---

Upgrade your copy of the `sqlite` module: run `bake module upgrade sqlite`. The app owns its copy, so a new BakeNative version alone does not change it. The command merges your own edits; you can also take over the change in `Sqlite.kt` by hand.

On Android, a call after `execute(db, 'BEGIN')` could wait forever, because Android ties a transaction to one thread and the module's calls ran on several. Each open database now has one thread for all its calls, until `close`. When the module goes away with its root, it closes the databases that the app left open.

**Code that relied on a transaction inside a transaction on Android now gets an error.** A second `BEGIN`, or `executeBatch` after `BEGIN`, fails with `E_FAILED`, as SQLite does on iOS, macOS and Windows. Before, an inner transaction that failed made the outer `COMMIT` drop all changes without an error. `COMMIT` without `BEGIN` now fails with `E_FAILED` instead of `E_NATIVE`. `SAVEPOINT` and `RELEASE` work inside a transaction.
