---
"@bake-native/core": minor
---

Android native navigation transitions now render per-Fragment headers and host the bottom tab bar inside an unclipped `BakePageContainer` layered above `position: absolute` pages so Push/Pop header and tab bar animations stay in frame sync with the screen body.
