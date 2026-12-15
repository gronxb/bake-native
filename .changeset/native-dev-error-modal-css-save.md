---
"bake-native": patch
---

Keep the `bake dev` error modal open on native targets (iOS, Android, macOS, Windows) when a render error is followed by a save that runs no JavaScript, such as a stylesheet change or a save that changes nothing. Such a save used to close the modal and clear `/__bake/last-error.json` and `.bake/last-error.md`. The render error had already unmounted the app, so the window was left blank. A build error still closes on any round that builds, and a runtime error closes on a JavaScript patch or a reload.
