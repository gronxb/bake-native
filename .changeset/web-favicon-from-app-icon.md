---
'bake-native': patch
---

Web: `bake dev -t web` and `bake build --target web` use `app.icon` from bake.config.ts as the page's favicon (a hashed asset in the build), and link an empty favicon when no icon is set, so a new app no longer logs a `/favicon.ico` 404.
