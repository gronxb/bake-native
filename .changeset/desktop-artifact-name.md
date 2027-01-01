---
'bake-native': patch
---

Use the configured `app.name` for macOS app bundles, Windows executables and desktop installers. Without a configured name, packaging keeps the existing Cargo or package name fallback.

When `app.name` differs from the Cargo or package name, the file names change with this release:

- Windows: the executable gets the new name. The generated installer stops and deletes the old one when it installs over an earlier version. A taskbar shortcut that a user pinned is not updated, so they pin the app again.
- Windows with your own `nsis.script`: `MAINBINARYNAME` has the new name. Stop and delete the old executable in your script.
- macOS: the `.app` gets the new name. The old `.app` stays beside the new one until the user deletes it.
