---
'@bake-native/core': minor
---

When the host closes a screen, BakeNative now runs the cleanup of every active effect before it frees the page, so an app can save a draft there. A native module that the cleanup calls still gets the call and finishes it. Promise callbacks that are ready run too. A new timer, frame, `fetch` or socket does not start, and one error in the log says so. A cleanup that throws is logged and does not stop the others. The close waits until all of this has ended, so a cleanup that never returns blocks the app. Nothing runs when the system kills the app.
