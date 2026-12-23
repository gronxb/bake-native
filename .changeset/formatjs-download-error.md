---
"@bake-native/compiler": patch
"bake-native": patch
---

A build that cannot download a FormatJS package now says why. A package that is not on npm is named with its version, the `Intl` APIs that need it and what to do; a network failure and a server error have their own messages.
