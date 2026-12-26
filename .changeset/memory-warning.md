---
'@bake-native/core': patch
---

iOS and Android: when the system reports short memory, or the app goes to the background, every open root frees the memory of the views its page has removed. Before, that memory could stay until JavaScript happened to collect garbage. The root listens by itself, so an app made with `create-bake-app` needs no new line. An app that stays on version 0.13.0 should call `root.onTrimMemory()` or `root.trimMemory()` itself, which there frees only the views that JavaScript has already let go of; after the update the call can stay. From Android 14, the system does not warn an app that is on the screen.
