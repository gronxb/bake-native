---
"@bake-native/core": patch
---

Tell Hermes how much native memory each node holds, so that it collects the nodes of closed screens while the app stays open. Until now they could pile up until the JavaScript heap itself had grown enough. An app that creates many nodes may see more garbage collections than before.
