---
'bake-native': patch
---

`bake dev --target web` keeps a runtime error overlay open after a save that only changes CSS. Before, any passing build closed it and left a blank page after a render crash. A runtime or HMR error overlay now closes once new JavaScript runs or the page reloads, and a build error overlay closes on the next passing build, as on iOS, Android and macOS.
