---
'bake-native': patch
---

The `bake dev --target web` error overlay no longer says "App state kept" after a render error left the page blank: it now says "App unmounted", as on iOS, Android, macOS and Windows, until the app renders again.
