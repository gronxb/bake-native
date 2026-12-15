---
'bake-native': patch
'@bake-native/core': patch
---

Fix `bake dev` CSS-only saves (hot update level 0) on iOS, Android and macOS: they reported success but never restyled the app. Baked frames embedded `app.css` twice, and the native core stripped only one copy against the keyed `app.css` sheet, so a stale unkeyed copy shadowed every update. Frames now embed `app.css` once, and the core drops every repeat, so frames already built with 0.8.0 update too.
