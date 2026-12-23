---
"@bake-native/core": patch
---

Tell Hermes how much native memory the nodes of closed screens hold, so that it frees them sooner while the app stays open. Until now they could wait until the JavaScript heap itself had grown enough. An app that closes many screens may see more garbage collections than before.
